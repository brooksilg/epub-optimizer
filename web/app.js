import { DEFAULTS } from './core/optimize.js';

const $ = (s) => document.querySelector(s);
const mb = (n) => (n / 1e6).toFixed(2) + ' MB';

const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
const pending = new Map();
let nextId = 0;
worker.onmessage = ({ data }) => {
  const p = pending.get(data.id);
  if (!p) return;
  if (data.log) return console.warn(data.log);
  pending.delete(data.id);
  data.error ? p.reject(new Error(data.error)) : p.resolve({ bytes: data.bytes, report: data.report });
};

export async function optimizeFile(file, settings = DEFAULTS) {
  const input = await file.arrayBuffer();
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, input, settings }, [input]);
  });
}
window.epubOptimizer = { optimizeFile, DEFAULTS }; // for tests

async function handle(files) {
  for (const file of files) {
    const row = $('#results tbody').insertRow();
    row.innerHTML = `<td></td><td class="n">${mb(file.size)}</td><td class="n">…</td><td></td>`;
    row.cells[0].textContent = file.name;
    try {
      const { bytes, report } = await optimizeFile(file);
      row.cells[2].textContent = mb(bytes.length);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/epub+zip' }));
      a.download = file.name;
      a.textContent = 'download';
      row.cells[3].append(a);
      if (report.kept.length) row.cells[3].append(` (${report.kept.length} files kept unchanged)`);
    } catch (e) {
      row.cells[2].textContent = 'error';
      row.cells[3].textContent = e.message;
    }
  }
}

function diagnose(dt) {
  const lines = [`types: ${JSON.stringify([...dt.types])}`, `files: ${dt.files.length}`];
  for (const f of dt.files) lines.push(`  ${f.name}  ${f.size} bytes  type=${f.type || '(none)'}`);
  for (const t of dt.types) {
    if (t === 'Files') continue;
    try { lines.push(`--- ${t} ---\n${dt.getData(t).slice(0, 600)}`); } catch (e) { lines.push(`--- ${t}: ${e.message}`); }
  }
  $('#diag').textContent = lines.join('\n');
}

const drop = $('#drop');
for (const ev of ['dragenter', 'dragover']) drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('over');
  diagnose(e.dataTransfer);
  handle([...e.dataTransfer.files].filter((f) => /\.epub$/i.test(f.name)));
});
// stop the browser from opening a file dropped next to the zone
for (const ev of ['dragover', 'drop']) window.addEventListener(ev, (e) => e.preventDefault());
$('#pick').addEventListener('change', (e) => handle([...e.target.files]));
