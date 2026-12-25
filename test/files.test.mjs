// 내 컴퓨터의 파일을 고치는 길, 저장 취소, 시작 화면과 팝업을 봅니다.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { docOf, frameOf, openAttachment, press, readSaved, shot, sleep, startBrowser, startMail, statusIs, until } from './helpers/browser.mjs';

let mail; let chrome;
before(async () => { [mail, chrome] = await Promise.all([startMail(), startBrowser()]); });
after(async () => { await chrome?.close(); mail?.close(); });
const url = (path) => `chrome-extension://${chrome.id}/${path}`;
async function editHwp(page) {
  const studio = await frameOf(page, '/studio/');
  await until(() => studio.evaluate(() => /페이지 \(/.test(document.body.innerText)), '문서 표시');
  await page.mouse.click(700, 500);
  await press(page, 'Home', 'Control');
  await page.keyboard.type('LOCAL ');
  await statusIs(page, '저장 안 됨');
}

test('내 컴퓨터의 HWP는 같은 파일에 저장하고 원본을 따로 남깁니다', { timeout: 40_000 }, async () => {
  const page = await chrome.browser.newPage();
  await page.goto(url('view.html'));
  await shot(page, 'start');
  const start = await until(() => page.frames().find((frame) => frame.url().includes('doc.html')), '시작 화면');
  await start.waitForSelector('body[data-state="start"]');
  await start.evaluate(async (base64) => {
    const handle = await (await navigator.storage.getDirectory()).getFileHandle('내 문서.hwp', { create: true });
    const stream = await handle.createWritable();
    await stream.write(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
    await stream.close();
    window.showOpenFilePicker = async () => [handle];
  }, mail.files['표 서식.hwp'].toString('base64'));
  await start.click('main [data-command="open"]');
  await until(() => page.url().includes('doc='), '문서 열기');
  await until(async () => (await docOf(page)).evaluate(() => document.getElementById('name').textContent === '내 문서.hwp'), '이름');
  await editHwp(page);
  await press(page, 'KeyS', 'Control');
  await statusIs(page, '저장됨');
  assert.notDeepEqual(await readSaved(page, '내 문서.hwp'), mail.files['표 서식.hwp']);
  await until(async () => (await readdir(chrome.downloads)).includes('내 문서 (원본).hwp'), '원본 보관');
  await until(async () => (await readFile(join(chrome.downloads, '내 문서 (원본).hwp'))).equals(mail.files['표 서식.hwp']), '원본 내용');
});

test('저장 위치 고르기를 취소하면 한 번만 묻고 고친 내용을 지킵니다', { timeout: 40_000 }, async () => {
  const page = await openAttachment(chrome.browser, mail.url, '[data-name="표 서식.hwp"]', '표 서식.hwp');
  await page.bringToFront();
  const doc = await docOf(page);
  await doc.evaluate(() => { window.asked = 0; window.showSaveFilePicker = async () => { window.asked += 1; throw new DOMException('취소', 'AbortError'); }; });
  await editHwp(page);
  await press(page, 'KeyS', 'Control');
  await until(() => doc.evaluate(() => window.asked === 1), '저장 창');
  await sleep(1500);
  await shot(page, 'cancel');
  assert.deepEqual(await doc.evaluate(() => [window.asked, document.getElementById('status').textContent, window.parent.document.title]), [1, '저장 안 됨', '● 표 서식.hwp']);
});

test('팝업에서 형식을 끄면 설정이 남습니다', { timeout: 20_000 }, async () => {
  const page = await chrome.browser.newPage();
  await page.setViewport({ width: 300, height: 380 });
  await page.goto(url('popup.html'));
  await until(() => page.evaluate(() => document.querySelector('[value="pdf"]').checked), '설정');
  await shot(page, 'popup');
  await page.click('[value="pdf"]');
  await page.reload();
  await until(() => page.evaluate(() => document.querySelector('[value="hwp"]').checked && !document.querySelector('[value="pdf"]').checked), '저장된 설정');
});
