// Formatted preview of an HWPX section: reads styles from Contents/header.xml
// and turns paragraphs, tables and pictures into HTML with real sizes (mm/pt).
// Not a page-layout engine: no page breaks, fonts fall back to the system's.
import { scanXml, decodeEntities } from './xmlscan.js';

const lname = (el) => el.name.slice(el.name.indexOf(':') + 1);
const elKids = (el, name) => el.children.filter((c) => c.type === 'el' && (!name || lname(c) === name));
const firstDeep = (el, name) => {
  for (const c of elKids(el)) {
    if (lname(c) === name) return c;
    const hit = firstDeep(c, name);
    if (hit) return hit;
  }
  return null;
};
const MM = 7200 / 25.4; // HWPUNIT per millimetre
const num = (n) => String(Math.round(n * 100) / 100);
const mm = (hwp) => `${num(Number(hwp) / MM)}mm`;
const safeColor = (c) => (/^#[0-9A-Fa-f]{6}$/.test(c ?? '') ? c : null);
const escHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PREVIEW_CHECKS = /[□■☐☑☒○●◯▢▣]/g;
const BORDER_STYLE = { NONE: 'none', SOLID: 'solid', DOT: 'dotted', CIRCLE: 'dotted', DOUBLE_SLIM: 'double', SLIM_THICK: 'double', THICK_SLIM: 'double', SLIM_THICK_SLIM: 'double', TRIPLE: 'double' };

function textHtml(s) {
  return escHtml(s).replace(PREVIEW_CHECKS, (c) => `<span class="ck">${c}\uFE0E</span>`);
}

export function parseHeader(xml) {
  const styles = { char: new Map(), para: new Map(), border: new Map(), fonts: new Map() };
  if (!xml) return styles;
  const walk = (el) => {
    for (const c of elKids(el)) {
      const n = lname(c);
      if (n === 'fontface' && c.attrs.lang === 'HANGUL') {
        for (const f of elKids(c, 'font')) {
          const fam = elKids(f, 'typeInfo')[0]?.attrs.familyType ?? '';
          styles.fonts.set(f.attrs.id, { face: f.attrs.face ?? '', serif: fam === 'FCAT_MYUNGJO' });
        }
      } else if (n === 'charPr') {
        const sub = (k) => elKids(c, k)[0];
        styles.char.set(c.attrs.id, {
          pt: Number(c.attrs.height ?? 1000) / 100,
          color: safeColor(c.attrs.textColor),
          shade: safeColor(c.attrs.shadeColor),
          bold: !!sub('bold'), italic: !!sub('italic'),
          underline: (sub('underline')?.attrs.type ?? 'NONE') !== 'NONE',
          strike: (sub('strikeout')?.attrs.shape ?? 'NONE') !== 'NONE',
          font: sub('fontRef')?.attrs.hangul,
        });
      } else if (n === 'paraPr') {
        // Prefer <hp:default> inside <hp:switch>: its values are plain HWPUNIT.
        const sw = elKids(c, 'switch')[0];
        const src = (sw && elKids(sw, 'default')[0]) || c;
        const margin = elKids(src, 'margin')[0];
        const mv = (k) => Number(margin && elKids(margin, k)[0]?.attrs.value) || 0;
        const ls = elKids(src, 'lineSpacing')[0]?.attrs;
        styles.para.set(c.attrs.id, {
          align: (elKids(c, 'align')[0]?.attrs.horizontal ?? 'LEFT').toLowerCase(),
          lineHeight: ls && ls.type === 'PERCENT' ? Number(ls.value) / 100 : null,
          left: mv('left'), indent: mv('intent'), right: mv('right'), prev: mv('prev'), next: mv('next'),
        });
      } else if (n === 'borderFill') {
        const side = (k) => {
          const b = elKids(c, k)[0]?.attrs ?? {};
          const style = BORDER_STYLE[b.type] ?? (b.type ? 'dashed' : 'none');
          if (style === 'none') return 'none';
          const w = parseFloat(b.width) || 0.12;
          return `${num(w)}mm ${style} ${safeColor(b.color) ?? '#000000'}`;
        };
        const brush = firstDeep(c, 'winBrush');
        styles.border.set(c.attrs.id, {
          left: side('leftBorder'), right: side('rightBorder'), top: side('topBorder'), bottom: side('bottomBorder'),
          fill: safeColor(brush?.attrs.faceColor),
        });
      } else {
        walk(c);
      }
    }
  };
  walk(scanXml(xml));
  return styles;
}

export function renderPreview(sectionXml, styles, images) {
  const root = scanXml(sectionXml);
  const sec = elKids(root)[0];
  const page = { widthMm: 210, heightMm: 297, marginLeftMm: 30, marginRightMm: 30, marginTopMm: 20, marginBottomMm: 15 };
  const pagePr = sec && firstDeep(sec, 'pagePr');
  if (pagePr) {
    page.widthMm = Number(pagePr.attrs.width) / MM || page.widthMm;
    page.heightMm = Number(pagePr.attrs.height) / MM || page.heightMm;
    const m = elKids(pagePr, 'margin')[0]?.attrs;
    if (m) {
      page.marginLeftMm = Number(m.left) / MM;
      page.marginRightMm = Number(m.right) / MM;
      page.marginTopMm = Number(m.top) / MM;
      page.marginBottomMm = Number(m.bottom) / MM;
    }
  }
  const ctx = { styles, images };
  return { html: sec ? previewParas(elKids(sec, 'p'), ctx) : '', page };
}

function previewParas(pEls, ctx) {
  return pEls.map((pel) => previewPara(pel, ctx)).join('');
}

function paraStyle(ps) {
  if (!ps) return '';
  const out = [`text-align:${ps.align === 'distribute' ? 'justify' : ps.align}`];
  if (ps.lineHeight) out.push(`line-height:${num(ps.lineHeight)}`);
  if (ps.left) out.push(`margin-left:${mm(ps.left)}`);
  if (ps.indent) out.push(`text-indent:${mm(ps.indent)}`);
  if (ps.right) out.push(`margin-right:${mm(ps.right)}`);
  if (ps.prev) out.push(`margin-top:${mm(ps.prev)}`);
  if (ps.next) out.push(`margin-bottom:${mm(ps.next)}`);
  return out.join(';');
}

function charStyle(cs, fonts) {
  if (!cs) return '';
  const out = [`font-size:${num(cs.pt)}pt`];
  if (cs.bold) out.push('font-weight:700');
  if (cs.italic) out.push('font-style:italic');
  const deco = [cs.underline && 'underline', cs.strike && 'line-through'].filter(Boolean).join(' ');
  if (deco) out.push(`text-decoration:${deco}`);
  if (cs.color && cs.color !== '#000000') {
    // White text usually sits on a shape drawn behind the table, which the
    // preview omits; draw it dark grey so it stays readable on white paper.
    const v = parseInt(cs.color.slice(1), 16);
    const lum = (0.299 * (v >> 16) + 0.587 * ((v >> 8) & 255) + 0.114 * (v & 255)) / 255;
    out.push(`color:${lum > 0.85 && !cs.shade ? '#555555' : cs.color}`);
  }
  if (cs.shade && cs.shade !== '#FFFFFF') out.push(`background:${cs.shade}`);
  const f = fonts.get(cs.font);
  if (f) {
    const face = f.face.replace(/["'\\;<>]/g, '');
    out.push(`font-family:'${face}',${f.serif ? "'Noto Serif KR',serif" : "'Noto Sans KR',sans-serif"}`);
  }
  return out.join(';');
}

function previewPara(pel, ctx) {
  const { styles } = ctx;
  let inner = '';
  let hasText = false;
  const after = [];
  for (const r of elKids(pel, 'run')) {
    let runHtml = '';
    for (const c of elKids(r)) {
      if (lname(c) === 't') {
        for (const k of c.children) {
          if (k.type === 'text') {
            const s = decodeEntities(k.raw);
            if (s) hasText = true;
            runHtml += textHtml(s);
          } else if (k.type === 'cdata') {
            runHtml += textHtml(k.raw.slice(9, -3));
          } else if (k.type === 'el') {
            const n = lname(k);
            if (n === 'tab') runHtml += '<span class="tb">\t</span>';
            else if (n === 'lineBreak') runHtml += '<br>';
            else if (n === 'nbSpace') runHtml += '&nbsp;';
            else if (n === 'fwSpace') runHtml += '\u3000';
          }
        }
      } else {
        inlineObjects(c, ctx, (h) => { runHtml += h; hasText = true; }, after);
      }
    }
    if (runHtml) {
      const st = charStyle(styles.char.get(r.attrs.charPrIDRef), styles.fonts);
      inner += st ? `<span style="${st}">${runHtml}</span>` : runHtml;
    }
  }
  const showPara = hasText || after.length === 0;
  const ps = paraStyle(styles.para.get(pel.attrs.paraPrIDRef));
  const pHtml = showPara ? `<p${ps ? ` style="${ps}"` : ''}>${inner || '<br>'}</p>` : '';
  return pHtml + after.join('');
}

// Pictures go inline in the paragraph; tables and text boxes follow it.
function inlineObjects(el, ctx, addInline, after) {
  const n = lname(el);
  if (n === 'tbl') {
    after.push(previewTable(el, ctx));
  } else if (n === 'pic') {
    const img = firstDeep(el, 'img');
    const url = img && ctx.images.get(img.attrs.binaryItemIDRef);
    const cur = elKids(el, 'curSz')[0]?.attrs;
    const sz = (cur && Number(cur.width) ? cur : elKids(el, 'sz')[0]?.attrs) ?? {};
    if (url) addInline(`<img src="${escHtml(url)}" style="width:${mm(sz.width ?? 0)};height:${mm(sz.height ?? 0)}" alt="">`);
  } else if (n === 'subList') {
    after.push(`<div class="pbox">${previewParas(elKids(el, 'p'), ctx)}</div>`);
  } else {
    for (const c of elKids(el)) inlineObjects(c, ctx, addInline, after);
  }
}

function previewTable(el, ctx) {
  const rows = elKids(el, 'tr');
  const cells = rows.map((tr) => elKids(tr, 'tc').map((tc) => {
    const a = elKids(tc, 'cellAddr')[0]?.attrs ?? {};
    const s = elKids(tc, 'cellSpan')[0]?.attrs ?? {};
    const z = elKids(tc, 'cellSz')[0]?.attrs ?? {};
    return {
      tc, col: Number(a.colAddr ?? 0), colSpan: Number(s.colSpan ?? 1), rowSpan: Number(s.rowSpan ?? 1),
      width: Number(z.width) || 0, height: Number(z.height) || 0,
    };
  }));
  const flat = cells.flat();
  const nCols = Math.max(Number(el.attrs.colCnt) || 0, ...flat.map((c) => c.col + c.colSpan), 1);
  const widths = new Array(nCols).fill(null);
  for (const c of flat) if (c.colSpan === 1 && c.width && widths[c.col] === null) widths[c.col] = c.width;
  for (const c of flat) {
    if (c.colSpan === 1) continue;
    const span = widths.slice(c.col, c.col + c.colSpan);
    const unknown = span.filter((w) => w === null).length;
    if (!unknown || !c.width) continue;
    const share = Math.max(0, c.width - span.reduce((a, w) => a + (w ?? 0), 0)) / unknown;
    for (let i = c.col; i < c.col + c.colSpan; i++) if (widths[i] === null) widths[i] = share;
  }
  const tableW = Number(elKids(el, 'sz')[0]?.attrs.width) || 0;
  const known = widths.reduce((a, w) => a + (w ?? 0), 0);
  const rest = widths.filter((w) => w === null).length;
  const fill = rest ? Math.max(tableW - known, rest * 2000) / rest : 0;
  const cols = widths.map((w) => w ?? fill);
  const total = cols.reduce((a, w) => a + w, 0);
  const colgroup = cols.map((w) => `<col style="width:${mm(w)}">`).join('');
  const body = cells.map((row) => `<tr>${row.map((c) => {
    const bf = ctx.styles.border.get(c.tc.attrs.borderFillIDRef);
    const sub = elKids(c.tc, 'subList')[0];
    const va = { CENTER: 'middle', BOTTOM: 'bottom' }[sub?.attrs.vertAlign] ?? 'top';
    const m = elKids(c.tc, 'cellMargin')[0]?.attrs ?? {};
    const st = [];
    if (bf) {
      st.push(`border-left:${bf.left}`, `border-right:${bf.right}`, `border-top:${bf.top}`, `border-bottom:${bf.bottom}`);
      if (bf.fill) st.push(`background:${bf.fill}`);
    }
    st.push(`vertical-align:${va}`, `padding:${mm(m.top ?? 141)} ${mm(m.right ?? 510)} ${mm(m.bottom ?? 141)} ${mm(m.left ?? 510)}`);
    if (c.height) st.push(`height:${mm(c.height)}`);
    return `<td colspan="${c.colSpan}" rowspan="${c.rowSpan}" style="${st.join(';')}">${sub ? previewParas(elKids(sub, 'p'), ctx) : ''}</td>`;
  }).join('')}</tr>`).join('');
  return `<table class="ptbl" style="width:${mm(total)}"><colgroup>${colgroup}</colgroup>${body}</table>`;
}

