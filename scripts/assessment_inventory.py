#!/usr/bin/env python3
"""Read-only inventory of published assessment surfaces; never installs a grader.

Build content from the canonical loader, preserve source IDs, and classify current
evidence separately from editorial next steps. Named examples are test plans, not
claims that their learner solutions were executed. No key/expected value is written.
"""
import argparse
import collections
import csv
import functools
import hashlib
import json
from pathlib import Path
import re
import subprocess

from build import build_data

ROOT = Path(__file__).resolve().parents[1]
CATEGORIES = ("КАРКАС", "SWIFTUI", "СЕТЬ", "ПАМЯТЬ", "ПОТОКИ", "ЯЗЫК", "UIKIT", "ФИНАЛ")
BASE = "https://github.com/ashmeyn/synapso/blob/"
STEP_ROLES = {
    "s1": "forecast", "s2": "construction", "s3": "construction",
    "s4": "diagnosis", "s5": "explain", "s6": "transfer", "s7": "memory",
}
BANK_ROLES = {
    "Предскажи вывод": "forecast", "Предскажи поведение": "forecast",
    "Предскажи гонку": "forecast", "Найди ошибку": "diagnosis",
    "Найди утечку": "diagnosis", "Найди гонку": "diagnosis", "Найди риск": "diagnosis",
    "Допиши": "construction", "Допиши модель": "construction", "Напиши функцию": "construction",
    "Напиши условие": "construction", "Перепиши": "transfer", "Устно": "explain",
    "Разбор экрана": "screen", "Код-ревью": "diagnosis", "Проверь край": "diagnosis",
    "Напиши проверку": "tests", "Тест-кейсы": "tests", "Граница данных": "diagnosis",
    "Диагностика": "diagnosis", "Планирование": "review", "Сдача": "review",
}
# Recommendations here are editorial triage unless readiness explicitly says mechanical.
REVIEW = {
    "forecast": ["exact-stdout vs typed-return vs structured-state", "separate explanatory requirement",
                 "run reference under its declared environment"],
    "explain": ["can a different wording express the same reasoning?", "new input or manually scored rationale"],
    "construction": ["name the observable contract", "at least two valid implementations",
                     "choose runtime, UI, or manual evidence"],
    "diagnosis": ["distinguish observed result, cause, and correction", "a failing counterexample and corrected variant"],
    "screen": ["list named screen/state fields", "type checking alone cannot verify UI"],
    "transfer": ["different data", "test invariant preservation", "record whether the key was seen"],
    "memory": ["new blind response and existing self-check", "don't promote to machine-verified mastery"],
    "tests": ["reference behavior passes", "one purposely incorrect implementation must fail"],
    "review": ["author a short criterion list", "label self-review instead of machine verdict"],
    "project": ["scope, reproducing steps, and independently observable outcome"],
    "guided": ["preserve existing one-value exact/legacy adapter", "do not infer program correctness"],
    "recall": ["preserve personal recall and reviewed key without automatic score"],
    "worked": ["worked example only", "no score"],
}
NEGATIVES = {
    "forecast": ["short correct answer", "plausible wrong value", "right result but wrong reason",
                 "required vs accidental whitespace when output is specified"],
    "explain": ["different wording", "keywords present but wrong causal claim"],
    "construction": ["ordinary input", "boundary or empty input", "valid noncanonical solution", "hardcoded sample"],
    "diagnosis": ["symptom without cause", "plausible fix leaves the failure", "stock fixture with renamed test data"],
    "screen": ["stale field", "focus/order", "different available width when it affects the contract"],
    "transfer": ["new input fails", "original example only", "assisted vs no key"],
    "memory": ["new blank draft", "key already seen", "prior credit without new evidence"],
    "tests": ["reported pass with an unasserted property", "failing reference", "test environment unavailable"],
    "review": ["explanation and omission are separate", "test environment unavailable"],
    "project": ["bad input", "platform unavailable", "one demonstration is not proof of all goals"],
    "guided": ["valid short input", "wrong value", "declared alias only"],
    "recall": ["blank draft", "mental answer allowed", "self-assessment is not machine verification"],
    "worked": ["do not treat visible reference as a submitted answer"],
}
# One checked cross-branch example per branch. No expected values here: use the anchored source and new fixtures.
CASES = {
    "КАРКАС": ["step/func/s1", "Named return values and calls, then independent reason for the labels.",
              "Changing only the external label makes a formerly correct call wrong; right numbers alone aren't all evidence."],
    "SWIFTUI": ["step/state/s1", "Separate note identifier, title, editor field, and what changed.",
                "Correct note ID with a stale title; correct labels with a false causal explanation."],
    "СЕТЬ": ["step/urls/s1", "Local HTTP response, no real network; check which phase stops before decoding.",
             "Valid JSON with 503; separate 200 + malformed JSON scenario for behavioral tests."],
    "ПАМЯТЬ": ["step/arpool/s1", "Forecast printed result and independently explain the lifetime boundary.",
               "Outputs match even if releases are not in the requested scope."],
    "ПОТОКИ": ["step/actor/s3", "Use an isolated counter, zero limit and repeated attempts without wall-clock timing.",
               "A check split by suspension awards a second claim; fixed sample returns the right result by accident."],
    "ЯЗЫК": ["step/disp/s1", "Require observations through concrete versus existential type and the role of the protocol requirement.",
             "One output repeated under both types although their dispatch contracts differ."],
    "UIKIT": ["step/layout/s1", "Named four numeric coordinates first; real layout assertion needs the iOS SDK.",
              "Exact short forecast must be submittable; swapped dimensions / assertion in wrong coordinate space fails."],
    "ФИНАЛ": ["step/feature/s6", "Test independent visible fields after cached load, B before older A and a genuine failure.",
              "An old A overrides B, failure empties the retained items, or cancellation incorrectly becomes an error."],
}
EVIDENCE_FIELDS = {
    "forecast": ["predicted_value_or_trace", "cause_only_when_asked"],
    "construction": ["implementation", "observable_behaviour_on_varied_input"],
    "diagnosis": ["observed_symptom", "cause", "fix_or_counterexample"],
    "explain": ["reason_in_own_words", "one_new_example"],
    "screen": ["named_screen_fields", "what_action_or_state_was_observed"],
    "transfer": ["new_input", "preserved_contract", "unaided_or_assisted"],
    "memory": ["new_recall_attempt", "self_rating_not_machine_mastery"],
    "tests": ["contract", "fixture", "assertions"],
    "review": ["justification", "limitations"],
    "project": ["visible_result", "edge_case", "verification_environment"],
    "guided": ["short_answer"],
    "recall": ["mental_or_written_attempt", "self_rating"],
    "worked": [],
}
FORMAT_FIELDS = {
    "current": "Current required entry before a result or key; not necessarily a pedagogical criterion.",
    "proposed": "Editorial candidate evidence; systems absent from the source remain manual/unverified.",
    "variants": "Authored reference/alternatives count only; not a claim that arbitrary solutions work.",
}

@functools.lru_cache(maxsize=384)
def read(rel):
    return (ROOT / rel).read_text(encoding="utf-8")

def js_branches():
    entries = re.findall(r'\{code:"(\d+)", name:"([^"]+)", topics:\[(.*?)\]\}', read("engine/app.js"), re.S)
    groups = []
    for _, label, data in entries:
        groups.append((label, re.findall(r'\["([a-z0-9]+)","[^\n]*?","[JMS]",\d+\]', data)))
    if tuple(x[0] for x in groups) != CATEGORIES or sum(len(x[1]) for x in groups) != 80:
        raise ValueError("course roster changed, review all groups")
    return groups

def source(ref, rel, identifier=None, pattern=None, fallback=1):
    if pattern is None and identifier:
        pattern = r'"id"\s*:\s*"' + re.escape(identifier) + r'"'
    if pattern:
        hit = re.search(pattern, read(rel), re.M)
        if hit:
            fallback = read(rel).count("\n", 0, hit.start()) + 1
    return {"path": rel, "line": fallback, "permalink": BASE + ref + "/" + rel + "#L" + str(fallback)}

def slug(ordinal):
    return str(ordinal).zfill(2)

def signature(row):
    return hashlib.sha256(json.dumps(row, ensure_ascii=False, sort_keys=True,
                                     separators=(",", ":")).encode()).hexdigest()[:16]

def explicit_check(raw):
    c = raw.get("check")
    if c is None:
        return "none", {}, {}
    if c.get("self"):
        return "self", c, {"referenceCount": 1}
    if "outs" in c:
        return "predict", c, {"referenceCount": len(c["outs"]),
                              "containsIntentionalEmptyLine": any("" in x for x in c["outs"]),
                              "knownIncorrectVariants": len(c.get("wrong", [])),
                              "requireAllOrders": bool(c.get("needAll"))}
    if "concepts" in c:
        return "oral", c, {"criterionCount": len(c["concepts"]), "misconceptionCues": len(c.get("false", []))}
    if "must" in c:
        return "code", c, {"referenceCount": 1 + len(c.get("accept", [])), "strictCode": bool(c.get("strictCode")),
                           "knownPatternsCount": len(c.get("not", [])), "requiredSignsCount": len(c["must"])}
    raise ValueError("unknown check contract for " + raw["id"])

def review_route(role, raw):
    frameworks = sorted(set(re.findall(r'^\s*import\s+(UIKit|SwiftUI|MapKit|Combine|CoreData|WebKit)\b',
                                        raw.get("code", ""), re.M)))
    if role in ("explain", "memory", "review"):
        return "Своя рубрика/самосверка; не выставлять машинный зачёт объяснения."
    if role == "screen":
        return "Поля состояния по сценарию; для настоящего интерфейса нужен отдельный Apple UI-тест."
    if frameworks:
        return ("В примере есть " + ", ".join(frameworks) +
                ": сверить требования Apple SDK и что является поведением, а не только компиляцией.")
    if role == "forecast":
        return "Сначала определить: stdout, значение функции, поля, или порядок событий; сверить эталон."
    if role in ("construction", "diagnosis", "tests", "transfer"):
        return ("Разметить контракт; если задача о поведении кода — доверенные Swift-fixtures, "
                "иначе критерии разбора/самосверки.")
    return "Проверить авторский ключ и определить подходящий формат."

def practice_entry(ref, path, raw, branch, ids, bank):
    sid = raw["id"]
    taskid = ("bank/" if bank else "step/" + ids[0] + "/") + sid
    role = BANK_ROLES[raw["type"]] if bank else STEP_ROLES[sid]
    config, ch, variants = explicit_check(raw)
    is_oral = raw.get("type") == "Устно" if bank else sid == "s5"
    is_forecast_gate = raw.get("type") in ("Предскажи вывод", "Предскажи поведение", "Предскажи гонку") if bank else sid == "s1"
    gate = ("6 слов/токенов" if is_oral else "12 знаков без пробелов")
    if not is_oral and config == "predict":
        gate = "1..12 знаков без пробелов: минимум по существующим строкам"
    current = {
        "none": "ключ после попытки; без машинного результата, далее самооценка",
        "self": "явно объявленная свободная самосверка по ключу",
        "predict": "одиночное поле после ключа; эвристическое сравнение результата, не причин",
        "oral": "после ключа вопросы по словам, не оценка смысла",
        "code": "после ключа статическая сверка ключа/варианта, не запуск",
    }[config]
    exp = "не проверено автоматически"
    readiness = {
        "none": "manual-contract-needed", "self": "keep-self-check",
        "predict": "legacy-compatible-only", "oral": "manual-rubric",
        "code": "needs-contract-and-runtime-or-manual",
    }[config]
    fit = list(REVIEW[role])
    if is_forecast_gate:
        fit.insert(0, "safe attempt gate: nonblank forecast unlocks self-check, not an automatic mark")
    follow = raw.get("optionalFollowup")
    if follow:
        if config not in ("code", "predict"):
            raise ValueError("unexpected Optional mode")
        current += "; платформа также предлагает отдельную безопасную предварительную сверку"
        fit.insert(0, "retain opted-in exact Optional status and distinct new-input exercise")
    if taskid == "step/state/s1":
        fit.insert(0, "текущее check.outs описывает экран, а не stdout")
    if is_oral:
        fields = [{"name": "answer", "required": True, "format": "free explanation; existing reveal threshold: 6 words/tokens"}]
    else:
        fields = [{"name": "answer", "required": True, "format": "free combined field; historical reveal threshold: " + gate}]
    if follow and config == "predict":
        fields.append({"name": "preview.stdout", "required": True, "format": "separate exact lines (only optional preview)"})
        fields.append({"name": "preview.why", "required": False, "format": "free note; never graded"})
    if follow and config == "code":
        fields.append({"name": "preview.code", "required": True, "format": "static match only (only optional preview)"})
    content_signature = signature([raw.get(k, "").replace("\r\n","\n") for k in ("prompt","code","key")])
    return {"id": taskid, "family": "bank" if bank else "step",
            "content_signature": content_signature,
            "topic_ids": ids, "branch": branch, "title": raw["title"],
            "revision": signature(raw), "source": source(ref, path, sid), "role": role,
            "original_type": raw.get("type", sid), "has_reference": bool(raw.get("key")),
            "current_check": config, "current_feedback": current, "current_fields": fields,
            "explanation_automatic": False, "observed_scope": exp, "legacy_config": variants,
            "review": fit, "readiness": readiness, "negative_cases": NEGATIVES[role],
            "proposed_evidence_fields": EVIDENCE_FIELDS[role], "proposed_review_path": review_route(role,raw),
            "asset_hint": "iOS SDK only from imports; not a promise of availability" if
            re.search(r'^\s*import\s+(UIKit|SwiftUI|MapKit|Combine|CoreData|WebKit)\b', raw.get("code", ""), re.M) else "",
            "safe_gate_migration": is_forecast_gate, "grading_installed": False}

def extra(ref, path, identifier, family, title, role, raw, readiness, fields, current, expected=0, topics=(), branch=None,
          marker=None, line=1):
    return {"id": identifier, "family": family, "topic_ids": list(topics), "branch": branch,
            "title": title, "revision": signature(raw),
            "source": source(ref, path, pattern=marker, fallback=line),
            "role": role, "original_type": family, "has_reference": expected != 0,
            "current_check": readiness, "current_feedback": current, "current_fields": fields,
            "explanation_automatic": False, "observed_scope": "only the documented scope above",
            "legacy_config": {"referenceCount": expected}, "review": REVIEW[role], "readiness": readiness,
            "negative_cases": NEGATIVES[role], "asset_hint": "", "safe_gate_migration": False,
            "proposed_evidence_fields": EVIDENCE_FIELDS[role],
            "proposed_review_path": "Оставить текущий учебный режим; новая машинная оценка не назначена.",
            "grading_installed": False}

def build_inventory(ref):
    grouped = js_branches()
    topics = {tid: branch for branch, ids in grouped for tid in ids}
    datum = build_data()
    if set(topics) != set(datum["content"]) or len(topics) != 80:
        raise ValueError("map and content disagree")
    rows = []
    followups = []
    for branch, tids in grouped:
        for tid in tids:
            rel = "content/steps/" + tid + ".json"
            steps = json.loads(read(rel))
            if [x["id"] for x in steps] != list(STEP_ROLES):
                raise ValueError("expected s1..s7 for " + tid)
            for raw in steps:
                item = practice_entry(ref, rel, raw, branch, [tid], False)
                rows.append(item)
                if "optionalFollowup" in raw:
                    followups.append((item, raw["optionalFollowup"]))
    source_files = [ROOT / "content/base/bank.json"] + sorted((ROOT / "content/bank").glob("*.bank.json"))
    for rel in source_files:
        path = rel.relative_to(ROOT).as_posix()
        for raw in json.loads(read(path)):
            ids = raw["topics"]
            if not ids or not all(i in topics for i in ids):
                raise ValueError("invalid topic reference, " + raw["id"])
            item = practice_entry(ref, path, raw, topics[ids[0]], ids, True)
            rows.append(item)
            if "optionalFollowup" in raw:
                followups.append((item, raw["optionalFollowup"]))
    bank_ids = {row["id"][5:] for row in rows if row["family"] == "bank"}
    if bank_ids != {row["id"] for row in datum["bank"]}:
        raise ValueError("bank mismatch from build data")

    p = "content/start.json"
    for i, v in enumerate(datum["start"], 1):
        poss = list(re.finditer(r'"title"\s*:', read(p)))
        line = read(p).count("\n", 0, poss[i-1].start()) + 1
        rows.append(extra(ref, p, "intro-v1/" + slug(i), "intro-v1", v["title"], "guided", v, "legacy-scalar",
                          [{"name": "shortAnswer", "required": True, "format": "legacy single value"}],
                          "проверка короткого значения; доступ к следующему шагу отдельно", 1, line=line))
    p = "content/start_v2.json"
    for v in datum["startV2"]["lessons"]:
        rows.append(extra(ref, p, "intro-v2/" + v["id"], "intro-v2", v["title"], "forecast", v, "exact-output",
                          [{"name": "stdout", "required": True, "format": "exact multiline; CRLF/bare CR to LF; one terminal LF permitted"},
                           {"name": "why", "required": False, "format": "self note"},
                           {"name": "transfer", "required": False, "format": "new attempt or notes; no autoscore"}],
                          "точный вывод; пояснение и перенос отдельно не оценены", 1,
                          marker=r'"id"\s*:\s*"' + re.escape(v["id"]) + r'"'))
    final = datum["startV2"]["finale"]
    rows.append(extra(ref, p, "intro-v2-final/" + final["id"], "intro-v2-final", final["title"], "project", final,
                      "attempt-only", [{"name": "draft", "required": True, "format": "nonblank submitted draft, not executed"},
                                       {"name": "forecast", "required": False, "format": "narrative notes"}],
                      "сохраняет попытку; решение и перенос не запускаются", len(final["cases"]),
                      marker=r'"id"\s*:\s*"' + re.escape(final["id"]) + r'"'))
    bridge = datum["startV2"]["optionalBridge"]
    rows.append(extra(ref, p, "intro-v2-bridge/optional", "worked", "Мост к Optional", "worked", bridge,
                      "worked-only", [], "объяснение и готовый пример, не задание",
                      marker=r'"optionalBridge"\s*:'))
    for t, b in topics.items():
        guide = datum["guides"][t]
        rows.append(extra(ref, "content/guides.json", "guide/" + t, "guide", t, "guided", guide,
                          "legacy-scalar", [{"name": "shortAnswer", "required": True, "format": "legacy single value"}],
                          "проверка короткого ответа на похожем примере, не решения ступени", 1, [t], b,
                          marker=r'^\s*"' + re.escape(t) + r'"\s*:\s*\{'))
        lesson = datum["content"][t]["lesson"]
        path = "content/lessons/" + t + ".md"
        qs = lesson.get("check", [])
        keys = lesson.get("answers", [])
        if len(keys) != len(qs):
            raise ValueError("recall answer mismatch for " + t)
        for i, question in enumerate(qs, 1):
            rows.append(extra(ref, path, "recall/" + t + "/" + slug(i), "recall", t + " · " + slug(i),
                              "recall", question, "keep-self-check",
                              [{"name": "freeRecall", "required": False, "format": "written (gate) or mental recall"}],
                              "ответ показать → вспомнил / частично / нет; не машинная оценка", 1, [t], b,
                              marker=r'^## Проверь себя\s*$'))
    for item, variant in followups:
        rows.append(extra(ref, item["source"]["path"], "optional-transfer/" + variant["id"], "optional-transfer",
                          variant["title"], "transfer", variant, "exact-output-plus-closed-rule",
                          [{"name": "stdout", "required": True, "format": "strict lines (CRLF and one terminal LF allowed)"},
                           {"name": "reasonNote", "required": False, "format": "self note"},
                           {"name": "oneRuleChoice", "required": True, "format": "after a matching forecast; separate outcome"}],
                          "прогноз и один выбор правила отдельно, без курса/прогресса", 1, item["topic_ids"], item["branch"],
                          marker=r'"id"\s*:\s*"' + re.escape(variant["id"]) + r'"'))
    for i, ((b, _), v) in enumerate(zip(grouped, datum["projects"], strict=True), 1):
        p = "content/projects.json"
        m = list(re.finditer(r'"title"\s*:', read(p)))[i-1]
        rows.append(extra(ref, p, "project/" + slug(i), "project", v["title"], "project", v, "keep-self-check",
                          [], "проверка предлагаемая вне браузера, свой опыт на новых данных",
                          branch=b, line=read(p).count("\n", 0, m.start()) + 1))
    byid = {r["id"]: r for r in rows}
    duplicates = [i for i, n in collections.Counter(r["id"] for r in rows).items() if n > 1]
    if duplicates:
        raise ValueError("duplicate IDs " + str(duplicates))
    for branch, (rid, _, _) in CASES.items():
        if byid[rid]["branch"] != branch:
            raise ValueError("wrong sample branch " + rid)
    expected = {"step": 560, "bank": 304, "intro-v1": 10, "intro-v2": 10, "intro-v2-final": 1,
                "worked": 1, "guide": 80, "recall": 240, "optional-transfer": 3, "project": 8}
    counts = dict(collections.Counter(r["family"] for r in rows))
    if counts != expected:
        raise ValueError("coverage changed; no silent drop: " + str(counts))
    core = [r for r in rows if r["family"] in ("step", "bank")]
    by_payload = collections.defaultdict(list)
    for r in core:
        by_payload[r["content_signature"]].append(r["id"])
    exact_duplicate_groups = [group for group in by_payload.values() if len(group) > 1]
    def check_counts(rs):
        return dict(sorted(collections.Counter(r["current_check"] for r in rs).items()))
    def branch_summary(b, ids):
        all_branch = [r for r in core if r["branch"] == b]
        return {"topics": len(ids), "steps": sum(r["family"] == "step" for r in all_branch),
                "bank_primary": sum(r["family"] == "bank" for r in all_branch), "check": check_counts(all_branch),
                "draft_gate_candidate": sum(r["safe_gate_migration"] for r in all_branch)}
    out = {"source_ref": ref, "kind": "inventory, not active grading config", "field_guide": FORMAT_FIELDS,
           "totals": counts, "core_checks": check_counts(core), "row_count": len(rows),
           "id_duplicates": duplicates, "core_exact_payload_duplicate_groups": exact_duplicate_groups,
           "branches": {b: branch_summary(b, ids) for b, ids in grouped},
           "bank_multi_topic": sum(len(r["topic_ids"]) > 1 for r in core if r["family"] == "bank"),
           "named_examples": [{"branch": b, "task": x[0], "source": byid[x[0]]["source"],
                               "needed_evidence": x[1], "negative_case": x[2]} for b, x in CASES.items()],
           "rows": rows}
    return out

def save_csv(path, inventory):
    labels = {"step":"Ступень", "bank":"Банк", "intro-v1":"Прежние основы", "intro-v2":"Новые основы",
              "intro-v2-final":"Мини-финал", "worked":"Готовый пример", "guide":"Разминка",
              "recall":"Выгрузка", "optional-transfer":"Перенос Optional", "project":"Мини-проект"}
    actions = {
        "manual-contract-needed":"Нужна авторская разметка; сейчас самосверка",
        "keep-self-check":"Оставить самосверку", "legacy-compatible-only":"Переносить только нынешний способ; вид результата проверить вручную",
        "manual-rubric":"Ручные критерии объяснения", "needs-contract-and-runtime-or-manual":"Нужны критерии поведения и Swift/UI либо самосверка",
        "legacy-scalar":"Оставить текущую проверку одного значения", "exact-output":"Разрешена строгая построчная проверка без изменения зачёта",
        "attempt-only":"Только попытка", "worked-only":"Пример, не проверка",
        "exact-output-plus-closed-rule":"Отдельные прогноз и выбор правила",
    }
    kinds = {"forecast":"Прогноз", "construction":"Решение/код", "diagnosis":"Диагностика", "explain":"Объяснение",
        "screen":"Состояние экрана", "transfer":"Перенос", "memory":"По памяти", "tests":"Тесты", "review":"Разбор",
        "project":"Проект", "guided":"Короткий ответ", "recall":"Самосверка", "worked":"Готовый пример"}
    edge = {
        "forecast":"Короткий верный ответ; правдоподобно неверный результат; верный результат с неверной причиной; пустые строки только по условию",
        "construction":"Обычный и крайний входы; другое рабочее решение; решение, подходящее только образцу",
        "diagnosis":"Симптом без причины; исправление, которое не устраняет сбой",
        "explain":"Другие слова при том же смысле; нужные термины с ошибочной причинной связью",
        "screen":"Устаревшее поле; состояние после действия; размеры, если влияют на результат",
        "transfer":"Новые входные данные; сохранение исходного условия; с подсказкой и без",
        "memory":"Пустой новый черновик; прошлый ключ; старая отметка без новой проверки",
        "tests":"Ошибочная реализация без отрицательного теста; отказ среды не равен ошибке ответа",
        "review":"Отличить пропущенный критерий от ошибочного; отказ среды",
        "project":"Успех, крайний вход и недоступная платформа; одна демонстрация не заменяет контракт",
        "guided":"Короткий верный и правдоподобно неверный ответы; только объявленные варианты",
        "recall":"Письменно или про себя; самосверка не равна автоматической оценке",
        "worked":"Показанный образец не считать собственным решением",
    }
    field_labels={"answer":"Ответ", "stdout":"Прогноз по строкам", "why":"Причина", "transfer":"Перенос",
        "draft":"Черновик", "forecast":"Прогноз", "reasonNote":"Причина", "oneRuleChoice":"Выбор правила",
        "shortAnswer":"Короткий ответ", "freeRecall":"Объяснение", "preview.stdout":"Вывод в предварительной форме",
        "preview.why":"Причина в предварительной форме", "preview.code":"Код в предварительной форме"}
    def sheet_safe(s):
        return "'" + s if isinstance(s,str) and s.lstrip().startswith(("=","+","-","@","\t","\r")) else s
    with path.open("w", newline="", encoding="utf-8-sig") as f:
        writer=csv.writer(f)
        writer.writerow(["ID","Раздел","Ветка","Темы","Название","Тип доказательства","Что проверяется сейчас","Поля",
                         "Разрешённый следующий шаг","Какое доказательство понадобится","Негативная проверка",
                         "Эталоны и варианты (известное число)",
                         "Короткий ответ открывает самосверку в черновике","Ревизия задания","Исходник"])
        for r in inventory["rows"]:
            fields="; ".join(field_labels[x["name"]]+(" (обязательно)" if x["required"] else " (необязательно)")
                             for x in r["current_fields"])
            writer.writerow(map(sheet_safe, (r["id"],labels[r["family"]],r["branch"] or "",", ".join(r["topic_ids"]),
                r["title"],kinds[r["role"]],r["current_feedback"],fields,actions[r["readiness"]],r["proposed_review_path"],
                edge[r["role"]],r["legacy_config"].get("referenceCount",""),
                "да" if r["safe_gate_migration"] else "нет",r["revision"],r["source"]["permalink"])))

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--csv", type=Path)
    parser.add_argument("--summary", action="store_true")
    parser.add_argument("--ref", default=None)
    args = parser.parse_args()
    ref = args.ref or subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    if not re.fullmatch(r"[a-f0-9]{40}", ref):
        parser.error("--ref must be an immutable 40-character git SHA")
    data = build_inventory(ref)
    if args.out:
        args.out.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    if args.csv:
        save_csv(args.csv, data)
    if args.summary or not (args.out or args.csv):
        print(json.dumps({k: v for k, v in data.items() if not args.summary or k != "rows"},
                         ensure_ascii=False, indent=2))

if __name__ == "__main__":
    main()
