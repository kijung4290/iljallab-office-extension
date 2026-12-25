// 여러 문서를 탭으로 모으고 한 화면에서 보는 기능을 봅니다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { clickText, docOf, fakePickers, frameOf, openAttachment, press, readSaved, shot, startBrowser, startMail, statusIs, until } from './helpers/browser.mjs';

let mail; let chrome; let page;
before(async () => { [mail, chrome] = await Promise.all([startMail(), startBrowser()]); });
after(async () => { await chrome?.close(); mail?.close(); });
const titles = () => page.evaluate(() => [...document.querySelectorAll('.tab .title')].map((title) => title.textContent));
/** 화면에 보이는 문서의 [왼쪽, 위, 너비, 높이]입니다. */
const shown = () => page.evaluate(() => [...document.querySelectorAll('.panes iframe.shown')].map((frame) => { const box = frame.getBoundingClientRect(); return [box.left, box.top, box.width, box.height].map(Math.round); }).sort((a, b) => a[0] - b[0] || a[1] - b[1]));
const tab = (name) => page.evaluateHandle((want) => [...document.querySelectorAll('.tab')].find((item) => item.textContent.includes(want)), name);

test('메일에서 연 첨부가 열린 편집기의 탭으로 모입니다', { timeout: 50_000 }, async () => {
  page = await openAttachment(chrome.browser, mail.url, '[data-name="안내문.pdf"]', '안내문.pdf');
  const second = await openAttachment(chrome.browser, mail.url, '[data-name="표 서식.hwp"]', '표 서식.hwp');
  assert.equal(second, page);
  assert.deepEqual(await titles(), ['안내문.pdf', '표 서식.hwp']);
  assert.equal((await shown()).length, 1);
});

test('+ 단추로 다른 PDF를 탭에 더합니다', { timeout: 30_000 }, async () => {
  await page.bringToFront();
  await page.evaluate(async (base64) => {
    const handle = await (await navigator.storage.getDirectory()).getFileHandle('둘째.pdf', { create: true });
    const stream = await handle.createWritable();
    await stream.write(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
    await stream.close();
    window.showOpenFilePicker = async () => [handle];
  }, mail.files['안내문.pdf'].toString('base64'));
  await page.click('#add');
  await until(async () => (await titles()).length === 3, '탭 추가');
  const editor = await frameOf(page, '/editors/pdf/');
  await until(() => editor.evaluate(() => /Sample page 1/.test(document.body.innerText)), '둘째 PDF');
  await shot(page, 'tabs');
});

test('두 PDF를 한 화면에서 보고 한쪽만 고쳐 저장합니다', { timeout: 50_000 }, async () => {
  await (await tab('안내문.pdf')).click({ button: 'right' });
  await clickText(page, '둘째.pdf');
  const [left, right] = await until(async () => { const boxes = await shown(); return boxes.length === 2 && boxes; }, '나란히');
  assert.ok(Math.abs(left[2] - right[2]) < 3 && left[0] + left[2] < right[0], JSON.stringify([left, right]));
  // 왼쪽을 누르면 왼쪽 문서가 활성 탭이 됩니다.
  await page.mouse.click(left[0] + 400, 600);
  await until(() => page.evaluate(() => document.querySelector('.tab.active').textContent.includes('안내문')), '왼쪽 활성');
  await fakePickers(page);
  const editor = await frameOf(page, '/editors/pdf/');
  await until(() => editor.evaluate(() => /Sample page 1/.test(document.body.innerText)), '왼쪽 PDF');
  await clickText(editor, '텍스트 넣기');
  await editor.waitForSelector('.pdf-modal-textarea');
  await editor.type('.pdf-modal-textarea', '왼쪽만');
  await clickText(editor, '확인');
  await editor.waitForSelector('.pdf-inserting-text');
  await page.mouse.click(left[0] + 400, 600);
  await statusIs(page, '저장 안 됨');
  await shot(page, 'split');
  assert.deepEqual(await titles(), ['● 안내문.pdf', '표 서식.hwp', '둘째.pdf']);
  await press(page, 'KeyS', 'Control');
  await statusIs(page, '저장됨');
  assert.notDeepEqual(await readSaved(page, '안내문.pdf'), mail.files['안내문.pdf']);
  assert.deepEqual(await readSaved(page, '둘째.pdf'), mail.files['안내문.pdf']);
});

test('경계를 끌고, 다른 탭을 다녀오고, 새로고침해도 나눈 화면이 남습니다', { timeout: 40_000 }, async () => {
  const [left] = await shown();
  await page.mouse.move(left[2] + 3, 500);
  await page.mouse.down();
  await page.mouse.move(500, 500, { steps: 4 });
  await page.mouse.up();
  assert.ok(Math.abs((await shown())[0][2] - 497) < 4, JSON.stringify(await shown()));
  await (await tab('표 서식.hwp')).click();
  assert.equal((await shown()).length, 1);
  await (await tab('둘째.pdf')).click();
  assert.equal((await shown()).length, 2);
  await page.reload();
  await until(async () => (await titles()).length === 3 && (await shown()).length === 2, '새로고침');
  await docOf(page);
});

test('탭을 끌어 아래에 놓으면 위아래로 나눕니다', { timeout: 30_000 }, async () => {
  await clickText(page, '나누기 풀기');
  assert.equal((await shown()).length, 1);
  const from = await (await tab('표 서식.hwp')).boundingBox();
  await page.mouse.move(from.x + 40, from.y + 12);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, 200, { steps: 5 });
  await page.waitForSelector('.drop-zones:not([hidden])');
  await page.mouse.move(700, 760, { steps: 5 });
  await shot(page, 'drag');
  await page.mouse.up();
  const [top, bottom] = await until(async () => { const boxes = await shown(); return boxes.length === 2 && boxes; }, '위아래');
  assert.ok(top[1] + top[3] < bottom[1] && top[2] === bottom[2]);
  assert.equal(await page.evaluate(() => document.querySelector('.drop-zones').hidden), true);
});

test('고친 탭은 묻고 닫으며, 닫은 문서는 지웁니다', { timeout: 40_000 }, async () => {
  await (await tab('표 서식.hwp')).click();
  const studio = await frameOf(page, '/studio/');
  await until(() => studio.evaluate(() => /페이지 \(/.test(document.body.innerText)), '한글 문서');
  const box = (await shown())[1];
  await page.mouse.click(700, box[1] + 300);
  await page.keyboard.type('X');
  await statusIs(page, '저장 안 됨');
  const close = async () => (await (await tab('표 서식.hwp')).$('button')).click();
  await close();
  await clickText(page, '계속 고치기');
  assert.equal((await titles()).length, 3);
  await close();
  await shot(page, 'close');
  await clickText(page, '저장하지 않고 닫기');
  await until(async () => (await titles()).length === 2, '닫기');
  assert.equal((await shown()).length, 1);
});
