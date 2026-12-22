// Squashes the app into js/page.js, the template for "Share > Web page".
// Run after changing index.html, css or js:  node tools/bundle.mjs
// "--check" only says whether it is up to date.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = f => readFileSync(root + f, 'utf8').replace(/\r\n/g, '\n');
const css = read('css/board.css').replace(/url\(\.\.\/(fonts\/[\w-]+\.woff2)\)/g, (_, f) =>
  `url(data:font/woff2;base64,${readFileSync(root + f).toString('base64')})`);
const html = read('index.html')
  .replace(/<link rel="stylesheet"[^>]*>/, () => `<style>\n${css}</style>`)
  .replace('<script src="js/textures.js">', m => '<!--BOARD-->\n' + m)
  .replace(/<script src="(js\/[\w-]+\.js)"><\/script>/g, (_, f) => {
    const js = read(f);
    if (/<\/script/i.test(js)) throw new Error(`${f} contains a closing script tag, which would end the page early`);
    return `<script>\n${js}</script>`;
  });
const out = '// Made by tools/bundle.mjs. Do not edit.\nwindow.PAGE = ' + JSON.stringify({ html }) + ';\n';
const file = root + 'js/page.js';
if (process.argv.includes('--check')) {
  const fresh = existsSync(file) && read('js/page.js') === out;
  console.log(fresh ? 'js/page.js is up to date' : 'js/page.js is stale: run node tools/bundle.mjs');
  process.exit(fresh ? 0 : 1);
}
writeFileSync(file, out);
console.log(`js/page.js written, ${Math.round(out.length / 1024)} KB`);
