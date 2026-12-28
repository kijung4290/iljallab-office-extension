import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import JSZip from 'jszip';
import { startBrowser, until } from './helpers/browser.mjs';
import { makePdf } from './helpers/documents.mjs';
import { extractOfficeDocs, isRisky, safePath, ZipError } from '../src/zip/zip.js';

let chrome;
before(async () => { chrome = await startBrowser(); });
after(async () => { await chrome?.close(); });

async function buildSampleZip(entries) {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(entries)) zip.file(name, content);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

test('ZIP 엔진은 경로 이탈·실행 파일을 거르고 지원 문서만 안전하게 꺼냅니다', async () => {
  assert.throws(() => safePath('../outside.pdf'), ZipError);
  assert.equal(isRisky('setup.exe', 'setup.exe'), true);
  assert.equal(isRisky('안내\u202Egpj.exe', '안내_gpj.exe'), true);
  assert.equal(isRisky('신청서.hwpx', '신청서.hwpx'), false);

  const pdf = await makePdf();
  const bytes = await buildSampleZip({
    '폴더/안내문.pdf': pdf,
    '폴더/메모.txt': 'hello',
    '폴더/설치.exe': 'MZfake',
  });
  const res = await extractOfficeDocs(new Blob([bytes], { type: 'application/zip' }));
  assert.equal(res.docs.length, 1);
  assert.equal(res.docs[0].name, '안내문.pdf');
  assert.equal(res.totalFiles, 3);
});

test('메일의 ZIP 첨부 옆 압축 풀고 열기를 누르면 다운로드 폴더에 안전하게 압축을 풀고 내부 문서 2개를 나란히 엽니다', { timeout: 60_000 }, async () => {
  const pdf = await makePdf();
  const zipBytes = await buildSampleZip({
    '안내문.pdf': pdf,
    '서식.pdf': pdf,
    '참고.txt': 'text only',
    '위험.exe': 'MZfake',
  });
  const zipBase64 = Buffer.from(zipBytes).toString('base64');

  const mailHtml = `<!doctype html><html lang="ko"><meta charset="utf-8">
  <header data-account-email="office@example.org">복지관 공용메일</header>
  <main class="mail_view" data-mail-id="zip-req-01">
    <h2>서식 묶음 전달</h2>
    <ul class="list_attach">
      <li><a href="/download/bundle.zip" download="서식모음.zip">서식모음.zip</a></li>
    </ul>
  </main></html>`;

  const page = await chrome.browser.newPage();
  await page.setRequestInterception(true);
  page.on('request', (req) => (req.resourceType() === 'document'
    ? req.respond({ body: mailHtml, contentType: 'text/html; charset=utf-8' })
    : req.abort()));

  await chrome.worker.evaluate((base) => {
    globalThis.oldZipFetch = globalThis.fetch;
    globalThis.fetch = async (url) => String(url).startsWith('https://mail.daum.net/download/bundle.zip')
      ? new Response(Uint8Array.from(atob(base), (c) => c.charCodeAt(0)))
      : globalThis.oldZipFetch(url);
  }, zipBase64);

  try {
    await page.goto('https://mail.daum.net/top/INBOX/zip-req-01');
    await until(() => page.evaluate(() => Boolean(document.querySelector('[data-office="zip"]'))), 'ZIP 버튼 표시');
    const zipBtn = await page.evaluateHandle(() =>
      document.querySelector('[data-office="zip"]').shadowRoot.querySelector('button.primary'));
    assert.equal(await zipBtn.evaluate((b) => b.textContent), '압축 풀고 열기');
    await zipBtn.click();

    const editor = await until(
      async () => (await chrome.browser.pages()).find((p) => p.url().includes('view.html?doc=')),
      'ZIP 편집기 탭',
    );
    await until(() => editor.evaluate(() => document.querySelectorAll('.tab').length === 2), 'ZIP 내부 문서 2개 탭');
    await until(() => editor.evaluate(() => document.querySelectorAll('.panes iframe.shown').length === 2), '2개 문서 나란히 보기');
    assert.equal(await editor.$eval('#reply-mail', (el) => !el.hidden), true);

    // 다운로드 폴더에도 실행 파일을 제외하고 원래 이름으로 압축이 풀렸는지 확인합니다.
    const extractedDir = join(chrome.downloads, '서식모음');
    const extractedFiles = await until(async () => {
      try {
        const list = (await readdir(extractedDir)).sort();
        return list.length === 3 ? list : null;
      } catch { return null; }
    }, '다운로드 폴더 압축 해제', 10_000);
    assert.deepEqual(extractedFiles, ['서식.pdf', '안내문.pdf', '참고.txt']);
    assert.equal(await readFile(join(extractedDir, '참고.txt'), 'utf8'), 'text only');

    await editor.close();
  } finally {
    await chrome.worker.evaluate(() => { if (globalThis.oldZipFetch) globalThis.fetch = globalThis.oldZipFetch; });
    await page.close();
  }
});

test('팝업 ZIP 풀기 탭에서 일시 중지, 선택 풀기 카드, 문서 바로 열기 버튼이 동작합니다', { timeout: 30_000 }, async () => {
  await chrome.worker.evaluate(() => chrome.storage.local.set({
    zipHistory: [{
      id: 'wait-1',
      name: '공문묶음.zip',
      path: 'C:\\fake\\공문묶음.zip',
      archiveId: 99,
      inspected: true,
      files: 2,
      bytes: 12345,
      names: ['공문.pdf', '실행.exe'],
      risky: ['실행.exe'],
      riskyCount: 1,
      riskyPaths: ['실행.exe'],
      docPaths: ['공문.pdf'],
      docCount: 1,
      locked: false,
      time: Date.now(),
    }],
  }));

  const page = await chrome.browser.newPage();
  await page.setViewport({ width: 400, height: 640 });
  await page.goto(`chrome-extension://${chrome.id}/popup.html#zip`);
  await until(() => page.evaluate(() => document.querySelectorAll('#zip-waiting li.zip-card').length === 1), '대기 카드 표시');

  const cardText = await page.$eval('#zip-waiting li.zip-card', (el) => el.innerText);
  assert.match(cardText, /문서 바로 열기 \(1개\)/);
  assert.match(cardText, /안전한 파일만 풀기 \(1개\)/);

  // '안전한 것만' 클릭 시 실행.exe 체크 해제 확인
  await page.evaluate(() => {
    [...document.querySelectorAll('#zip-waiting button.link-button')].find((b) => b.textContent === '안전한 것만').click();
  });
  const checked = await page.$$eval('#zip-waiting .zip-pick-row input', (inputs) => inputs.filter((i) => i.checked).map((i) => i.value));
  assert.deepEqual(checked, ['공문.pdf']);

  // 10분 일시 중지 클릭
  await page.evaluate(() => {
    [...document.querySelectorAll('#zip-pause-bar button')].find((b) => b.textContent === '10분').click();
  });
  await until(() => page.evaluate(() => document.querySelector('#zip-pause-bar')?.innerText.includes('지금 켜기')), '일시 중지 전환');

  // '풀지 않기' 클릭 시 대기 카드 제거
  await page.evaluate(() => {
    [...document.querySelectorAll('#zip-waiting button')].find((b) => b.textContent === '풀지 않기').click();
  });
  await until(() => page.evaluate(() => document.querySelectorAll('#zip-waiting li.zip-card').length === 0), '대기 카드 제거');

  await chrome.worker.evaluate(() => chrome.storage.local.clear());
  await page.close();
});

test('편집기에 ZIP 파일을 직접 열어도 내부 PDF 문서를 탭으로 엽니다', { timeout: 30_000 }, async () => {
  const pdf = await makePdf();
  const zipBytes = await buildSampleZip({ '직접열기.pdf': pdf });
  const zipBase64 = Buffer.from(zipBytes).toString('base64');

  const page = await chrome.browser.newPage();
  await page.goto(`chrome-extension://${chrome.id}/view.html`);
  await page.evaluate(async (base) => {
    const bytes = Uint8Array.from(atob(base), (c) => c.charCodeAt(0));
    const file = new File([bytes], '묶음.zip', { type: 'application/zip' });
    await window.workspace.openFiles([file]);
  }, zipBase64);
  await until(() => page.evaluate(() => document.querySelector('.tab .title')?.textContent === '직접열기.pdf'), '편집기 ZIP 열기');
  await page.close();
});
