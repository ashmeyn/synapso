"""Build the separate, authored topic-2 supplement; never import raw HTML or task keys."""
import html
import re
from pathlib import Path
from urllib.parse import urlsplit


TOKEN = re.compile(r'\x60[^\x60\n]+\x60|\*\*[^*\n]+\*\*|\[((?:[^\]\x60\n]|\x60[^\x60\n]+\x60)+)\]\((https://(?:[^()\s]|\([^()\s]*\))+)\)')
LIST = re.compile(r'(?:([-])|(\d+)\.) (.+)')
HEAD = re.compile(r'(#{1,4}) (.+)')
REVIEW = re.compile(r'<!--self-check:([a-z]+)-->')
KEYS = ['array', 'dictionary', 'set', 'concepts', 'transfer']
HOSTS = frozenset({
    'docs.swift.org', 'github.com', 'developer.apple.com', 'stackoverflow.com',
    'forums.swift.org', 'www.hackingwithswift.com',
})
FENCE = chr(96) * 3


def inline(txt):
    result, end = [], 0
    for m in TOKEN.finditer(txt):
        result.append(html.escape(txt[end:m.start()]))
        token = m[0]
        if token.startswith(chr(96)):
            result.append(f'<code>{html.escape(token[1:-1])}</code>')
        elif token.startswith('**'):
            result.append(f'<strong>{inline(token[2:-2])}</strong>')
        else:
            title, url = m.groups()
            parts = urlsplit(url)
            if parts.netloc not in HOSTS or re.search(r'[<>"\\]', url):
                raise ValueError(f'collections reading: invalid source {url!r}')
            result.append(f'<a href="{html.escape(url)}" target="_blank" rel="noopener noreferrer" hreflang="en">{inline(title)}</a>')
        end = m.end()
    result.append(html.escape(txt[end:]))
    return ''.join(result)


def parse(text):
    lines = text.splitlines()
    def blocks(i=0, stop=False):
        result, path = [], []
        def add(item):
            (path[-1][1] if path else result).append(item)
        while i < len(lines):
            ln = lines[i]
            i += 1
            if not ln:
                continue
            if ln == '</details>':
                if not stop:
                    raise ValueError('collections reading: orphan details end')
                return result, i
            if ln == '<details>':
                m = re.fullmatch(r'<summary>(.+)</summary>', lines[i])
                if not m:
                    raise ValueError('collections reading: expected summary')
                sub, i = blocks(i+1, True)
                add({'t': 'section', 'rank': 4, 'title': inline(m[1]), 'body': sub})
                continue
            if m := HEAD.fullmatch(ln):
                rank, title = len(m[1]), inline(m[2])
                if rank == 1:
                    if i != 1 or stop:
                        raise ValueError('collections reading: duplicate title')
                    continue
                if rank == 4:
                    add({'t': 'heading', 'title': title})
                    continue
                while path and path[-1][0] >= rank:
                    path.pop()
                sub = []
                add({'t': 'section', 'rank': rank, 'title': title, 'body': sub})
                path.append((rank, sub))
                continue
            if m := REVIEW.fullmatch(ln):
                add({'t': 'review', 'key': m[1]})
                continue
            if re.fullmatch(r'<!--qa:[A-Z0-9]+-->', ln):
                continue
            if ln.startswith(FENCE):
                lang = ln[len(FENCE):]
                if lang not in ('swift', 'text'):
                    raise ValueError(f'collections reading: unexpected fence {ln!r}')
                code = []
                while i < len(lines) and lines[i] != FENCE:
                    code.append(lines[i])
                    i += 1
                if i == len(lines):
                    raise ValueError('collections reading: unclosed code')
                i += 1
                add({'t': lang, 'text': '\n'.join(code)})
                continue
            if m := LIST.fullmatch(ln):
                ordered = bool(m[2])
                start = int(m[2]) if ordered else 0
                items = [inline(m[3])]
                while i < len(lines) and (n := LIST.fullmatch(lines[i])) and bool(n[2]) == ordered:
                    if ordered and int(n[2]) != start + len(items):
                        raise ValueError('collections reading: nonsequential list')
                    items.append(inline(n[3]))
                    i += 1
                add({'t': 'list', 'start': start, 'items': items})
                continue
            if ln.startswith('|') and ln.endswith('|'):
                def cells(line):
                    return [c.strip() for c in line[1:-1].split('|')]
                heads = cells(ln)
                separator = cells(lines[i])
                if len(separator) != len(heads) or not all(re.fullmatch(r':?-{3,}:?', c) for c in separator):
                    raise ValueError('collections reading: missing table separator')
                i += 1
                rows = []
                while i < len(lines) and lines[i].startswith('|') and lines[i].endswith('|'):
                    row = cells(lines[i])
                    if len(row) != len(heads):
                        raise ValueError('collections reading: ragged table')
                    rows.append(list(map(inline, row)))
                    i += 1
                add({'t': 'table', 'head': list(map(inline, heads)), 'rows': rows})
                continue
            if ln.startswith('<'):
                raise ValueError(f'collections reading: unexpected markup {ln!r}')
            add({'t': 'p', 'html': inline(ln)})
        if stop:
            raise ValueError('collections reading: missing details end')
        return result, i
    return blocks()[0]


def load(root):
    root = Path(root) / 'content' / 'deep-reading'
    section = parse((root / 'coll.md').read_text(encoding='utf-8'))
    answers = parse((root / 'coll-self-check.md').read_text(encoding='utf-8'))
    top = [n for n in section if n['t'] == 'section']
    if (len(top) != 5 or any(n['rank'] != 2 for n in top)
            or not all(n['title'].startswith(f'Уровень {i} · ') for i, n in enumerate(top[:3], 1))):
        raise ValueError('collections reading: expected three levels, practice, sources')
    def review_keys(nodes):
        for n in nodes:
            if n['t'] == 'review':
                yield n['key']
            yield from review_keys(n.get('body', []))
    if (list(review_keys(section)) != KEYS or list(review_keys(answers))
            or [n.get('title') for n in answers] != KEYS
            or any(n['t'] != 'section' or n['rank'] != 2 or not n['body'] for n in answers)):
        raise ValueError('collections reading: missing, duplicate or unpaired self-checks')
    return {'chapter': section, 'reviews': {n['title']: n['body'] for n in answers}}
