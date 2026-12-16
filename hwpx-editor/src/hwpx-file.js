// Opening and saving .hwpx packages (ZIP). Saving rebuilds the archive in the
// original entry order with each entry's original compression method.
import { scanXml } from './xmlscan.js';
import { buildSection, applyEdits } from './hwpx-model.js';

const NOT_HWPX = 'HWPX 파일이 아니거나 손상된 파일이에요';

export async function openHwpx(bytes, JSZip) {
  let zip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new Error(NOT_HWPX);
  }
  const paths = await sectionPaths(zip);
  if (paths.length === 0) throw new Error(NOT_HWPX);
  const sections = [];
  for (const [i, path] of paths.entries()) {
    const xml = await zip.file(path).async('string');
    let blocks;
    try {
      blocks = buildSection(xml, i);
    } catch (e) {
      throw new Error(`${NOT_HWPX} (${path}: ${e.message})`);
    }
    sections.push({ path, xml, blocks });
  }
  return { zip, bytes, sections };
}

export async function saveHwpx(doc, edits, JSZip) {
  const bySection = new Map();
  for (const [id, text] of edits) {
    const si = Number(/^s(\d+)-/.exec(id)[1]);
    if (!bySection.has(si)) bySection.set(si, new Map());
    bySection.get(si).set(id, text);
  }
  const replaced = new Map();
  for (const [si, sectionEdits] of bySection) {
    const sec = doc.sections[si];
    replaced.set(sec.path, applyEdits(sec.xml, sectionEdits));
  }
  const methods = new Map(zipEntries(doc.bytes).map((e) => [e.name, e.method]));
  const names = Object.keys(doc.zip.files);
  names.sort((a, b) => (a === 'mimetype' ? -1 : b === 'mimetype' ? 1 : 0));
  const out = new JSZip();
  for (const name of names) {
    const f = doc.zip.files[name];
    if (f.dir) {
      out.file(name, null, { dir: true, date: f.date, createFolders: false });
      continue;
    }
    const data = replaced.has(name) ? replaced.get(name) : await f.async('uint8array');
    const method = name === 'mimetype' ? 0 : methods.get(name) ?? 8;
    out.file(name, data, { compression: method === 0 ? 'STORE' : 'DEFLATE', date: f.date, createFolders: false });
  }
  return out.generateAsync({ type: 'uint8array', mimeType: 'application/hwp+zip' });
}

export function editedName(name) {
  const base = name.replace(/\.(hwpx|hwp)$/i, '');
  return `${base}_수정.hwpx`;
}

async function sectionPaths(zip) {
  const isSection = (p) => /^Contents\/section\d+\.xml$/i.test(p);
  const hpf = zip.file('Contents/content.hpf');
  if (hpf) {
    try {
      const root = scanXml(await hpf.async('string'));
      const hrefs = new Map();
      const order = [];
      const walk = (n) => {
        for (const c of n.children) {
          if (c.type !== 'el') continue;
          const ln = c.name.slice(c.name.indexOf(':') + 1);
          if (ln === 'item' && c.attrs.id) hrefs.set(c.attrs.id, c.attrs.href);
          if (ln === 'itemref' && c.attrs.idref) order.push(c.attrs.idref);
          walk(c);
        }
      };
      walk(root);
      const paths = order.map((id) => hrefs.get(id)).filter((h) => h && isSection(h) && zip.file(h));
      if (paths.length) return paths;
    } catch {
      // fall through to file-name order
    }
  }
  const num = (p) => Number(/(\d+)\.xml$/i.exec(p)[1]);
  return Object.keys(zip.files).filter(isSection).sort((a, b) => num(a) - num(b));
}

// Reads the ZIP central directory: [{ name, method }] in archive order.
export function zipEntries(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 22 - 65535); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return [];
  const count = dv.getUint16(eocd + 10, true);
  let off = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const out = [];
  for (let k = 0; k < count && dv.getUint32(off, true) === 0x02014b50; k++) {
    const method = dv.getUint16(off + 10, true);
    const nameLen = dv.getUint16(off + 28, true);
    const extraLen = dv.getUint16(off + 30, true);
    const commentLen = dv.getUint16(off + 32, true);
    out.push({ name: dec.decode(u8.subarray(off + 46, off + 46 + nameLen)), method });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}
