import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { readHwp } from '../src/hwp-text.js';

const inflateRaw = async (u8) => new Uint8Array(inflateRawSync(u8));

test('non-HWP bytes are rejected with a message', async () => {
  const r = await readHwp(new TextEncoder().encode('not an ole file at all, definitely not'), inflateRaw);
  assert.equal(r.ok, false);
  assert.match(r.message, /HWP/);
});

const DIR = process.env.HWP_SAMPLES_DIR;
const has = (n) => DIR && existsSync(join(DIR, n));

test('extracts paragraph text from a real HWP file', { skip: !has('changing-paragraph-text.hwp') && 'HWP_SAMPLES_DIR not set' }, async () => {
  const r = await readHwp(readFileSync(join(DIR, 'changing-paragraph-text.hwp')), inflateRaw);
  assert.equal(r.ok, true);
  assert.ok(r.paras.some((s) => /[가-힣]/.test(s)), JSON.stringify(r.paras.slice(0, 5)));
  assert.ok(r.paras.every((s) => !/[\u0000-\u0008\u000B-\u001F]/.test(s)), 'no control characters leak');
});

test('table cell text is included', { skip: !has('merging-cell.hwp') && 'HWP_SAMPLES_DIR not set' }, async () => {
  const r = await readHwp(readFileSync(join(DIR, 'merging-cell.hwp')), inflateRaw);
  assert.equal(r.ok, true);
  assert.ok(r.paras.filter((s) => s.trim()).length >= 4, JSON.stringify(r.paras));
});

test('distribution documents are refused politely', { skip: !has('distribution.hwp') && 'HWP_SAMPLES_DIR not set' }, async () => {
  const r = await readHwp(readFileSync(join(DIR, 'distribution.hwp')), inflateRaw);
  assert.equal(r.ok, false);
  assert.match(r.message, /배포용/);
});

test('very large documents do not overflow the stack', { skip: !has('big_file.hwp') && 'HWP_SAMPLES_DIR not set' }, async () => {
  const r = await readHwp(readFileSync(join(DIR, 'big_file.hwp')), inflateRaw);
  assert.equal(r.ok, true, r.message);
  assert.ok(r.paras.length > 100000);
});

test('browser inflate tolerates trailing bytes after the deflate stream', async () => {
  const { inflateRawLenient } = await import('../src/hwp-text.js');
  const { deflateRawSync } = await import('node:zlib');
  const packed = new Uint8Array([...deflateRawSync(Buffer.from('안녕 hwp')), 1, 2, 3, 4]);
  const out = await inflateRawLenient(packed);
  assert.equal(new TextDecoder().decode(out), '안녕 hwp');
});
