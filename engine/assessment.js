/* Pure feedback: no DOM, no storage, no compiler, no evaluation of learner code. */
(function (root) {
  "use strict";
  const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
  const isObject = x => x !== null && typeof x === "object" && !Array.isArray(x);
  const OUT_POLICIES = Object.freeze({
    // Each entry point opts in explicitly. Never apply these rules to code or plain explanation.
    v2Console: Object.freeze({ crlf: true, bareCr: true, oneTerminalEnter: true, accidentalBlankHint: true }),
    optionalConsole: Object.freeze({ crlf: true, bareCr: false, oneTerminalEnter: true, accidentalBlankHint: false }),
    strict: Object.freeze({ crlf: false, bareCr: false, oneTerminalEnter: false, accidentalBlankHint: false }),
  });
  const result = (status, reason, more) => Object.assign({status, reason}, more || {});
  function cleanLineEndings(s, p) {
    if (p.crlf) s = s.replace(/\r\n/g, "\n");
    if (p.bareCr) s = s.replace(/\r/g, "\n");
    return s;
  }
  function isOutputFixture(lines) {
    return Array.isArray(lines) && lines.length > 0 &&
      lines.every(l => typeof l === "string" && !/[\n\r]/.test(l));
  }
  function compareOutput(answer, lines, policy = "strict") {
    if (!own(OUT_POLICIES, policy) || !isOutputFixture(lines))
      return result("unavailable", "fixture");
    if (typeof answer !== "string") return result("unavailable", "input");
    if (!answer.length) return result("missing", "no-input");
    const p = OUT_POLICIES[policy];
    const raw = cleanLineEndings(answer, p).split("\n");
    const canIgnoreEnter = p.oneTerminalEnter && raw.length > 1 && raw[raw.length-1] === "";
    const candidates = canIgnoreEnter ? [raw, raw.slice(0,-1)] : [raw];
    const sameLength = candidates.find(a => a.length === lines.length);
    if (sameLength && sameLength.every((l,i) => l === lines[i])) return result("matched", "exact");
    // Hint only when one extra empty line *inside* the submission is the sole difference.
    // If the author intentionally printed a blank line, do not suggest removing blank lines.
    if (p.accidentalBlankHint && lines.length > 1 && lines.every(l => !/^[ \t]*$/.test(l))) {
      const byInsertion = candidates.find(a => a.length === lines.length + 1);
      const idx = byInsertion?.findIndex((l,i) => i > 0 && i < byInsertion.length-1 &&
        /^[ \t]*$/.test(l) && byInsertion.slice(0,i).every((v,k) => v === lines[k]) &&
        byInsertion.slice(i+1).every((v,k) => v === lines[k+i]));
      if (idx >= 0) return result("format-difference", "one-extra-blank", {line: idx+1});
    }
    if (!sameLength) return result("different", "line-count");
    return result("different", "line-content", {line:sameLength.findIndex((l,i) => l !== lines[i]) + 1});
  }
  // Existing Optional callers receive the exact old shape and width, not a new credit rule.
  function optionalOutput(answer, lines) {
    // The old Key rubric can store arbitrary string lines. Such legacy fixtures may contain a
    // literal CR (different from CRLF); do not change their old comparison or silently pass them.
    if (!Array.isArray(lines) || !lines.length || lines.some(l=>typeof l!=="string")) return null;
    const raw = typeof answer === "string" ? answer : "";
    if (!raw) return {v:"empty"};
    if (!isOutputFixture(lines)) {
      const a = raw.replace(/\r\n/g,"\n").split("\n");
      if (a.length === lines.length + 1 && a[a.length-1] === "") a.pop();
      if (a.length !== lines.length) return {v:"count",count:lines.length};
      const fail = a.findIndex((line,i)=>line!==lines[i]);
      return fail < 0 ? {v:"ok"} : {v:"line",line:fail+1};
    }
    const r = compareOutput(raw, lines, "optionalConsole");
    if (r.status === "matched") return {v:"ok"};
    if (r.reason === "line-count") return {v:"count",count:lines.length};
    if (r.reason === "line-content") return {v:"line",line:r.line};
    return null;
  }

  const FIELD_NAME = /^[a-zA-Z][a-zA-Z0-9_]{0,47}$/;
  function compareScalar(spec, response) {
    if (!isObject(spec) || !own(spec,"expected")) return result("unavailable","fixture");
    const trim = (v, p) => p === "ascii-edge" ? v.replace(/^[ \t]+|[ \t]+$/g,"") : v;
    const p = spec.edgeSpace || "preserve";
    if (p !== "ascii-edge" && p !== "preserve") return result("unavailable","policy");
    const expected = spec.expected;
    if (spec.type === "integer" && !Number.isSafeInteger(expected)) return result("unavailable","fixture");
    if (spec.type === "boolean" && typeof expected !== "boolean") return result("unavailable","fixture");
    if (spec.type === "text" && typeof expected !== "string") return result("unavailable","fixture");
    if (!["integer","boolean","text"].includes(spec.type)) return result("unavailable","type");
    if (typeof response !== "string") return result(response === undefined ? "missing" : "different","input");
    const value = trim(response,p);
    if (!value.length) {
      // A deliberately empty text field is valid only when explicitly declared by its author.
      if (spec.type === "text" && spec.allowEmpty === true && expected === "")
        return result("matched","typed-text");
      return result("missing","no-input");
    }
    if (spec.type === "text") return result(value === expected ? "matched" : "different","typed-text");
    if (spec.type === "boolean") {
      if (!/^(true|false)$/.test(value)) return result("format-difference","boolean-shape");
      return result((value === "true") === expected ? "matched" : "different","typed-boolean");
    }
    const n = Number(value);
    if (!/^-?(0|[1-9]\d*)$/.test(value) || !Number.isSafeInteger(n))
      return result("format-difference","integer-shape");
    return result(n === expected ? "matched" : "different","typed-integer");
  }

  function compareFields(fields, answer) {
    if (!Array.isArray(fields) || !fields.length || !isObject(answer) ||
        fields.some(f => !isObject(f) || typeof f.id !== "string" || !FIELD_NAME.test(f.id)) ||
        new Set(fields.map(f=>f.id)).size !== fields.length) return result("unavailable","schema");
    const scope = new Set(fields.map(f=>f.id));
    if (Object.keys(answer).some(k=>!scope.has(k))) return result("format-difference","unknown-field");
    const items = fields.map(f => ({id:f.id, ...compareScalar(f,own(answer,f.id)?answer[f.id]:undefined)}));
    return result(items.some(x=>x.status==="unavailable") ? "unavailable" :
      items.every(x=>x.status==="matched") ? "matched" : "partial","named-fields",{fields:items});
  }
  // Modern typed grading is only used when a real, authored fixture is provided. It never writes mastery.
  function assess(contract, answer) {
    if (!isObject(contract)) return result("unavailable","no-contract");
    switch(contract.kind) {
      case "stdout": return compareOutput(answer,contract.lines,contract.policy);
      case "scalar": return compareScalar(contract,answer);
      case "fields": return compareFields(contract.fields,answer);
      case "manual": return result("self-check","human-review");
      case "behavior": return result("unavailable","requires-runtime");
      case "analysis": return result("self-check","explanation-not-graded");
      default: return result("unavailable","unverified-contract");
    }
  }

  // The documented first step is the forecast for every topic. This gates only *viewing*
  // a self-check key after a written attempt, not the result, mastery or spaced repetition.
  const BANK_FORECAST_TYPES = new Set(["Предскажи вывод","Предскажи поведение","Предскажи гонку"]);
  function forecastDraft(task, inBank) {
    return !!task && (inBank ? BANK_FORECAST_TYPES.has(task.type) : task.id === "s1");
  }
  // Only for the existing 16 legacy forecast rubrics. It describes evidence, not the mechanism.
  const LEGACY_SURFACES = Object.freeze({
    "step/opt/s1":"stdout","step/bigo/s1":"stdout","step/coll/s1":"stdout","step/enum/s1":"stdout",
    "step/err/s1":"stdout","step/skel/s1":"stdout","step/urls/s1":"stdout","step/weak/s1":"stdout",
    "bank/opt-b1":"stdout","bank/hof-b2":"stdout",
    "step/state/s1":"screen",
    "step/flow/s1":"values","step/func/s1":"values","step/hof/s1":"values","step/setdict/s1":"values",
    "step/async/s1":"values",
  });
  const PRESENTATION = Object.freeze({
    stdout:Object.freeze({matched:"Вывод совпал", scope:"проверены строки вывода", mismatch:"вывод другой",
      instructions:"Сначала вывод построчно, затем объяснение."}),
    screen:Object.freeze({matched:"Значения на экране совпали", scope:"сравнили записанные значения; интерфейс не запускался",
      mismatch:"одно из записанных значений экрана отличается", instructions:"Сначала перечисли, что видно на экране, в порядке из задания. Потом объясни, что изменилось."}),
    values:Object.freeze({matched:"Результат совпал", scope:"сравнили записанные значения; причину не оценивали",
      mismatch:"одно из записанных значений отличается", instructions:"Сначала запиши значения по порядку из задания. Остальные части ответа сверь отдельно."}),
  });
  function forecastPresentation(id) {
    return PRESENTATION[own(LEGACY_SURFACES,id) ? LEGACY_SURFACES[id] : "values"];
  }
  const api = Object.freeze({assess,compareOutput,optionalOutput,forecastDraft,forecastPresentation,OUT_POLICIES,LEGACY_SURFACES});
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.SynAssessment = api;
})(typeof self !== "undefined" ? self : this);
