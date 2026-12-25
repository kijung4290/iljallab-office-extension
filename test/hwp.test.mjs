import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import JSZip from 'jszip';
import { docOf, clickText, fakePickers, frameOf, openAttachment, press, printed, readSaved, shot, startBrowser, startMail, statusIs, until } from './helpers/browser.mjs';

let mail; let chrome;
before(async () => { [mail, chrome] = await Promise.all([startMail(), startBrowser()]); });
after(async () => { await chrome?.close(); mail?.close(); });

async function openHwp(name) {
  const page = await openAttachment(chrome.browser, mail.url, `[data-name="${name}"]`, name);
  await page.bringToFront();
  await fakePickers(page);
  const studio = await frameOf(page, '/studio/');
  await until(() => studio.evaluate(() => /1페이지|페이지 \(/.test(document.body.innerText)), `${name} 표시`);
  return page;
}
async function typeAtStart(page, text) {
  await page.mouse.click(700, 500);
  await press(page, 'Home', 'Control');
  await page.keyboard.type(text);
  await statusIs(page, '저장 안 됨');
}

test('HWPX를 고쳐 Ctrl+S로 저장합니다', { timeout: 50_000 }, async () => {
  const page = await openHwp('신청서.hwpx');
  await typeAtStart(page, 'EXT-hwpx ');
  await press(page, 'KeyS', 'Control');
  await statusIs(page, '저장됨');
  await shot(page, 'hwpx-saved');
  assert.equal((await (await docOf(page)).evaluate(() => window.picks)).length, 1);
  const zip = await JSZip.loadAsync(await readSaved(page, '신청서.hwpx'));
  assert.match(await zip.file('Contents/section0.xml').async('string'), /EXT-hwpx/);
  // 두 번째 저장은 다시 묻지 않습니다.
  await typeAtStart(page, 'again ');
  await (await docOf(page)).click('[data-command="save"]');
  await statusIs(page, '저장됨');
  assert.equal((await (await docOf(page)).evaluate(() => window.picks)).length, 1);
  // 새로고침하면 저장한 내용이 열립니다.
  await page.reload();
  const studio = await frameOf(page, '/studio/');
  await until(() => studio.evaluate(() => /신청서\.hwpx/.test(document.body.innerText)), '새로고침 뒤 표시');
  assert.match(await page.evaluate(() => document.title), /^신청서\.hwpx$/);
});

test('HWP를 고쳐 저장하고 인쇄합니다', { timeout: 50_000 }, async () => {
  const page = await openHwp('표 서식.hwp');
  await typeAtStart(page, 'EXT-hwp ');
  await press(page, 'KeyS', 'Control');
  await statusIs(page, '저장됨');
  const saved = await readSaved(page, '표 서식.hwp');
  assert.equal(saved.subarray(0, 4).toString('hex'), 'd0cf11e0');
  const { parse } = await import(process.env.KORDOC ?? 'kordoc');
  const parsed = await parse(saved.buffer.slice(saved.byteOffset, saved.byteOffset + saved.length));
  assert.match(parsed.markdown, /EXT-hwp 표 위의 글/);
  await (await docOf(page)).click('[data-command="print"]');
  const editor = await frameOf(page, '/editors/hwp/index.html');
  await until(() => editor.evaluate(() => /1 \/ 1/.test(document.body.innerText)), '인쇄 미리보기');
  await clickText(editor, '인쇄…');
  try { assert.match((await printed(page)).text.replace(/\s/g, ''), /EXT-hwp표위의글/); } finally { await shot(page, 'hwp-print'); }
});
