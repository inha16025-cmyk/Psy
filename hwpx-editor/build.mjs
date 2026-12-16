// Bundles src/ into one self-contained hwpx-editor/index.html.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(here, p), 'utf8');
const stripModule = (src) => src
  .split('\n')
  .filter((line) => !/^import\s/.test(line))
  .map((line) => line.replace(/^export\s+/, ''))
  .join('\n');

const libs = ['src/xmlscan.js', 'src/hwpx-model.js', 'src/hwpx-file.js', 'src/hwp-text.js', 'src/hwpx-preview.js'].map((p) => stripModule(read(p))).join('\n');
const app = `${libs}\n${read('src/app.js')}`;
const jszip = read('node_modules/jszip/dist/jszip.min.js');
for (const [name, code] of [['app', app], ['jszip', jszip]]) {
  if (/<\/script/i.test(code)) throw new Error(`${name} contains </script`);
}
const html = read('src/template.html')
  .replace('/*STYLE*/', () => read('src/style.css'))
  .replace('/*JSZIP*/', () => jszip)
  .replace('/*APP*/', () => app);
writeFileSync(join(here, 'index.html'), html);
console.log(`index.html ${(html.length / 1024).toFixed(0)} KB`);
