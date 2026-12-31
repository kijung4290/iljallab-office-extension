import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const root = new URL('../dist/', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');
test('배포 폴더에 압축된 코드가 들어가지 않습니다', async () => {
  const files = (await readdir(fileURLToPath(root), { recursive: true })).map((path) => path.replaceAll('\\', '/'));
  assert.deepEqual(files.filter((path) => /\.min\b.*\.m?js$/.test(basename(path))), []);
  assert.equal(await read('editors/pdf/assets/pdf.worker.mjs'), await readFile(new URL('../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', import.meta.url), 'utf8'));
  const code = files.filter((path) => /^main-\w+\.js$|\/preload\.js$|\/studio\/.*\.js$|\/pdfjs\/.*\.js$|\/index-[^/]*\.js$/.test(path));
  assert.ok(code.length > 10);
  for (const path of code) {
    const text = await read(path);
    assert.ok(text.length / text.split('\n').length < 200, path);
  }
});
