import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHeader, renderPreview } from '../src/hwpx-preview.js';
import { sectionXml, p, run, t, tbl, cell } from './fixtures.mjs';

const HEADER = `<?xml version="1.0"?><hh:head xmlns:hh="h" xmlns:hc="c" xmlns:hp="p"><hh:refList>
<hh:fontfaces><hh:fontface lang="HANGUL" fontCnt="2"><hh:font id="0" face="함초롬돋움" type="TTF"><hh:typeInfo familyType="FCAT_GOTHIC"/></hh:font><hh:font id="1" face="함초롬바탕" type="TTF"><hh:typeInfo familyType="FCAT_MYUNGJO"/></hh:font></hh:fontface></hh:fontfaces>
<hh:borderFills>
<hh:borderFill id="1"><hh:leftBorder type="NONE" width="0.1 mm" color="#000000"/><hh:rightBorder type="NONE" width="0.1 mm" color="#000000"/><hh:topBorder type="NONE" width="0.1 mm" color="#000000"/><hh:bottomBorder type="NONE" width="0.1 mm" color="#000000"/></hh:borderFill>
<hh:borderFill id="2"><hh:leftBorder type="SOLID" width="0.4 mm" color="#112233"/><hh:rightBorder type="DASH" width="0.12 mm" color="#000000"/><hh:topBorder type="DOUBLE_SLIM" width="0.5 mm" color="#000000"/><hh:bottomBorder type="SOLID" width="0.12 mm" color="#000000"/><hc:fillBrush><hc:winBrush faceColor="#E8B8B8" hatchColor="#999999" alpha="0"/></hc:fillBrush></hh:borderFill>
</hh:borderFills>
<hh:charProperties>
<hh:charPr id="0" height="1000" textColor="#000000" shadeColor="none"><hh:fontRef hangul="0"/><hh:underline type="NONE"/><hh:strikeout shape="NONE"/></hh:charPr>
<hh:charPr id="1" height="1400" textColor="#C00000" shadeColor="none"><hh:fontRef hangul="1"/><hh:bold/><hh:italic/><hh:underline type="BOTTOM"/><hh:strikeout shape="NONE"/></hh:charPr>
</hh:charProperties>
<hh:paraProperties>
<hh:paraPr id="0"><hh:align horizontal="JUSTIFY"/><hp:switch><hp:case><hh:margin><hc:intent value="0"/><hc:left value="0"/><hc:right value="0"/><hc:prev value="0"/><hc:next value="0"/></hh:margin><hh:lineSpacing type="PERCENT" value="130"/></hp:case><hp:default><hh:margin><hc:intent value="-2834"/><hc:left value="5669"/><hc:right value="0"/><hc:prev value="0"/><hc:next value="0"/></hh:margin><hh:lineSpacing type="PERCENT" value="160"/></hp:default></hp:switch></hh:paraPr>
<hh:paraPr id="1"><hh:align horizontal="CENTER"/></hh:paraPr>
</hh:paraProperties>
</hh:refList></hh:head>`;

const styles = parseHeader(HEADER);
const centered = (...runs) => p(...runs).replace('paraPrIDRef="0"', 'paraPrIDRef="1"');

test('character formatting becomes inline styles', () => {
  const { html } = renderPreview(sectionXml(p(run(t('제목'), '1'), run(t('본문'), '0'))), styles, new Map());
  assert.match(html, /<span style="[^"]*font-size:14pt[^"]*font-weight:700[^"]*font-style:italic[^"]*text-decoration:underline[^"]*color:#C00000[^"]*">제목<\/span>/);
  assert.match(html, /font-family:'함초롬바탕',[^;"]*serif/);
  assert.match(html, /font-size:10pt[^"]*">본문</);
});

test('paragraph alignment, spacing and indent', () => {
  const { html } = renderPreview(sectionXml(centered(run(t('가운데'))), p(run(t('양쪽')))), styles, new Map());
  assert.match(html, /<p style="[^"]*text-align:center[^"]*">/);
  assert.match(html, /<p style="[^"]*text-align:justify;line-height:1\.6;margin-left:20(\.\d+)?mm;text-indent:-10(\.\d+)?mm/);
});

test('unknown style ids fall back to defaults without errors', () => {
  const xml = sectionXml(p(run(t('x'), '99'))).replace('paraPrIDRef="0"', 'paraPrIDRef="42"');
  const { html } = renderPreview(xml, styles, new Map());
  assert.match(html, />x</);
});

test('table column widths follow cell sizes, with borders and fill', () => {
  const c = (r, col, w, bf = 1, cs = 1) => cell(r, col, [p(run(t(`${r}${col}`)))], 1, cs)
    .replace('borderFillIDRef="1"', `borderFillIDRef="${bf}"`).replace('<hp:cellSz width="1000"', `<hp:cellSz width="${w}"`);
  const xml = sectionXml(p(run(tbl(2, 2, [[c(0, 0, 3000, 2, 2)], [c(1, 0, 1000), c(1, 1, 2000)]]))));
  const { html } = renderPreview(xml, styles, new Map());
  const widths = [...html.matchAll(/<col style="width:([\d.]+)mm">/g)].map((m) => Number(m[1]));
  assert.equal(widths.length, 2);
  assert.ok(Math.abs(widths[1] / widths[0] - 2) < 0.01, String(widths));
  assert.match(html, /<td colspan="2" rowspan="1" style="[^"]*border-left:0\.4mm solid #112233[^"]*border-right:0\.12mm dashed #000000[^"]*border-top:0\.5mm double #000000[^"]*background:#E8B8B8/);
  assert.match(html, /border-left:none/);
});

test('checkbox symbols get text presentation; document text is escaped', () => {
  const { html } = renderPreview(sectionXml(p(run(t('□ 예 &lt;script&gt;')))), styles, new Map());
  assert.ok(html.includes('<span class="ck">□\uFE0E</span>'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(!html.includes('<script>'));
});

test('pictures use the provided image URLs at their size', () => {
  const pic = '<hp:pic id="1"><hp:sz width="28346" height="14173"/><hc:img binaryItemIDRef="image1"/></hp:pic>';
  const { html } = renderPreview(sectionXml(p(run(pic))), styles, new Map([['image1', 'blob:abc']]));
  assert.match(html, /<img src="blob:abc" style="width:100(\.\d+)?mm;height:50(\.\d+)?mm" alt="">/);
});

test('page size comes from the section settings', () => {
  const sec = '<hp:secPr><hp:pagePr landscape="WIDELY" width="59528" height="84188"><hp:margin left="8504" right="8504" top="5668" bottom="4252" header="0" footer="0" gutter="0"/></hp:pagePr></hp:secPr>';
  const { page } = renderPreview(sectionXml(p(run(sec), run(t('a')))), styles, new Map());
  assert.equal(Math.round(page.widthMm), 210);
  assert.equal(Math.round(page.marginLeftMm), 30);
});

test('near-white text is drawn dark grey so it stays readable on white paper', () => {
  const st = parseHeader(HEADER.replace('textColor="#C00000"', 'textColor="#FFFFFF"'));
  const { html } = renderPreview(sectionXml(p(run(t('라벨'), '1'))), st, new Map());
  assert.match(html, /color:#555555/);
  assert.ok(!html.includes('#FFFFFF'));
});
