// Builds small HWPX documents in code so tests don't depend on third-party files.
import JSZip from 'jszip';

const NS = 'xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section"';
const LS = '<hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="42520" flags="393216"/></hp:linesegarray>';

let pid = 0;
export const t = (s) => `<hp:t>${s}</hp:t>`;
export const run = (inner = '', cp = '0') => (inner === null ? `<hp:run charPrIDRef="${cp}"/>` : `<hp:run charPrIDRef="${cp}">${inner}</hp:run>`);
export const p = (...runs) => `<hp:p id="${pid++}" paraPrIDRef="0" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0">${runs.join('')}${LS}</hp:p>`;
export const cell = (row, col, paras, rowSpan = 1, colSpan = 1) =>
  `<hp:tc name="" header="0" hasMargin="0" protect="0" editable="0" dirty="0" borderFillIDRef="1"><hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="CENTER">${paras.join('')}</hp:subList><hp:cellAddr colAddr="${col}" rowAddr="${row}"/><hp:cellSpan colSpan="${colSpan}" rowSpan="${rowSpan}"/><hp:cellSz width="1000" height="282"/><hp:cellMargin left="510" right="510" top="141" bottom="141"/></hp:tc>`;
export const tbl = (rowCnt, colCnt, rows) =>
  `<hp:tbl id="1" rowCnt="${rowCnt}" colCnt="${colCnt}" cellSpacing="0" borderFillIDRef="1"><hp:sz width="2000" height="600"/>${rows.map((r) => `<hp:tr>${r.join('')}</hp:tr>`).join('')}</hp:tbl>`;

export const sectionXml = (...paras) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes" ?><hs:sec ${NS}>${paras.join('')}</hs:sec>`;

export async function makeHwpx(sections) {
  const zip = new JSZip();
  zip.file('mimetype', 'application/hwp+zip', { compression: 'STORE' });
  zip.file('version.xml', '<?xml version="1.0"?><hv:HCFVersion xmlns:hv="http://www.hancom.co.kr/hwpml/2011/version" major="5" minor="1"/>', { compression: 'STORE' });
  zip.file('Contents/header.xml', '<?xml version="1.0"?><hh:head xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head" version="1.4" secCnt="1"/>', { compression: 'DEFLATE' });
  sections.forEach((xml, i) => zip.file(`Contents/section${i}.xml`, xml, { compression: 'DEFLATE' }));
  zip.file('Preview/PrvText.txt', 'preview', { compression: 'DEFLATE' });
  zip.file('META-INF/container.xml', '<?xml version="1.0"?><ocf:container xmlns:ocf="urn:oasis:names:tc:opendocument:xmlns:container"><ocf:rootfiles><ocf:rootfile full-path="Contents/content.hpf" media-type="application/hwpml-package+xml"/></ocf:rootfiles></ocf:container>', { compression: 'DEFLATE' });
  const items = sections.map((_, i) => `<opf:item id="section${i}" href="Contents/section${i}.xml" media-type="application/xml"/>`).join('');
  const spine = sections.map((_, i) => `<opf:itemref idref="section${i}" linear="yes"/>`).join('');
  zip.file('Contents/content.hpf', `<?xml version="1.0"?><opf:package xmlns:opf="http://www.idpf.org/2007/opf/"><opf:manifest><opf:item id="header" href="Contents/header.xml" media-type="application/xml"/>${items}</opf:manifest><opf:spine><opf:itemref idref="header" linear="yes"/>${spine}</opf:spine></opf:package>`, { compression: 'DEFLATE' });
  return zip.generateAsync({ type: 'uint8array' });
}
