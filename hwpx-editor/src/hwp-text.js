// Read-only text extraction from HWP 5.0 binary files:
// OLE compound file (CFB) → BodyText/SectionN streams → PARA_TEXT records.

const NOT_HWP = 'HWP 파일이 아니거나 손상된 파일이에요';
const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;
const HWPTAG_PARA_TEXT = 67;

export async function readHwp(bytes, inflateRaw) {
  let cfb;
  try {
    cfb = readCfb(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  } catch {
    return { ok: false, message: NOT_HWP };
  }
  const header = cfb.get('FileHeader');
  if (!header || new TextDecoder('latin1').decode(header.subarray(0, 17)) !== 'HWP Document File') {
    return { ok: false, message: NOT_HWP };
  }
  const props = new DataView(header.buffer, header.byteOffset).getUint32(36, true);
  if (props & 2) return { ok: false, message: '암호가 걸린 문서라 열 수 없어요' };
  if (props & 4) return { ok: false, message: '배포용 문서라 열 수 없어요' };
  const compressed = (props & 1) === 1;
  const names = [...cfb.keys()]
    .filter((n) => /^BodyText\/Section\d+$/.test(n))
    .sort((a, b) => Number(a.slice(16)) - Number(b.slice(16)));
  if (names.length === 0) return { ok: false, message: NOT_HWP };
  const paras = [];
  try {
    for (const n of names) {
      const raw = cfb.get(n);
      const data = compressed ? await inflateRaw(raw) : raw;
      for (const t of paraTexts(data)) paras.push(t);
    }
  } catch {
    return { ok: false, message: NOT_HWP };
  }
  return { ok: true, paras };
}

function paraTexts(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const out = [];
  let off = 0;
  while (off + 4 <= u8.length) {
    const h = dv.getUint32(off, true);
    off += 4;
    const tag = h & 0x3ff;
    let size = h >>> 20;
    if (size === 0xfff) {
      size = dv.getUint32(off, true);
      off += 4;
    }
    if (off + size > u8.length) throw new Error('record overflow');
    if (tag === HWPTAG_PARA_TEXT) out.push(decodeParaText(dv, off, size));
    off += size;
  }
  return out;
}

function decodeParaText(dv, off, size) {
  let s = '';
  const end = off + size;
  for (let i = off; i + 1 < end;) {
    const c = dv.getUint16(i, true);
    if (c >= 32) {
      s += String.fromCharCode(c);
      i += 2;
    } else if (c === 0 || c === 10 || c === 13 || (c >= 24 && c <= 31)) {
      if (c === 10) s += '\n';
      else if (c === 30 || c === 31) s += ' ';
      else if (c === 24) s += '-';
      i += 2;
    } else {
      if (c === 9) s += '\t';
      i += 16; // inline/extended controls occupy 8 UTF-16 units
    }
  }
  return s;
}

// Minimal CFB reader: returns Map of "Storage/Stream" paths to stream bytes.
function readCfb(u8) {
  const sig = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  if (u8.length < 512 || sig.some((b, i) => u8[i] !== b)) throw new Error('not cfb');
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const secSize = 1 << dv.getUint16(0x1e, true);
  const miniSize = 1 << dv.getUint16(0x20, true);
  const firstDir = dv.getUint32(0x30, true);
  const cutoff = dv.getUint32(0x38, true);
  const firstMiniFat = dv.getUint32(0x3c, true);
  let difatSec = dv.getUint32(0x44, true);
  const nDifat = dv.getUint32(0x48, true);
  const secOff = (n) => (n + 1) * secSize;
  const perSec = secSize / 4;

  const fatSecs = [];
  for (let i = 0; i < 109; i++) {
    const s = dv.getUint32(0x4c + i * 4, true);
    if (s !== FREESECT) fatSecs.push(s);
  }
  for (let k = 0; k < nDifat && difatSec !== ENDOFCHAIN && difatSec !== FREESECT; k++) {
    const base = secOff(difatSec);
    for (let i = 0; i < perSec - 1; i++) {
      const s = dv.getUint32(base + i * 4, true);
      if (s !== FREESECT) fatSecs.push(s);
    }
    difatSec = dv.getUint32(base + (perSec - 1) * 4, true);
  }
  const fat = new Uint32Array(fatSecs.length * perSec);
  fatSecs.forEach((s, k) => {
    for (let i = 0; i < perSec; i++) fat[k * perSec + i] = dv.getUint32(secOff(s) + i * 4, true);
  });

  const chain = (start, table) => {
    const list = [];
    const seen = new Set();
    for (let s = start; s !== ENDOFCHAIN && s !== FREESECT; s = table[s]) {
      if (seen.has(s) || s >= table.length) throw new Error('bad chain');
      seen.add(s);
      list.push(s);
    }
    return list;
  };
  const readBig = (start, size) => {
    const out = new Uint8Array(size);
    let pos = 0;
    for (const s of chain(start, fat)) {
      const n = Math.min(secSize, size - pos);
      if (n <= 0) break;
      out.set(u8.subarray(secOff(s), secOff(s) + n), pos);
      pos += n;
    }
    return out;
  };

  const dirBytes = (() => {
    const secs = chain(firstDir, fat);
    const out = new Uint8Array(secs.length * secSize);
    secs.forEach((s, k) => out.set(u8.subarray(secOff(s), secOff(s) + secSize), k * secSize));
    return out;
  })();
  const ddv = new DataView(dirBytes.buffer);
  const entries = [];
  for (let off = 0; off + 128 <= dirBytes.length; off += 128) {
    const nameLen = ddv.getUint16(off + 64, true);
    let name = '';
    for (let i = 0; i + 2 < nameLen; i += 2) name += String.fromCharCode(ddv.getUint16(off + i, true));
    entries.push({
      name, type: dirBytes[off + 66],
      left: ddv.getUint32(off + 68, true), right: ddv.getUint32(off + 72, true), child: ddv.getUint32(off + 76, true),
      start: ddv.getUint32(off + 116, true), size: ddv.getUint32(off + 120, true),
    });
  }
  const root = entries[0];
  const miniStream = readBig(root.start, root.size);
  const miniFatBytes = firstMiniFat === ENDOFCHAIN ? new Uint8Array(0) : readBig(firstMiniFat, chain(firstMiniFat, fat).length * secSize);
  const miniFat = new Uint32Array(miniFatBytes.length / 4);
  const mdv = new DataView(miniFatBytes.buffer);
  for (let i = 0; i < miniFat.length; i++) miniFat[i] = mdv.getUint32(i * 4, true);
  const readMini = (start, size) => {
    const out = new Uint8Array(size);
    let pos = 0;
    for (const s of chain(start, miniFat)) {
      const n = Math.min(miniSize, size - pos);
      if (n <= 0) break;
      out.set(miniStream.subarray(s * miniSize, s * miniSize + n), pos);
      pos += n;
    }
    return out;
  };

  const streams = new Map();
  const visit = (id, prefix, depth) => {
    if (id === FREESECT || id >= entries.length || depth > 64) return;
    const e = entries[id];
    visit(e.left, prefix, depth + 1);
    const path = prefix + e.name;
    if (e.type === 2) streams.set(path, e.size < cutoff ? readMini(e.start, e.size) : readBig(e.start, e.size));
    else if (e.type === 1) visit(e.child, `${path}/`, depth + 1);
    visit(e.right, prefix, depth + 1);
  };
  visit(root.child, '', 0);
  return streams;
}

// DecompressionStream rejects junk after the deflate data, which HWP sections
// sometimes carry; keep everything decoded before that point.
export async function inflateRawLenient(u8) {
  const reader = new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.length;
    }
  } catch (err) {
    if (total === 0) throw err;
  }
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}
