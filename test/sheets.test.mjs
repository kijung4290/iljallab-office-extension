import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import JSZip from 'jszip';
import { docOf, clickText, fakePickers, frameOf, openAttachment, press, printed, readSaved, shot, startBrowser, startMail, statusIs, until } from './helpers/browser.mjs';

let mail; let chrome;
before(async () => { [mail, chrome] = await Promise.all([startMail(), startBrowser()]); });
after(async () => { await chrome?.close(); mail?.close(); });

test('셀을 고치면 수식이 다시 계산되고 그대로 저장됩니다', { timeout: 50_000 }, async () => {
  const page = await openAttachment(chrome.browser, mail.url, '[data-name="예산.xlsx"]', '예산.xlsx');
  await page.bringToFront();
  await fakePickers(page);
  const sheet = await frameOf(page, '/editors/sheets/');
  await until(() => sheet.evaluate(() => /모두 로드했습니다/.test(document.body.innerText)), '통합 문서');
  await page.mouse.click(150, 260);
  await page.keyboard.type('2000');
  await page.keyboard.press('Enter');
  await statusIs(page, '저장 안 됨');
  await new Promise((resolve) => { setTimeout(resolve, 2500); }); // 재계산이 화면에 나올 때까지
  await press(page, 'KeyS', 'Control');
  await statusIs(page, '저장됨');
  await shot(page, 'sheets-saved');
  const zip = await JSZip.loadAsync(await readSaved(page, '예산.xlsx'));
  const xml = await zip.file('xl/worksheets/sheet1.xml').async('string');
  assert.match(xml, /r="B1"[^>]*><v>2000<\/v>/);
  assert.match(xml, /<f>B1\*12<\/f>/);
  assert.match(xml, /간식비/);

  // 고치자마자 저장해도 엑셀이 열 때 다시 계산하도록 표시합니다.
  await page.mouse.click(150, 260);
  await page.keyboard.type('3000');
  await page.keyboard.press('Enter');
  await press(page, 'KeyS', 'Control');
  await until(async () => /<v>3000<\/v>/.test(await (await JSZip.loadAsync(await readSaved(page, '예산.xlsx'))).file('xl/worksheets/sheet1.xml').async('string')), '두 번째 저장');
  const quick = await JSZip.loadAsync(await readSaved(page, '예산.xlsx'));
  assert.match((await quick.file('xl/worksheets/sheet1.xml').async('string')), /<f>B1\*12<\/f>/);
  assert.match(await quick.file('xl/workbook.xml').async('string'), /<calcPr[^>]*fullCalcOnLoad="1"/);
  await new Promise((resolve) => { setTimeout(resolve, 3000); });
  await shot(page, 'sheets-quick');
  await (await docOf(page)).click('[data-command="print"]');
  await new Promise((resolve) => { setTimeout(resolve, 2500); });
  await shot(page, 'sheets-print');
  await clickText(sheet, '인쇄').catch((error) => console.log(error.message));
  try { assert.match((await printed(page)).text, /간식비\s+3000\s+36000/); } finally { await shot(page, 'sheets-print2'); }
});
