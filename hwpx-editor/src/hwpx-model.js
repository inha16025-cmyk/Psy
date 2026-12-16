// HWPX section model: turns Contents/sectionN.xml into paragraphs, tables and
// text boxes, and applies text edits by splicing only the changed ranges.
import { scanXml, decodeEntities, escapeText } from './xmlscan.js';

const local = (el) => el.name.slice(el.name.indexOf(':') + 1);
const kids = (el, name) => el.children.filter((c) => c.type === 'el' && (!name || local(c) === name));

// Inline elements inside <hp:t> that map to plain characters and can be rebuilt.
const INLINE_CHARS = { tab: '\t', lineBreak: '\n', nbSpace: ' ', fwSpace: '　' };
const DEFAULT_TAB = '<hp:tab width="4000" leader="0" type="1"/>';

const REASON_SPLIT = '글자 사이에 링크·필드 같은 요소가 있어 고칠 수 없어요';
const REASON_MARK = '형광펜·변경 추적 같은 특수 표시가 있어 고칠 수 없어요';
const REASON_NORUN = '이 문단은 구조상 고칠 수 없어요';

// Checkbox symbols: empty → checked. Toggling stays in the same family.
const CHECK_NEXT = { '□': '■', '■': '□', '☐': '☑', '☑': '☐', '☒': '☐', '○': '●', '◯': '●', '●': '○', '▢': '▣', '▣': '▢' };
const CHECKED = new Set(['■', '☑', '☒', '●', '▣']);
export const isCheckChar = (ch) => ch in CHECK_NEXT;

export function checkSpots(text) {
  const spots = [];
  for (let i = 0; i < text.length; i++) {
    if (!isCheckChar(text[i])) continue;
    let j = i + 1;
    while (j < text.length && !isCheckChar(text[j]) && j - i <= 13) j++;
    spots.push({ index: i, char: text[i], checked: CHECKED.has(text[i]), label: text.slice(i + 1, j).trim().slice(0, 12) });
  }
  return spots;
}

export function toggleAt(text, index) {
  const next = CHECK_NEXT[text[index]];
  return next ? text.slice(0, index) + next + text.slice(index + 1) : text;
}

export function buildSection(xml, sectionIndex) {
  const root = scanXml(xml);
  const sec = kids(root)[0];
  if (!sec) return [];
  const ctx = { si: sectionIndex, index: null };
  return buildParas(kids(sec, 'p'), ctx, false);
}

export function applyEdits(xml, edits) {
  if (!edits || edits.size === 0) return xml;
  const root = scanXml(xml);
  const sec = kids(root)[0];
  const ctx = { si: Number(/^s(\d+)-/.exec([...edits.keys()][0])?.[1] ?? 0), index: new Map() };
  buildParas(kids(sec, 'p'), ctx, false);
  const splices = [];
  for (const [id, text] of edits) {
    const entry = ctx.index.get(id);
    if (!entry) throw new Error(`문단을 찾을 수 없어요: ${id}`);
    const inPlace = checkOnlySplices(entry.info, text);
    if (inPlace) splices.push(...inPlace);
    else if (!entry.info.editable) throw new Error(`고칠 수 없는 문단이에요: ${id}`);
    else splices.push(...paraSplices(xml, entry.el, entry.info, text));
  }
  splices.sort((a, b) => b.start - a.start);
  let out = xml;
  let limit = Infinity;
  for (const s of splices) {
    if (s.end > limit) throw new Error('편집 구간이 겹쳤어요');
    out = out.slice(0, s.start) + s.text + out.slice(s.end);
    limit = s.start;
  }
  return out;
}

function buildParas(pEls, ctx, keepEmpty) {
  const out = [];
  for (const pel of pEls) {
    const info = analyzePara(pel);
    const containers = [];
    for (const r of kids(pel, 'run')) for (const c of kids(r)) if (local(c) !== 't') collectContainers(c, ctx, containers);
    const id = `s${ctx.si}-p${pel.start}`;
    if (ctx.index) ctx.index.set(id, { el: pel, info });
    if (keepEmpty || info.text !== '' || containers.length === 0) {
      out.push({ kind: 'para', id, text: info.text, editable: info.editable, reason: info.reason, mixed: info.mixed, checks: [...info.text].some(isCheckChar) });
    }
    out.push(...containers);
  }
  return out;
}

function collectContainers(el, ctx, out) {
  const name = local(el);
  if (name === 'tbl') {
    out.push(buildTable(el, ctx));
  } else if (name === 'subList') {
    out.push({ kind: 'box', id: `s${ctx.si}-b${el.start}`, paras: buildParas(kids(el, 'p'), ctx, true) });
  } else {
    for (const c of kids(el)) collectContainers(c, ctx, out);
  }
}

function buildTable(el, ctx) {
  const cells = [];
  for (const tr of kids(el, 'tr')) {
    for (const tc of kids(tr, 'tc')) {
      const addr = kids(tc, 'cellAddr')[0]?.attrs ?? {};
      const span = kids(tc, 'cellSpan')[0]?.attrs ?? {};
      const sub = kids(tc, 'subList')[0];
      cells.push({
        row: Number(addr.rowAddr ?? 0), col: Number(addr.colAddr ?? 0),
        rowSpan: Number(span.rowSpan ?? 1), colSpan: Number(span.colSpan ?? 1),
        paras: sub ? buildParas(kids(sub, 'p'), ctx, true) : [],
      });
    }
  }
  return {
    kind: 'table', id: `s${ctx.si}-t${el.start}`,
    rows: Number(el.attrs.rowCnt ?? 0), cols: Number(el.attrs.colCnt ?? 0), cells,
  };
}

// Reads a paragraph's own text (not nested tables/boxes) and decides if it can be edited.
function analyzePara(pel) {
  const runs = kids(pel, 'run');
  const items = []; // { kind: 'text'|'other', el, run, text, ok }
  for (const r of runs) {
    for (const c of kids(r)) {
      if (local(c) === 't') items.push({ kind: 'text', el: c, run: r, ...readT(c) });
      else items.push({ kind: 'other', el: c, run: r });
    }
  }
  const text = items.filter((i) => i.kind === 'text').map((i) => i.text).join('');
  const spans = items.filter((i) => i.kind === 'text').flatMap((i) => i.spans);
  const filled = items.map((it, k) => (it.kind === 'text' && it.text !== '' ? k : -1)).filter((k) => k >= 0);
  let editable = true;
  let reason;
  if (runs.length === 0) {
    editable = false;
    reason = REASON_NORUN;
  } else if (items.some((i) => i.kind === 'text' && !i.ok)) {
    editable = false;
    reason = REASON_MARK;
  } else if (filled.length > 1 && items.slice(filled[0], filled[filled.length - 1]).some((i) => i.kind === 'other')) {
    editable = false;
    reason = REASON_SPLIT;
  }
  const charPrs = new Set(filled.map((k) => items[k].run.attrs.charPrIDRef));
  return { text, spans, editable, reason, mixed: charPrs.size > 1, items, filled, runs };
}

function readT(tel) {
  let text = '';
  let ok = true;
  const spans = []; // per UTF-16 unit: [start, end] in the source, or null
  for (const c of tel.children) {
    if (c.type === 'text') {
      const re = /&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);|[\s\S]/gu;
      let m;
      while ((m = re.exec(c.raw))) {
        const ch = m[0].length > 1 && m[0][0] === '&' ? decodeEntities(m[0]) : m[0];
        text += ch;
        for (let k = 0; k < ch.length; k++) spans.push([c.start + m.index, c.start + m.index + m[0].length]);
      }
    } else if (c.type === 'cdata') {
      const body = c.raw.slice(9, -3);
      text += body;
      for (let k = 0; k < body.length; k++) spans.push(null);
    } else if (c.type === 'el') {
      const ch = INLINE_CHARS[local(c)];
      if (ch === undefined) ok = false;
      else {
        text += ch;
        spans.push(null);
      }
    }
  }
  return { text, ok, spans };
}

// An edit that only swaps checkbox symbols is applied character by character,
// leaving runs and the line cache alone. Returns null when not applicable.
function checkOnlySplices(info, newText) {
  const old = info.text;
  if (newText.length !== old.length || newText === old) return null;
  const splices = [];
  for (let i = 0; i < old.length; i++) {
    if (old[i] === newText[i]) continue;
    const span = info.spans[i];
    if (!span || !isCheckChar(old[i]) || !isCheckChar(newText[i])) return null;
    splices.push({ start: span[0], end: span[1], text: newText[i] });
  }
  return splices;
}

function paraSplices(xml, pel, info, newText) {
  const tabMarkup = [];
  for (const it of info.items) {
    if (it.kind !== 'text') continue;
    for (const c of it.el.children) if (c.type === 'el' && local(c) === 'tab') tabMarkup.push(xml.slice(c.start, c.end));
  }
  const inner = encodeText(newText, tabMarkup);
  const splices = [];
  const textItems = info.items.filter((i) => i.kind === 'text');
  const target = info.filled.length ? info.items[info.filled[0]] : textItems[0];
  if (target) {
    const el = target.el;
    if (el.selfClosing) splices.push({ start: el.start, end: el.end, text: `<hp:t>${inner}</hp:t>` });
    else splices.push({ start: el.openEnd, end: el.closeStart, text: inner });
    for (const k of info.filled) {
      const other = info.items[k];
      if (other !== target) splices.push({ start: other.el.start, end: other.el.end, text: '<hp:t/>' });
    }
  } else {
    const r = info.runs[info.runs.length - 1];
    if (r.selfClosing) {
      const open = xml.slice(r.start, r.end).replace(/\s*\/>$/, '>');
      splices.push({ start: r.start, end: r.end, text: `${open}<hp:t>${inner}</hp:t></hp:run>` });
    } else {
      splices.push({ start: r.closeStart, end: r.closeStart, text: `<hp:t>${inner}</hp:t>` });
    }
  }
  for (const ls of kids(pel, 'linesegarray')) splices.push({ start: ls.start, end: ls.end, text: '' });
  return splices;
}

function encodeText(s, tabMarkup) {
  let out = '';
  let tabIndex = 0;
  let buf = '';
  const flush = () => { out += escapeText(buf); buf = ''; };
  for (const ch of s) {
    if (ch === '\t') {
      flush();
      out += tabMarkup[tabIndex] ?? tabMarkup[tabMarkup.length - 1] ?? DEFAULT_TAB;
      tabIndex++;
    } else if (ch === '\n') { flush(); out += '<hp:lineBreak/>'; }
    else if (ch === ' ') { flush(); out += '<hp:nbSpace/>'; }
    else if (ch === '　') { flush(); out += '<hp:fwSpace/>'; }
    else if (ch >= ' ') buf += ch;
  }
  flush();
  return out;
}
