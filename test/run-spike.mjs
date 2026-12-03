// Runs the web page's pipeline in headless browsers over EPUBs and writes the results.
// Usage: node test/run-spike.mjs <out-dir> <book.epub>...
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { firefox, chromium } from 'playwright';

const [outDir, ...books] = process.argv.slice(2);
if (!outDir || !books.length) { console.error('usage: run-spike.mjs <out-dir> <book.epub>...'); process.exit(2); }

const root = resolve(import.meta.dirname, '../web');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer(async (req, res) => {
  try {
    let p = join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!p.startsWith(root)) throw new Error('outside root');
    if (p.endsWith('/')) p += 'index.html';
    const body = await readFile(p);
    res.writeHead(200, { 'content-type': types[extname(p)] || 'application/octet-stream' }).end(body);
  } catch { res.writeHead(404).end(); }
}).listen(0);
const url = `http://127.0.0.1:${server.address().port}/`;

let failed = false;
for (const [label, engine] of [['firefox', firefox], ['chromium', chromium]]) {
  const browser = await engine.launch();
  const page = await browser.newPage();
  page.on('console', (m) => m.type() !== 'log' && console.log(`  [${label} ${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => { failed = true; console.log(`  [${label} pageerror] ${e.message}`); });
  await page.goto(url);
  await page.waitForFunction(() => window.epubOptimizer);
  await mkdir(join(outDir, label), { recursive: true });
  for (const book of books) {
    const t0 = Date.now();
    const b64 = (await readFile(book)).toString('base64');
    const res = await page.evaluate(async (b64) => {
      const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const { bytes, report } = await window.epubOptimizer.optimizeFile(new Blob([bin]));
      let s = '';
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return { b64: btoa(s), kept: report.kept, fonts: report.removedFonts.length };
    }, b64);
    const out = Buffer.from(res.b64, 'base64');
    await writeFile(join(outDir, label, basename(book)), out);
    const inSize = Buffer.byteLength(b64, 'base64');
    console.log(`${label.padEnd(8)} ${(inSize / 1e6).toFixed(2)} -> ${(out.length / 1e6).toFixed(2)} MB  ${((Date.now() - t0) / 1000).toFixed(1)}s  fonts-=${res.fonts}  ${res.kept.length ? 'KEPT ' + JSON.stringify(res.kept) : ''} ${basename(book)}`);
  }
  await browser.close();
}
server.close();
process.exit(failed ? 1 : 0);
