const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const source = fs.readFileSync(path.join(__dirname, '../src/features/exams/reportCards/localReportPrint.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;

// Run the actual print module with a tiny controlled document and fake afterprint.
// No external request, real browser printing, or school database is used here.
function setup(userAgent) {
  const frames = new Set();
  const pageListeners = new Map();
  const window = {
    navigator: { userAgent }, setTimeout,
    addEventListener(name, listener) { pageListeners.set(name, listener); },
    removeEventListener(name, listener) { if (pageListeners.get(name) === listener) pageListeners.delete(name); },
  };
  let latest;
  const document = {
    body: { appendChild(frame) { frames.add(frame); frame.onload(); } },
    createElement(tag) {
      assert.equal(tag, 'iframe');
      let afterprint;
      const frame = {
        attrs: {}, style: {}, content: [], removed: false,
        setAttribute(name, value) { this.attrs[name] = value; },
        remove() { frames.delete(this);this.removed = true; },
        contentDocument: { body: { insertAdjacentHTML(_position, html) { frame.content.push(html); }, offsetHeight: 20 }, fonts: { ready: Promise.resolve() }, images: [] },
        contentWindow: { addEventListener(name, fn) { if(name === 'afterprint') afterprint = fn; }, print() { afterprint?.(); } },
      };
      latest = frame;
      return frame;
    },
  };
  const module = { exports: {} };
  const api = { fetchRaw: async (url) => ({ ok: true, json: async () => ({ data: { html: `<html><head></head><body><p>${url}</p></body></html>`, paperSize: 'A5' } }) }) };
  vm.runInNewContext(compiled, { module, exports: module.exports, require: n => { assert.equal(n, '@/lib/api'); return { api }; }, document, window, performance, setTimeout: (fn, ms) => { const timer = setTimeout(fn, ms); if(ms > 1000) timer.unref(); return timer; }, clearTimeout, Promise, Array, Error });
  const print = url => module.exports.printLocally(url, new AbortController().signal, () => {});
  return { frames, print, pageListeners, latest: () => latest, release: module.exports.releaseRetainedPrintFrame };
}

test('Android retains only the latest sandboxed card for print-settings rerender', async () => {
  const x = setup('Mozilla/5.0 (Linux; Android 17) Chrome/140');
  await x.print('Asha'); const first = x.latest();
  assert.equal(x.frames.size, 1);
  assert.equal(first.attrs.sandbox, 'allow-same-origin allow-modals');
  assert.match(first.content[0], /Asha/);
  await x.print('Bikash'); const second = x.latest();
  assert.equal(first.removed, true);
  assert.equal(x.frames.size, 1);
  assert.match(second.content[0], /Bikash/);
  assert.doesNotMatch(second.content[0], /Asha/);
  x.release(); assert.equal(x.frames.size, 0);assert.equal(x.pageListeners.size, 0);
});

test('Android page exit clears the one retained print document', async () => {
  const x = setup('Android'); await x.print('report');
  assert.equal(x.frames.size, 1);
  x.pageListeners.get('pagehide')();
  assert.equal(x.frames.size, 0);assert.equal(x.pageListeners.size, 0);
});

test('desktop still removes frame on afterprint', async () => {
  const x = setup('Mozilla/5.0 (Macintosh) Chrome/140'); await x.print('report');
  await new Promise(r => setTimeout(r, 5));assert.equal(x.frames.size, 0);
  assert.equal(x.pageListeners.size, 0);
});
