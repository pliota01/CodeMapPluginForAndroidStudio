// Builds the map page into one HTML file with nothing to load from the network.
// The plugin ships this file, and opened in a browser it is the web version.
import { build } from 'esbuild';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const OUT = '../plugin/res/web/map.html';
const read = path => fs.readFileSync(path, 'utf8');
const npm = path => fs.readFileSync('node_modules/' + path);

const vendor = await build({
  entryPoints: ['src/vendor.js'], bundle: true, minify: true, write: false,
  format: 'esm', platform: 'browser', target: 'es2022', logLevel: 'error',
  external: ['fs', 'fs/promises', 'module', 'path', 'url'],
});

const script = text => text.replace(/<\/script/gi, '<\\/script');
const packed = bytes => zlib.gzipSync(bytes, { level: 9 }).toString('base64');
const font = (family, name, weight) => {
  const data = npm(`@fontsource/${name}/files/${name}-latin-${weight}-normal.woff2`).toString('base64');
  return `@font-face{font-family:"${family}";font-weight:${weight};src:url(data:font/woff2;base64,${data}) format("woff2")}`;
};

const data = {
  'w-core': npm('web-tree-sitter/tree-sitter.wasm'),
  'w-kotlin': npm('@tree-sitter-grammars/tree-sitter-kotlin/tree-sitter-kotlin.wasm'),
  'w-swift': npm('tree-sitter-wasms/out/tree-sitter-swift.wasm'),
  'demo': JSON.stringify(JSON.parse(read('demo/kotlinconf-app.json'))),
};
const parts = {
  '/*FONTS*/': [font('Hanken Grotesk', 'hanken-grotesk', 400), font('Hanken Grotesk', 'hanken-grotesk', 600), font('JetBrains Mono', 'jetbrains-mono', 400)].join('\n'),
  '<!--DATA-->': Object.entries(data).map(([id, bytes]) => `<script type="text/plain" id="${id}">${packed(bytes)}</script>`).join('\n'),
  '/*VENDOR*/': script(vendor.outputFiles[0].text),
  '/*ANALYZE*/': script(read('src/analyze.js')),
  '/*APP*/': script(read('src/app.js')),
};

let page = read('src/page.html');
for (const [mark, text] of Object.entries(parts)) {
  if (!page.includes(mark)) throw new Error(`src/page.html has no ${mark}`);
  page = page.replace(mark, () => text);
}

// the licences travel with every copy of the page
const notices = `${read('../LICENSE')}\n\n${read('../THIRD-PARTY-NOTICES.md')}`;
if (/--!?>/.test(notices)) throw new Error('The notices would end the HTML comment early');
page = page.trimEnd() + `\n<!--\nCode Map\n\n${notices}\n-->\n`;

fs.mkdirSync('../plugin/res/web', { recursive: true });
fs.writeFileSync(OUT, page);
console.log(`Built plugin/res/web/map.html (${Math.round(Buffer.byteLength(page) / 1024)} KB)`);
