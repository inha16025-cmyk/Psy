import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import JSZip from 'jszip';
import { openHwpx, saveHwpx, editedName, zipEntries } from '../src/hwpx-file.js';
import { buildSection } from '../src/hwpx-model.js';
import { makeHwpx, sectionXml, p, run, t } from './fixtures.mjs';

function firstPara(blocks, pred = () => true) {
  for (const b of blocks) {
    if (b.kind === 'para' && pred(b)) return b;
    const inner = b.kind === 'table' ? b.cells.flatMap((c) => c.paras) : b.kind === 'box' ? b.paras : [];
    const hit = firstPara(inner, pred);
    if (hit) return hit;
  }
  return null;
}

test('opens every section in spine order', async () => {
  const bytes = await makeHwpx([sectionXml(p(run(t('첫 구역')))), sectionXml(p(run(t('둘째 구역'))))]);
  const doc = await openHwpx(bytes, JSZip);
  assert.deepEqual(doc.sections.map((s) => s.path), ['Contents/section0.xml', 'Contents/section1.xml']);
  assert.equal(firstPara(doc.sections[1].blocks).text, '둘째 구역');
  assert.match(firstPara(doc.sections[1].blocks).id, /^s1-/);
});

test('save writes edits, keeps entry order, methods and untouched bytes', async () => {
  const bytes = await makeHwpx([sectionXml(p(run(t('가')))), sectionXml(p(run(t('나'))))]);
  const doc = await openHwpx(bytes, JSZip);
  const target = firstPara(doc.sections[1].blocks);
  const out = await saveHwpx(doc, new Map([[target.id, '다']]), JSZip);

  const before = zipEntries(bytes);
  const after = zipEntries(out);
  assert.deepEqual(after.map((e) => e.name), before.map((e) => e.name));
  assert.deepEqual(after.map((e) => e.method), before.map((e) => e.method));
  assert.equal(after[0].name, 'mimetype');
  assert.equal(after[0].method, 0);

  const z0 = await JSZip.loadAsync(bytes);
  const z1 = await JSZip.loadAsync(out);
  for (const e of before) {
    if (e.name === 'Contents/section1.xml' || e.name.endsWith('/')) continue;
    assert.equal(await z1.file(e.name).async('string'), await z0.file(e.name).async('string'), e.name);
  }
  const reopened = await openHwpx(out, JSZip);
  assert.equal(firstPara(reopened.sections[1].blocks).text, '다');
  assert.equal(firstPara(reopened.sections[0].blocks).text, '가');
});

test('not a zip file gives a friendly error', async () => {
  await assert.rejects(openHwpx(new TextEncoder().encode('hello'), JSZip), /HWPX/);
});

test('editedName adds the suffix before the extension', () => {
  assert.equal(editedName('a.hwpx'), 'a_수정.hwpx');
  assert.equal(editedName('보고서.HWPX'), '보고서_수정.hwpx');
  assert.equal(editedName('noext'), 'noext_수정.hwpx');
});

// Real-world files from the public hwpxlib test set, when available locally.
const SAMPLES = process.env.SAMPLES_DIR;
function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const f = join(dir, n);
    return statSync(f).isDirectory() ? walk(f) : f.toLowerCase().endsWith('.hwpx') ? [f] : [];
  });
}
test('real sample files open, edit and reopen', { skip: !SAMPLES && 'SAMPLES_DIR not set' }, async () => {
  const files = walk(SAMPLES);
  assert.ok(files.length > 10);
  let edited = 0;
  for (const f of files) {
    let doc;
    try {
      doc = await openHwpx(readFileSync(f), JSZip);
    } catch (e) {
      assert.ok(f.includes('/error/'), `${f}: ${e.message}`);
      continue;
    }
    const sec = doc.sections.find((s) => firstPara(s.blocks, (b) => b.editable && b.text));
    if (!sec) continue;
    const target = firstPara(sec.blocks, (b) => b.editable && b.text);
    const out = await saveHwpx(doc, new Map([[target.id, `${target.text} 수정됨 <&>`]]), JSZip);
    const again = await openHwpx(out, JSZip);
    const reSec = again.sections[doc.sections.indexOf(sec)];
    assert.ok(firstPara(reSec.blocks, (b) => b.text === `${target.text} 수정됨 <&>`), f);
    // Every other section must be byte-identical.
    for (const s of again.sections) if (s !== reSec) assert.equal(s.xml, doc.sections[again.sections.indexOf(s)].xml);
    assert.deepEqual(buildSection(reSec.xml, 0).length > 0, true);
    edited++;
  }
  assert.ok(edited > 10, `edited ${edited}`);
});
