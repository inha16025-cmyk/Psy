import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSection, applyEdits } from '../src/hwpx-model.js';
import { sectionXml, p, run, t, tbl, cell } from './fixtures.mjs';

// All paragraph blocks, in document order, including those inside tables and boxes.
function paras(blocks) {
  const out = [];
  for (const b of blocks) {
    if (b.kind === 'para') out.push(b);
    else if (b.kind === 'table') b.cells.forEach((c) => out.push(...paras(c.paras)));
    else if (b.kind === 'box') out.push(...paras(b.paras));
  }
  return out;
}
const edit = (xml, pairs) => applyEdits(xml, new Map(pairs));
const texts = (xml) => paras(buildSection(xml, 0)).map((b) => b.text);

test('simple paragraphs: read, edit, untouched paragraph bytes kept', () => {
  const second = p(run(t('둘')));
  const xml = sectionXml(p(run(t('안녕'))), second);
  const [a, b] = paras(buildSection(xml, 0));
  assert.equal(a.text, '안녕');
  assert.equal(a.editable, true);
  assert.match(a.id, /^s0-p\d+$/);
  const out = edit(xml, [[a.id, '반가워']]);
  assert.deepEqual(texts(out), ['반가워', '둘']);
  assert.ok(out.includes(second), 'second paragraph unchanged byte for byte');
  assert.equal(out.split('<hp:linesegarray>').length - 1, 1, 'edited paragraph lost its line cache');
  assert.equal(b.text, '둘');
});

test('unchanged document when no edits', () => {
  const xml = sectionXml(p(run(t('a'))));
  assert.equal(edit(xml, []), xml);
});

test('table with merged cell exposes grid positions and spans', () => {
  const xml = sectionXml(p(run(tbl(2, 2, [
    [cell(0, 0, [p(run(t('A')))], 1, 2)],
    [cell(1, 0, [p(run(t('B')))]), cell(1, 1, [p(run(null))])],
  ]))));
  const blocks = buildSection(xml, 0);
  assert.equal(blocks.length, 1, 'paragraph holding only a table is not shown');
  const [table] = blocks;
  assert.equal(table.kind, 'table');
  assert.equal(table.rows, 2);
  assert.equal(table.cols, 2);
  assert.deepEqual(table.cells.map((c) => [c.row, c.col, c.rowSpan, c.colSpan]), [[0, 0, 1, 2], [1, 0, 1, 1], [1, 1, 1, 1]]);
  assert.deepEqual(paras(blocks).map((b) => b.text), ['A', 'B', '']);
});

test('typing into an empty table cell creates a text element', () => {
  const xml = sectionXml(p(run(tbl(1, 1, [[cell(0, 0, [p(run(null))])]]))));
  const [empty] = paras(buildSection(xml, 0));
  assert.equal(empty.editable, true);
  const out = edit(xml, [[empty.id, '새글']]);
  assert.ok(out.includes('<hp:run charPrIDRef="0"><hp:t>새글</hp:t></hp:run>'));
  assert.deepEqual(texts(out), ['새글']);
});

test('markup characters and entities round-trip exactly', () => {
  const xml = sectionXml(p(run(t('x&amp;y &#xAC00;'))));
  const [a] = paras(buildSection(xml, 0));
  assert.equal(a.text, 'x&y 가');
  const out = edit(xml, [[a.id, 'a<b&c>"']]);
  assert.ok(out.includes('<hp:t>a&lt;b&amp;c&gt;"</hp:t>'));
  assert.deepEqual(texts(out), ['a<b&c>"']);
});

test('text split around a hyperlink field is read-only', () => {
  const xml = sectionXml(p(
    run(t('앞')),
    run('<hp:ctrl><hp:fieldBegin id="1" type="HYPERLINK"/></hp:ctrl>'),
    run(t('링크')),
    run('<hp:ctrl><hp:fieldEnd beginIDRef="1"/></hp:ctrl>'),
  ));
  const [a] = paras(buildSection(xml, 0));
  assert.equal(a.text, '앞링크');
  assert.equal(a.editable, false);
  assert.ok(a.reason);
  assert.throws(() => edit(xml, [[a.id, 'x']]));
});

test('controls before all text (section settings) keep the paragraph editable', () => {
  const ctrl = '<hp:secPr id=""><hp:grid lineGrid="0"/></hp:secPr><hp:ctrl><hp:colPr id="" colCount="1"/></hp:ctrl>';
  const xml = sectionXml(p(run(ctrl), run(t('제목'))));
  const [a] = paras(buildSection(xml, 0));
  assert.equal(a.editable, true);
  const out = edit(xml, [[a.id, '새 제목']]);
  assert.ok(out.includes(ctrl));
  assert.deepEqual(texts(out), ['새 제목']);
});

test('tabs reuse their original markup in order; extra tabs copy the last one', () => {
  const tab1 = '<hp:tab width="100" leader="0" type="1"/>';
  const tab2 = '<hp:tab width="200" leader="3" type="2"/>';
  const xml = sectionXml(p(run(t(`x${tab1}y${tab2}z`))));
  const [a] = paras(buildSection(xml, 0));
  assert.equal(a.text, 'x\ty\tz');
  const out = edit(xml, [[a.id, 'a\tb\tc\td']]);
  assert.ok(out.includes(`<hp:t>a${tab1}b${tab2}c${tab2}d</hp:t>`));
});

test('line breaks and special spaces round-trip', () => {
  const xml = sectionXml(p(run(t('a<hp:lineBreak/>b<hp:nbSpace/>c<hp:fwSpace/>d'))));
  const [a] = paras(buildSection(xml, 0));
  assert.equal(a.text, 'a\nb c　d');
  const out = edit(xml, [[a.id, 'x\ny z　w']]);
  assert.ok(out.includes('<hp:t>x<hp:lineBreak/>y<hp:nbSpace/>z<hp:fwSpace/>w</hp:t>'));
});

test('highlighter marks make a paragraph read-only', () => {
  const xml = sectionXml(p(run(t('a<hp:markpenBegin color="#FFFF00"/>b<hp:markpenEnd/>c'))));
  const [a] = paras(buildSection(xml, 0));
  assert.equal(a.text, 'abc');
  assert.equal(a.editable, false);
});

test('mixed formatting is flagged and merged into the first run on edit', () => {
  const xml = sectionXml(p(run(t('굵게'), '1'), run(t('보통'), '0')));
  const [a] = paras(buildSection(xml, 0));
  assert.equal(a.mixed, true);
  const out = edit(xml, [[a.id, '전부']]);
  assert.ok(out.includes('<hp:run charPrIDRef="1"><hp:t>전부</hp:t></hp:run><hp:run charPrIDRef="0"><hp:t/></hp:run>'));
});

test('outer paragraph and nested table cell edited together', () => {
  const inner = tbl(1, 1, [[cell(0, 0, [p(run(t('안')))])]]);
  const xml = sectionXml(p(run(t('바깥')), run(inner)));
  const blocks = buildSection(xml, 0);
  assert.deepEqual(blocks.map((b) => b.kind), ['para', 'table']);
  const [outer, cellPara] = paras(blocks);
  const out = edit(xml, [[outer.id, '밖2'], [cellPara.id, '안2']]);
  assert.deepEqual(texts(out), ['밖2', '안2']);
});

test('text inside a drawn box appears as a box block', () => {
  const box = `<hp:rect id="9"><hp:drawText><hp:subList>${p(run(t('상자')))}</hp:subList></hp:drawText></hp:rect>`;
  const xml = sectionXml(p(run(box)));
  const blocks = buildSection(xml, 0);
  assert.equal(blocks[0].kind, 'box');
  assert.equal(paras(blocks)[0].text, '상자');
});

test('empty top-level lines are shown so they can be typed into', () => {
  const xml = sectionXml(p(run(t('a'))), p(run(null)), p(run(t('b'))));
  assert.deepEqual(texts(xml), ['a', '', 'b']);
});

test('control characters from pasted text are dropped so XML stays valid', () => {
  const xml = sectionXml(p(run(t('a'))));
  const [a] = paras(buildSection(xml, 0));
  const out = edit(xml, [[a.id, 'x\u0001y\u000Bz\r']]);
  assert.ok(out.includes('<hp:t>xyz</hp:t>'));
});

// ---- checkbox toggles ----
import { checkSpots, toggleAt } from '../src/hwpx-model.js';

test('checkSpots finds checkbox symbols with a short label', () => {
  assert.deepEqual(checkSpots('□ 예  □ 아니오'), [
    { index: 0, char: '□', checked: false, label: '예' },
    { index: 5, char: '□', checked: false, label: '아니오' },
  ]);
  assert.equal(checkSpots('☑동의함')[0].checked, true);
  assert.deepEqual(checkSpots('없음'), []);
});

test('toggleAt flips within the same symbol family', () => {
  assert.equal(toggleAt('□ 예', 0), '■ 예');
  assert.equal(toggleAt('■ 예', 0), '□ 예');
  assert.equal(toggleAt('☐ 예', 0), '☑ 예');
  assert.equal(toggleAt('○ 예', 0), '● 예');
});

test('checkbox-only change saves in place, even in a read-only link paragraph', () => {
  const xml = sectionXml(p(
    run(t('□ 동의 ')),
    run('<hp:ctrl><hp:fieldBegin id="1" type="HYPERLINK"/></hp:ctrl>'),
    run(t('약관')),
    run('<hp:ctrl><hp:fieldEnd beginIDRef="1"/></hp:ctrl>'),
  ));
  const [a] = paras(buildSection(xml, 0));
  assert.equal(a.editable, false);
  assert.equal(a.checks, true);
  const out = edit(xml, [[a.id, toggleAt(a.text, 0)]]);
  assert.equal(out, xml.replace('□ 동의 ', '■ 동의 '));
});

test('entity-encoded checkbox is replaced as a whole', () => {
  const xml = sectionXml(p(run(t('&#x2610; 예'))));
  const [a] = paras(buildSection(xml, 0));
  assert.equal(a.text, '☐ 예');
  const out = edit(xml, [[a.id, '☑ 예']]);
  assert.equal(out, xml.replace('&#x2610; 예', '☑ 예'));
});

test('checkbox toggle keeps mixed formatting runs', () => {
  const xml = sectionXml(p(run(t('□ '), '1'), run(t('굵은 항목'), '0')));
  const [a] = paras(buildSection(xml, 0));
  const out = edit(xml, [[a.id, '■ 굵은 항목']]);
  assert.equal(out, xml.replace('□ ', '■ '));
});

test('checkbox plus text change on a read-only paragraph is refused', () => {
  const xml = sectionXml(p(
    run(t('□ 앞')),
    run('<hp:ctrl><hp:fieldBegin id="1" type="HYPERLINK"/></hp:ctrl>'),
    run(t('링크')),
  ));
  const [a] = paras(buildSection(xml, 0));
  assert.throws(() => edit(xml, [[a.id, '■ 뒤링크']]));
});
