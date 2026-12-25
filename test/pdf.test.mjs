import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { docOf, clickText, fakePickers, frameOf, openAttachment, press, printed, readSaved, shot, startBrowser, startMail, statusIs, until } from './helpers/browser.mjs';

let mail; let chrome;
before(async () => { [mail, chrome] = await Promise.all([startMail(), startBrowser()]); });
after(async () => { await chrome?.close(); mail?.close(); });

test('PDF에 한글을 넣어 저장합니다', { timeout: 50_000 }, async () => {
  const log = [];
  const page = await openAttachment(chrome.browser, mail.url, '[data-name="안내문.pdf"]', '안내문.pdf', log);
  await page.bringToFront();
  await fakePickers(page);
  const editor = await frameOf(page, '/editors/pdf/');
  await until(() => editor.evaluate(() => /Sample page 1/.test(document.body.innerText)), 'PDF');
  await clickText(editor, '텍스트 넣기');
  await editor.waitForSelector('.pdf-modal-textarea');
  await editor.type('.pdf-modal-textarea', '확장 시험');
  await clickText(editor, '확인');
  await editor.waitForSelector('.pdf-inserting-text');
  await page.mouse.click(500, 500);
  await statusIs(page, '저장 안 됨');
  await press(page, 'KeyS', 'Control');
  try { await statusIs(page, '저장됨'); } finally { await shot(page, 'pdf-saved'); if (process.env.SHOTS) console.log(log.filter((line) => !line.includes('position-visibility')).join('\n')); }
  const saved = await readSaved(page, '안내문.pdf');
  assert.equal((await PDFDocument.load(saved)).getPageCount(), 2);
  await page.reload();
  const again = await frameOf(page, '/editors/pdf/');
  await until(() => again.evaluate(() => /확장 시험/.test(document.body.innerText)), '저장한 글자');
  await shot(page, 'pdf-reopened');
  await fakePickers(page);
  await (await docOf(page)).click('[data-command="print"]');
  await new Promise((resolve) => { setTimeout(resolve, 1500); });
  await shot(page, 'pdf-print');
  await again.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.textContent.trim() === '인쇄').at(-1).click());
  try { assert.equal((await printed(page)).images.filter((width) => width > 500).length, 2); } finally { await shot(page, 'pdf-print2'); }
  await page.close();
});

test('PDF를 다른 이름으로 저장합니다', { timeout: 40_000 }, async () => {
  const page = await openAttachment(chrome.browser, mail.url, '[data-name="안내문.pdf"]', '안내문.pdf');
  await page.bringToFront();
  await fakePickers(page);
  const editor = await frameOf(page, '/editors/pdf/');
  await until(() => editor.evaluate(() => /Sample page 1/.test(document.body.innerText)), 'PDF');
  await (await docOf(page)).click('[data-command="save-as"]');
  await until(async () => (await PDFDocument.load(await readSaved(page, '안내문.pdf'))).getPageCount() === 2, '사본');
});
