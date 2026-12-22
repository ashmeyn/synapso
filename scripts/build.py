"""Synapso build: content/ + engine/ -> dist/index.html (one self-contained page).

engine/template.html is the markup with __INLINE:<path>__ markers for engine/styles.css, engine/app.js and
engine/vendor/*.js (three.js r128); the build inlines them back verbatim, then puts the data in place of __DATA__.

    python3 scripts/build.py            # build dist/index.html
    python3 scripts/build.py --check X  # also compare the built data with a JSON file X (e.g. data from the lab)
    python3 scripts/build.py --template-out F  # also write the assembled one-file template (with __DATA__) to F

Data shape (what the engine reads from __DATA__):
  content[id]  = base/content.json[id] + lesson (parsed from content/lessons/<id>.md) + steps (content/steps/<id>.json)
  lesson       = {prereqs, mission, scenario, goals, base, deeper, check, answers?}
                 check   = questions (HTML) from the first list of «## Проверь себя»
                 answers = items of the optional «## Ответы к «Проверь себя»» section (same order as check;
                           not part of base; key absent while the lesson has no answers)
  steps[i]     = {id, title, prompt, code, key, points?, check?}; points = 3–5 required items (HTML) for keys > 25 lines
                 check = the autocheck rubric (docs/content-format.md, «Рубрика автопроверки»): plain text, never HTML;
                 scripts/check_rubrics.js verifies it against the key before the build; its `for` stamp stays out of the page
  tasks, cases, ref = base/*.json
  bank         = base/bank.json + content/bank/*.bank.json in file-name order (zz-live goes last on purpose); check? as in steps
"""
import glob, hashlib, html, json, os, re, shutil, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
P = lambda *a: os.path.join(ROOT, *a)

# Icons: engine/icons/icon.svg is the source; the PNGs are rendered from it (see engine/icons/README.md).
ICON_FILES = ['icon.svg', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png']
ICON_TAGS = ('<link rel="icon" type="image/svg+xml" href="icon.svg">\n'
             '<link rel="apple-touch-icon" href="apple-touch-icon.png">\n'
             '<link rel="manifest" href="manifest.webmanifest">\n')
MANIFEST = {'name': 'Synapso', 'short_name': 'Synapso', 'lang': 'ru', 'start_url': './', 'scope': './',
            'display': 'standalone', 'background_color': '#050607', 'theme_color': '#050607',
            'icons': [{'src': 'icon-192.png', 'sizes': '192x192', 'type': 'image/png'},
                      {'src': 'icon-512.png', 'sizes': '512x512', 'type': 'image/png'},
                      {'src': 'icon.svg', 'sizes': 'any', 'type': 'image/svg+xml'}]}


def inline(s):
    s = html.escape(s, quote=False)
    s = re.sub(r'`([^`]+)`', lambda m: '<code>' + m.group(1) + '</code>', s)
    s = re.sub(r'\*\*(.+?)\*\*', r'<b>\1</b>', s)
    s = re.sub(r'(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])', r'<em>\1</em>', s)
    s = re.sub(r'\[([^\]]+)\]\((https?://[^)]+)\)', r'<a href="\2" target="_blank" rel="noopener">\1</a>', s)
    return s


CHECK_H = 'Проверь себя'
ANSWERS_H = 'Ответы к «Проверь себя»'


def parse_md(text, name='?'):
    fm = {}
    if text.startswith('---'):
        _, head, text = text.split('---', 2)
        key = None
        for line in head.strip().splitlines():
            if line.startswith('- ') and key:
                fm.setdefault(key, []).append(inline(line[2:].strip()))
            elif ':' in line:
                key, val = line.split(':', 1); key = key.strip(); val = val.strip()
                if val: fm[key] = inline(val)
    layers = {'base': [], 'deeper': []}; layer = 'base'; sec = None
    check_sec = answers_sec = None
    lines = text.splitlines(); i = 0; para = []

    def flush():
        nonlocal para
        if para and sec is not None:
            sec['body'].append({'t': 'p', 'html': inline(' '.join(para))})
        para = []

    while i < len(lines):
        ln = lines[i]
        if ln.startswith('# '):
            flush(); layer = 'deeper'; sec = None
        elif ln.startswith('## '):
            flush(); h = ln[3:].strip(); sec = {'h': inline(h), 'body': []}
            if h == ANSWERS_H:
                if layer != 'base':
                    raise SystemExit(f'lesson {name}: «## {ANSWERS_H}» must be in the base layer, before # ГЛУБЖЕ')
                if check_sec is None:
                    raise SystemExit(f'lesson {name}: «## {ANSWERS_H}» without a «## {CHECK_H}» section before it')
                answers_sec = sec  # kept out of base: shown only on the «Выгрузка» screen
            else:
                layers[layer].append(sec)
                if h == CHECK_H and layer == 'base': check_sec = sec
        elif ln.startswith('```'):
            flush(); code = []; i += 1
            while i < len(lines) and not lines[i].startswith('```'):
                code.append(lines[i]); i += 1
            sec['body'].append({'t': 'code', 'code': '\n'.join(code)})
        elif ln.startswith('- '):
            flush(); items = []
            while i < len(lines) and lines[i].startswith('- '):
                items.append(inline(lines[i][2:].strip())); i += 1
            sec['body'].append({'t': 'ul', 'items': items}); continue
        elif ln.startswith('> '):
            flush(); note = []
            while i < len(lines) and lines[i].startswith('> '):
                note.append(lines[i][2:].strip()); i += 1
            sec['body'].append({'t': 'note', 'html': inline(' '.join(note))}); continue
        elif not ln.strip():
            flush()
        else:
            para.append(ln.strip())
        i += 1
    flush()
    out = {'prereqs': [re.sub(r'<[^>]+>', '', x) for x in fm.get('prereqs', [])], 'mission': fm.get('mission', ''),
           'scenario': fm.get('scenario', ''), 'goals': fm.get('goals', []),
           'base': layers['base'], 'deeper': layers['deeper']}
    if check_sec is not None:
        out['check'] = next((b['items'] for b in check_sec['body'] if b['t'] == 'ul'), [])
    if answers_sec is not None:
        answers = [x for b in answers_sec['body'] if b['t'] == 'ul' for x in b['items']]
        if len(answers) != len(out['check']):
            raise SystemExit(f'lesson {name}: «{ANSWERS_H}» has {len(answers)} items, '
                             f'«{CHECK_H}» has {len(out["check"])} questions (must be equal, same order)')
        out['answers'] = answers
    return out


def load(name):
    return json.load(open(P('content', 'base', name + '.json')))


LONG_KEY = 25  # a key longer than this needs «points»: 3–5 required items the learner grades against
LONG_WITHOUT_POINTS = []


def page_check(ch):
    """The rubric as the page needs it: the `for` stamp and the `swift` compile hints are build-time only."""
    return {k: v for k, v in ch.items() if k not in ('for', 'swift')}


def rubric_guard():
    """scripts/check_rubrics.js (Node, the page's own engine): a rubric that contradicts its key, or a key changed
    without the rubric being reviewed and stamped again, stops the build."""
    import subprocess
    try:
        r = subprocess.run(['node', P('scripts', 'check_rubrics.js')], capture_output=True, text=True)
    except FileNotFoundError:
        raise SystemExit('the rubric guard needs Node.js (scripts/check_rubrics.js): install node or add it to PATH')
    if r.returncode:
        raise SystemExit((r.stdout + r.stderr).strip() + '\nrubric guard failed (rules: scripts/check_rubrics.js, docs/content-format.md)')


def validate_start_v2(course):
    def texts(obj, keys):
        return all(isinstance(obj.get(k), str) and obj[k].strip() for k in keys)

    def strings(values, allow_empty=False):
        return isinstance(values, list) and bool(values) and all(
            isinstance(value, str) and (allow_empty or value.strip()) for value in values)

    lessons, finale, bridge = (course[k] for k in ('lessons', 'finale', 'optionalBridge'))
    ids = [row['id'] for row in lessons] + [finale['id']]
    if len(lessons) != 10 or len(set(ids)) != len(ids) or not all(re.fullmatch(r'[a-z][a-z0-9-]+', k) for k in ids):
        raise SystemExit('start_v2: ten lessons and one finale with distinct stable IDs are required')
    for row in lessons:
        worked, practice = row['worked'], row['practice']
        if not (texts(row, ('title', 'short', 'transfer', 'next')) and texts(worked, ('code',)) and
                texts(practice, ('code', 'prompt', 'why')) and strings(worked['before']) and strings(worked['after']) and
                all(strings(part['output'], allow_empty=True) and
                    ('setup' not in part or texts(part, ('setup',))) for part in (worked, practice))):
            raise SystemExit(f'incomplete start_v2 lesson: {row["id"]}')
    if not (texts(finale, ('title', 'short', 'task', 'transfer', 'next', 'code')) and
            finale['links'] and all(texts(link, ('label',)) and link['lesson'] in ids[:-1] for link in finale['links']) and
            len(finale['cases']) == 3 and all(texts(case, ('label',)) and strings(case['output'], allow_empty=True) and
                (i == 0 or bool(case.get('edits')) and all(texts(edit, ('from','to')) for edit in case['edits']))
                for i, case in enumerate(finale['cases'])) and
            texts(bridge, ('short', 'code', 'why')) and strings(bridge['output'])):
        raise SystemExit('incomplete start_v2 finale or Optional bridge')



OPTIONAL_FOLLOWUPS = {'opt/s1', 'bank/opt-b1', 'bank/opt-b2'}


def optional_followup(task, ref):
    row = task.get('optionalFollowup')
    if ref not in OPTIONAL_FOLLOWUPS:
        if row is not None:
            raise SystemExit(f'optionalFollowup is not enabled for {ref}')
        return {}
    def text(obj, key):
        return isinstance(obj.get(key), str) and bool(obj[key].strip())

    if not isinstance(row, dict) or not all(text(row, k) for k in ('id', 'title', 'code')):
        raise SystemExit(f'missing optionalFollowup for {ref}')
    out, rule = row.get('output'), row.get('rule')
    if not (re.fullmatch(r'[a-z][a-z0-9-]+', row['id']) and isinstance(out, list) and out and
            all(isinstance(line, str) and '\n' not in line and '\r' not in line for line in out) and any(out) and
            isinstance(rule, dict) and all(text(rule, k) for k in ('question', 'why')) and
            isinstance(rule.get('choices'), list) and len(rule['choices']) == 3 and
            all(isinstance(choice, str) and choice.strip() for choice in rule['choices']) and
            len(set(rule['choices'])) == 3 and type(rule.get('correct')) is int and 0 <= rule['correct'] < 3):
        raise SystemExit(f'invalid optionalFollowup for {ref}')
    return {'optionalFollowup': row}


def evidence_pilot(content):
    """Only these authored scenarios participate; no fallback to guessing a task contract."""
    with open(P('content', 'evidence-pilot.json'), encoding='utf-8') as f:
        pilot = json.load(f)
    if pilot.get('version') != 1 or type(pilot.get('pauseHours')) is not int or not 1 <= pilot['pauseHours'] <= 168:
        raise SystemExit('invalid evidence pilot revision or pause')
    if set(pilot['skills']) != {'opt', 'coll'}:
        raise SystemExit('the evidence pilot covers Optional and collections only')
    seen = set()
    for topic, skill in (*pilot['skills'].items(), ('oral', {'label': 'oral', 'cases': [pilot['oral']]})):
        if not skill['label'].strip() or len(skill['cases']) != (1 if topic == 'oral' else 4):
            raise SystemExit(f'incomplete evidence pilot: {topic}')
        code_examples = set()
        for i, example in enumerate(skill['cases']):
            ref, reason = example['id'], example['reason']
            if i == 0 and topic != 'oral':
                if example.get('source') != topic + '/s1' or 'code' in example:
                    raise SystemExit(f'first evidence case must use the existing exercise: {topic}')
                example['code'] = next(s['code'] for s in content[topic]['steps'] if s['id'] == 's1')
            elif 'source' in example:
                raise SystemExit(f'new evidence case must not point at an earlier example: {ref}')
            code = example['code']
            if (not re.fullmatch(r'[a-z][a-z0-9-]+-v1', ref) or ref in seen or not example['title'].strip()
                    or not code.strip() or code in code_examples):
                raise SystemExit(f'invalid or duplicate evidence example: {ref}')
            outputs, types = example['outputs'], {'text': str, 'boolean': bool, 'integer': int}
            if not (1 <= len(outputs) <= 5 and all(isinstance(row, list) and len(row) == 2 and row[0] in types
                    and type(row[1]) is types[row[0]] and (row[0] != 'text' or '\r' not in row[1] and '\n' not in row[1])
                    and (row[0] != 'integer' or abs(row[1]) < 2**53) for row in outputs)):
                raise SystemExit(f'invalid evidence fields: {ref}')
            if 'type' in example and not (len(example['type']) == 2 and all(
                    re.fullmatch(r'[a-zA-Z]\w*', x) for x in example['type'])):
                raise SystemExit(f'invalid type question: {ref}')
            choices = reason['choices']
            if not (len(choices) == len(set(choices)) == 3 and all(c.strip() for c in choices)
                    and reason['question'].strip() and reason['why'].strip()
                    and type(reason['correct']) is int and 0 <= reason['correct'] < len(choices)):
                raise SystemExit(f'invalid evidence cause: {ref}')
            seen.add(ref)
            code_examples.add(code)
    return pilot


READING_PILOT = ('opt', 'coll', 'func', 'enum', 'flow', 'hof', 'err', 'skel', 'bigo', 'setdict')
READING_SOURCE_PREFIXES = (
    'https://github.com/swiftlang/swift-book/blob/main/TSPL.docc/LanguageGuide/',
    'https://developer.apple.com/documentation/swift/',
    'https://ocw.mit.edu/courses/6-006-introduction-to-algorithms-spring-2020/',
    'https://xlinux.nist.gov/dads/HTML/',
    'https://www.hackingwithswift.com/quick-start/beginners/',
)


def load_reading_pilot(content):
    """The supplements are deliberately separate from lessons, keys, progress and task contracts."""
    with open(P('content', 'reading-pilot.json'), encoding='utf-8') as f:
        cards = json.load(f)
    if not isinstance(cards, dict) or tuple(cards) != READING_PILOT:
        raise SystemExit('reading pilot: expected exactly the first ten numbered topics')
    def string(value):
        return isinstance(value, str) and bool(value.strip())
    for topic, card in cards.items():
        if not content[topic].get('lesson', {}).get('mission'):
            raise SystemExit(f'reading pilot: no mission card for {topic}')
        if not isinstance(card, dict) or any(not string(card.get(k)) for k in ('need', 'before', 'after', 'why', 'code')):
            raise SystemExit(f'reading pilot: missing original text for {topic}')
        out = card.get('output')
        if not isinstance(out, list) or not 1 <= len(out) <= 6 or any(not string(x) or '\n' in x or '\r' in x for x in out):
            raise SystemExit(f'reading pilot: missing or invalid console output for {topic}')
        sources = card.get('sources')
        if not isinstance(sources, list) or not 1 <= len(sources) <= 3:
            raise SystemExit(f'reading pilot: expected one to three sources for {topic}')
        seen = set()
        for source in sources:
            if not isinstance(source, dict) or any(not string(source.get(k)) for k in ('title', 'url', 'read', 'kind')):
                raise SystemExit(f'reading pilot: missing source guidance for {topic}')
            url = source['url']
            if url in seen or not url.startswith(READING_SOURCE_PREFIXES) or re.search(r'[\s<>"\\]', url):
                raise SystemExit(f'reading pilot: invalid or duplicate source for {topic}')
            seen.add(url)
    return cards


def build_data():
    d = {k: load(k) for k in ('content', 'tasks', 'bank', 'cases', 'ref')}
    for name in ('start', 'guides', 'projects'):
        with open(P('content', name + '.json'), encoding='utf-8') as f:
            d[name] = json.load(f)
    with open(P('content', 'start_v2.json'), encoding='utf-8') as f:
        d['startV2'] = json.load(f)
    validate_start_v2(d['startV2'])
    for i, lesson in enumerate(d['start']):
        if not all(isinstance(lesson.get(k), str) and lesson[k].strip()
                   for k in ('title', 'text', 'example', 'prompt', 'answer', 'retry', 'why')):
            raise SystemExit(f'incomplete introduction: {i+1}')
    if set(d['guides']) != set(d['content']):
        raise SystemExit('guides.json must cover each topic exactly once')
    for tid, guide in d['guides'].items():
        if not all(isinstance(guide.get(k), str) and guide[k].strip()
                   for k in ('question', 'example', 'answer', 'retry', 'why', 'frame', 'transfer')):
            raise SystemExit(f'incomplete guide: {tid}')
        hints = guide.get('steps')
        if not isinstance(hints, list) or len(hints) != 4 or not all(isinstance(h, str) and h.strip() for h in hints):
            raise SystemExit(f'expected four practice hints: {tid}')
    for path in sorted(glob.glob(P('content', 'lessons', '*.md'))):
        tid = os.path.basename(path)[:-3]
        if tid not in d['content']:
            raise SystemExit(f'lesson {tid}: no such topic in content/base/content.json (add it there first)')
        d['content'][tid]['lesson'] = parse_md(open(path).read(), tid)
        d['content'][tid].pop('theory', None)
    for sp in sorted(glob.glob(P('content', 'steps', '*.json'))):
        sid = os.path.basename(sp)[:-5]
        if sid in d['content']:
            steps = json.load(open(sp))
            for s in steps:
                lines = s['key'].count('\n') + 1
                if 'points' in s:
                    pts = s['points']
                    if not (isinstance(pts, list) and 3 <= len(pts) <= 5 and all(isinstance(x, str) and x.strip() for x in pts)):
                        raise SystemExit(f'steps {sid}/{s["id"]}: points must be a list of 3–5 non-empty strings')
                    s['points'] = [inline(x) for x in pts]
                elif lines > LONG_KEY:
                    LONG_WITHOUT_POINTS.append(f'{sid}/{s["id"]}')
                optional_followup(s, sid + '/' + s['id'])
                if 'check' in s:
                    s['check'] = page_check(s['check'])
            d['content'][sid]['steps'] = steps
    d['evidencePilot'] = evidence_pilot(d['content'])
    d['readingPilot'] = load_reading_pilot(d['content'])
    if LONG_WITHOUT_POINTS:
        raise SystemExit(f'keys longer than {LONG_KEY} lines need «points» (3–5 items): ' + ', '.join(LONG_WITHOUT_POINTS))
    have = {b['id'] for b in d['bank']}
    for bp in sorted(glob.glob(P('content', 'bank', '*.bank.json'))):
        for x in json.load(open(bp)):
            assert x['id'] not in have, 'duplicate bank id ' + x['id']
            have.add(x['id'])
            d['bank'].append({'id': x['id'], 'topics': x['topics'], 'type': x['type'], 'title': x['title'],
                              'prompt': x['prompt'], 'code': x['code'], 'key': x['key'],
                              'added': x.get('added', '2026-10-11'), 'mins': x.get('mins', 6),
                              **optional_followup(x, 'bank/' + x['id']),
                              **({'check': page_check(x['check'])} if 'check' in x else {})})
    with open(P('content', 'bank-guides.json'), encoding='utf-8') as f:
        questions = json.load(f)
    if set(questions) != have:
        raise SystemExit(f'bank-guides.json: check task IDs {sorted(set(questions) ^ have)}')
    for task in d['bank']:
        hint = questions[task['id']]
        if not isinstance(hint, str) or not hint.strip():
            raise SystemExit(f'empty bank hint: {task["id"]}')
        task['hint'] = hint
    return d


INLINE = re.compile(r'__INLINE:([\w./-]+)__')


def assemble_template():
    """engine/template.html is the markup; each __INLINE:<path>__ marker is replaced by engine/<path> verbatim
    (styles.css, app.js, vendor/*.js — three.js r128 and its postprocessing passes). One pass over the markup only,
    so text inside the inlined files is never treated as a marker."""
    t = open(P('engine', 'template.html')).read()
    names = INLINE.findall(t)
    assert names and len(names) == len(set(names)), 'template: each __INLINE:path__ exactly once'
    def file(m):
        path = P('engine', *m.group(1).split('/'))
        assert os.path.isfile(path), 'missing engine/' + m.group(1)
        return open(path).read()
    return INLINE.sub(file, t)


def main():
    # format rules the parser does not enforce (line length, empty lines in code, mission numbers, bank types…):
    # scripts/lint_content.py; violations outside scripts/lint_baseline.json stop the build
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import lint_content
    if lint_content.run(ROOT, quiet=True):
        raise SystemExit('content lint failed (see the lines above; rules: scripts/lint_content.py)')
    # NEXT design: engine/theme-next.gen.css is generated from engine/styles.css and must be current
    import next_tokens
    if open(next_tokens.OUT, encoding='utf-8').read() != next_tokens.generate()[0]:
        raise SystemExit('engine/theme-next.gen.css is out of date: run python3 scripts/next_tokens.py')
    rubric_guard()
    d = build_data()
    t = assemble_template()
    assert t.count('__DATA__') == 1, 'template must contain exactly one __DATA__'
    if '--template-out' in sys.argv:   # the assembled one-file template, e.g. to diff against scripts/split_lab.py output
        open(sys.argv[sys.argv.index('--template-out') + 1], 'w').write(t)
    os.makedirs(P('dist'), exist_ok=True)
    out = t.replace('__DATA__', json.dumps(d, ensure_ascii=False).replace('</', '<\\/'))
    # artifact.html: raw page for the claude.ai lab artifact (the host adds <!doctype>/<html>/<body> itself)
    # index.html: full document for GitHub Pages (without <!doctype> the browser falls back to quirks mode)
    open(P('dist', 'artifact.html'), 'w').write(out)
    # Pages only: status + service worker, neither included in the lab artifact nor started on file://.
    offline_style = open(P('engine','offline.css'), encoding='utf-8').read()
    offline_script = open(P('engine','offline.js'), encoding='utf-8').read()
    page_template = ('<!doctype html>\n<html lang="ru">\n<head>\n' +
                     out.replace('<title>', ICON_TAGS + '<style>' + offline_style + '</style>\n<title>', 1)
                        .replace('<div', '</head>\n<body>\n<div', 1) +
                     '\n<script>\n' + offline_script + '</script>\n</body>\n</html>\n')
    for f in ICON_FILES: shutil.copyfile(P('engine', 'icons', f), P('dist', f))
    with open(P('dist', 'manifest.webmanifest'), 'w', encoding='utf-8') as fh:
        json.dump(MANIFEST, fh, ensure_ascii=False, indent=1)
    worker = open(P('engine','sw.js'), encoding='utf-8').read()
    hashes = {}
    for filename in ['manifest.webmanifest', *ICON_FILES]:
        with open(P('dist', filename), 'rb') as f:
            hashes[filename] = hashlib.sha256(f.read()).hexdigest()
    # Hash the template before substituting the shared version; hash final bytes for integrity checks.
    version = hashlib.sha256((page_template + worker + json.dumps(hashes, sort_keys=True)).encode('utf-8')).hexdigest()[:20]
    assert page_template.count('__SYN_CACHE_VERSION__') == 1
    page = page_template.replace('__SYN_CACHE_VERSION__', version).encode('utf-8')
    with open(P('dist','index.html'), 'wb') as f:
        f.write(page)
    hashes = {'index.html': hashlib.sha256(page).hexdigest(), **hashes}
    with open(P('dist','sw.js'), 'w', encoding='utf-8') as f:
        f.write(worker.replace('__SYN_CACHE_VERSION__', version).replace('__SYN_ASSET_HASHES__', json.dumps(hashes)))
    n_lessons = sum(1 for c in d['content'].values() if 'lesson' in c)
    print(f'built dist/index.html · {len(d["content"])} topics · {n_lessons} lessons · {len(d["bank"])} bank tasks · {len(out)//1024} KB')
    if '--check' in sys.argv:
        ref = json.load(open(sys.argv[sys.argv.index('--check') + 1]))
        same = json.loads(json.dumps(d)) == ref
        if not same:
            for k in ref:
                if d.get(k) != ref[k]: print('  differs:', k)
            raise SystemExit('DATA MISMATCH')
        print('data matches', sys.argv[sys.argv.index('--check') + 1])


if __name__ == '__main__':
    main()
