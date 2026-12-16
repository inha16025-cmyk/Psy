// Minimal XML scanner that keeps source offsets, so edits can splice the
// original text instead of re-serializing it (untouched bytes stay identical).

export function scanXml(src) {
  const root = { type: 'root', children: [], parent: null };
  let cur = root;
  let i = 0;
  const n = src.length;
  while (i < n) {
    const lt = src.indexOf('<', i);
    if (lt === -1) {
      pushText(cur, src, i, n);
      break;
    }
    if (lt > i) pushText(cur, src, i, lt);
    if (src.startsWith('<!--', lt)) {
      i = mustFind(src, '-->', lt) + 3;
    } else if (src.startsWith('<![CDATA[', lt)) {
      const end = mustFind(src, ']]>', lt) + 3;
      cur.children.push({ type: 'cdata', raw: src.slice(lt, end), start: lt, end, parent: cur });
      i = end;
    } else if (src[lt + 1] === '?' || src[lt + 1] === '!') {
      i = mustFind(src, '>', lt) + 1;
    } else if (src[lt + 1] === '/') {
      const gt = mustFind(src, '>', lt);
      const name = src.slice(lt + 2, gt).trim();
      if (cur.type !== 'el' || cur.name !== name) {
        throw new Error(`XML 구조 오류: </${name}> 위치 ${lt}`);
      }
      cur.closeStart = lt;
      cur.end = gt + 1;
      cur = cur.parent;
      i = gt + 1;
    } else {
      const gt = findTagEnd(src, lt);
      const selfClosing = src[gt - 1] === '/';
      const inner = src.slice(lt + 1, selfClosing ? gt - 1 : gt);
      const m = /^[^\s/>]+/.exec(inner);
      if (!m) throw new Error(`XML 구조 오류: 위치 ${lt}`);
      const el = {
        type: 'el', name: m[0], attrs: parseAttrs(inner.slice(m[0].length)),
        start: lt, openEnd: gt + 1, selfClosing, children: [], parent: cur,
      };
      cur.children.push(el);
      if (selfClosing) {
        el.closeStart = el.end = gt + 1;
      } else {
        cur = el;
      }
      i = gt + 1;
    }
  }
  if (cur !== root) throw new Error(`XML 구조 오류: <${cur.name}>가 닫히지 않았어요`);
  return root;
}

function pushText(parent, src, start, end) {
  parent.children.push({ type: 'text', raw: src.slice(start, end), start, end, parent });
}

function mustFind(src, token, from) {
  const at = src.indexOf(token, from);
  if (at === -1) throw new Error(`XML 구조 오류: 위치 ${from}`);
  return at;
}

function findTagEnd(src, lt) {
  let q = null;
  for (let j = lt + 1; j < src.length; j++) {
    const c = src[j];
    if (q) {
      if (c === q) q = null;
    } else if (c === '"' || c === "'") {
      q = c;
    } else if (c === '>') {
      return j;
    }
  }
  throw new Error(`XML 구조 오류: 위치 ${lt}`);
}

function parseAttrs(s) {
  const attrs = {};
  const re = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(s))) attrs[m[1]] = decodeEntities(m[3] ?? m[4]);
  return attrs;
}

export function decodeEntities(raw) {
  return raw.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (_, e) => {
    if (e[0] === '#') {
      return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    }
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e];
  });
}

export function escapeText(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
