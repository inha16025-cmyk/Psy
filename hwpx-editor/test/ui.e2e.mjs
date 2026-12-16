// Browser check of the built page: npm run e2e [-- screenshotDir]
// Needs a UTF-8 locale, or Chromium mangles Hangul file names (see package.json).
// Opens a generated HWPX, edits a table cell, saves, and re-reads the download.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { openHwpx } from '../src/hwpx-file.js';
import { makeHwpx, sectionXml, p, run, t, tbl, cell } from './fixtures.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const here = dirname(fileURLToPath(import.meta.url));
const shots = process.argv[2];
const work = mkdtempSync(join(tmpdir(), 'hwpx-e2e-'));
const input = join(work, '상담기록.hwpx');
writeFileSync(input, await makeHwpx([sectionXml(
  p(run(t('회기 기록지'))),
  p(run(t('□ 예  □ 아니오'))),
  p(run(t('아래 표에 내용을 적습니다.'))),
  p(run(tbl(3, 2, [
    [cell(0, 0, [p(run(t('항목')))]), cell(0, 1, [p(run(t('내용')))])],
    [cell(1, 0, [p(run(t('회기')))]), cell(1, 1, [p(run(null))])],
    [cell(2, 0, [p(run(t('요약')))]), cell(2, 1, [p(run(t('예시 내용')))])],
  ]))),
  p(run(t('앞')), run('<hp:ctrl><hp:fieldBegin id="1" type="HYPERLINK"/></hp:ctrl>'), run(t('링크')), run('<hp:ctrl><hp:fieldEnd beginIDRef="1"/></hp:ctrl>')),
).replaceAll('<hp:cellSz width="1000"', '<hp:cellSz width="21000"')]));

const browser = await chromium.launch();
for (const viewport of [{ width: 1280, height: 800 }, { width: 800, height: 1280 }]) {
  const page = await browser.newPage({ viewport, acceptDownloads: true });
  const external = [];
  page.on('request', (r) => { if (!r.url().startsWith('file:') && !r.url().startsWith('blob:') && !r.url().startsWith('data:')) external.push(r.url()); });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(pathToFileURL(join(here, '..', 'index.html')).href);
  assert.equal(await page.locator('#panel').isHidden(), true, 'edit panel hidden before a file is open');
  if (shots) await page.screenshot({ path: join(shots, `empty-${viewport.width}.png`) });
  await page.setInputFiles('#pick', { name: '상담기록.hwpx', mimeType: 'application/octet-stream', buffer: readFileSync(input) });
  await page.getByRole('button', { name: '회기 기록지' }).waitFor();

  // Read-only paragraph explains why.
  await page.getByRole('button', { name: '앞링크' }).click();
  assert.equal(await page.locator('#ed').getAttribute('readonly'), '');
  assert.match(await page.locator('#why').textContent(), /링크/);

  // Empty cell (row 2, col 2) → type.
  await page.locator('.tbl > div').nth(3).locator('.p').click();
  assert.match(await page.locator('#where').textContent(), /표 1 · 2행 2열/);
  await page.locator('#ed').fill('3회기 & <메모>');
  assert.equal(await page.locator('#count').textContent(), '1곳 고침');
  if (shots) await page.screenshot({ path: join(shots, `editing-${viewport.width}.png`) });

  // Checkbox: tap the paragraph, then the "예" toggle button.
  await page.getByRole('button', { name: /예\s+.*아니오/ }).first().click();
  await page.locator('#checks button', { hasText: '예' }).first().click();
  assert.equal(await page.locator('#count').textContent(), '2곳 고침');
  assert.match(await page.locator('.legend').textContent(), /분홍/);

  // Preview shows the edits on paper, checkbox drawn as text symbol.
  await page.click('#viewPv');
  await page.locator('#paper').getByText('3회기', { exact: false }).waitFor();
  assert.ok(await page.locator('#paper .ck').count() >= 2);
  assert.ok((await page.locator('#paper').textContent()).includes('■'));
  if (shots) await page.screenshot({ path: join(shots, `preview-${viewport.width}.png`) });
  await page.click('#viewEd');

  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save')]);
  assert.equal(download.suggestedFilename(), '상담기록_수정.hwpx');
  const out = readFileSync(await download.path());
  const doc = await openHwpx(out, JSZip);
  const table = doc.sections[0].blocks.find((b) => b.kind === 'table');
  assert.equal(table.cells[3].paras[0].text, '3회기 & <메모>');
  assert.ok(doc.sections[0].xml.includes('<hp:t>■ 예  □ 아니오</hp:t>'), 'checkbox saved in place');
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  const hwpDir = process.env.HWP_SAMPLES_DIR;
  if (hwpDir) {
    await page.setInputFiles('#pick', { name: '문서.hwp', mimeType: 'application/octet-stream', buffer: readFileSync(join(hwpDir, 'changing-paragraph-text.hwp')) });
    await page.getByText('HWP 파일은 읽기 전용이에요', { exact: false }).first().waitFor();
    assert.ok(await page.locator('.p').count() > 0);
    assert.deepEqual(errors, []);
  }
  await page.close();
  console.log(`ok ${viewport.width}x${viewport.height}`);
}
await browser.close();
