// 첨부를 가로채는 길과, 가로채지 못할 때 원래대로 내려받는 길을 봅니다.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { docOf, openAttachment, sleep, startBrowser, startMail, until } from './helpers/browser.mjs';

let mail; let chrome;
before(async () => { [mail, chrome] = await Promise.all([startMail(), startBrowser()]); });
after(async () => { await chrome?.close(); mail?.close(); });
const editorTabs = async () => (await chrome.browser.pages()).filter((page) => page.url().includes('view.html')).length;
const downloaded = async () => (await readdir(chrome.downloads)).filter((name) => !name.endsWith('.crdownload') && !name.endsWith('.tmp'));
async function click(selector) {
  const page = await chrome.browser.newPage();
  await page.goto(mail.url);
  await page.evaluate((query) => document.querySelector(query).click(), selector);
  return page;
}

test('페이지가 만든 blob 첨부도 열고 내려받기 폴더에는 남기지 않습니다', { timeout: 40_000 }, async () => {
  const page = await openAttachment(chrome.browser, mail.url, '[data-blob="예산.xlsx"]', '예산.xlsx');
  assert.equal(await (await docOf(page)).evaluate(() => document.getElementById('origin').textContent), '127.0.0.1에서 받음');
  assert.deepEqual(await downloaded(), []);
  // 탭을 닫으면 보관한 문서도 지웁니다.
  const count = () => chrome.worker.evaluate(() => new Promise((resolve, reject) => {
    indexedDB.databases().then(([{ name }]) => { const open = indexedDB.open(name); open.onsuccess = () => { const db = open.result; const request = db.transaction([...db.objectStoreNames]).objectStore(db.objectStoreNames[0]).count(); request.onsuccess = () => { db.close(); resolve(request.result); }; }; open.onerror = reject; });
  }));
  assert.equal(await count(), 1);
  await page.close();
  await until(async () => await count() === 0, '문서 지우기', 5000);
});

test('한 번만 받을 수 있는 주소는 평소처럼 내려받습니다', { timeout: 30_000 }, async () => {
  const before = await editorTabs();
  const page = await click('[data-once="안내문.pdf"]');
  await until(async () => (await downloaded()).includes('안내문.pdf'), '내려받기', 8000);
  assert.deepEqual(await readFile(join(chrome.downloads, '안내문.pdf')), mail.files['안내문.pdf']);
  assert.equal(await editorTabs(), before);
  await page.close();
});

test('다른 형식과 꺼 둔 형식은 건드리지 않습니다', { timeout: 30_000 }, async () => {
  const before = await editorTabs();
  const zip = await click('#zip');
  await until(async () => (await downloaded()).includes('other.zip'), 'zip 내려받기', 8000);
  await chrome.worker.evaluate(() => chrome.storage.local.set({ formats: ['pdf'] }));
  const hwp = await click('[data-name="표 서식.hwp"]');
  await until(async () => (await downloaded()).includes('표 서식.hwp'), 'hwp 내려받기', 8000);
  await chrome.worker.evaluate(() => chrome.storage.local.clear());
  await sleep(300);
  assert.equal(await editorTabs(), before);
  await Promise.all([zip.close(), hwp.close()]);
});
