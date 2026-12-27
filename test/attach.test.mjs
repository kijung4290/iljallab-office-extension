// 수정한 문서를 골라 열려 있는 웹메일 작성·답장 창에 바로 첨부하는 흐름을 봅니다.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { clickText, docOf, frameOf, press, readSaved, shot, sleep, startBrowser, statusIs, until } from './helpers/browser.mjs';
import { documents } from './helpers/documents.mjs';

let server;
let baseUrl;
let files;
let chrome;

function attachCaptureScript() {
  return `<script>
    window.attached = [];
    window.wrongAttached = [];
    async function recordFiles(list, bucket) {
      for (const file of list) {
        const buf = new Uint8Array(await file.arrayBuffer());
        let text = '';
        for (let i = 0; i < buf.length; i += 32768) text += String.fromCharCode(...buf.subarray(i, i + 32768));
        bucket.push({ name: file.name, type: file.type, size: file.size, base64: btoa(text) });
      }
    }
    window.bindFileInput = (el, bucket = window.attached) => {
      el.addEventListener('change', () => void recordFiles([...el.files], bucket));
    };
  </script>`;
}

before(async () => {
  files = await documents();
  files['큰 안내문.pdf'] = Buffer.concat([files['안내문.pdf'], Buffer.from(`\n%${'가'.repeat(1_200_000)}\n`)]);
  server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const links = Object.keys(files)
      .map((name) => `<a data-name="${name}" href="/file?n=${encodeURIComponent(name)}">${name}</a>`)
      .join(' ');

    if (url.pathname === '/mail-compose') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><title>네이버 메일 - 답장 쓰기</title>
        <div class="links">${links}</div>
        <form class="mail_write_form">
          <input type="text" name="subject" placeholder="제목" value="Re: 신청서 회신">
          <input type="file" id="img-only" accept="image/*" style="display:none">
          <div class="attach-area">
            <label for="mail-files">내 PC 첨부</label>
            <input type="file" id="mail-files" multiple style="display:none">
          </div>
          <textarea name="body" style="width:400px;height:120px">수정본 보내드립니다.</textarea>
        </form>
        ${attachCaptureScript()}
        <script>
          bindFileInput(document.getElementById('mail-files'), window.attached);
          bindFileInput(document.getElementById('img-only'), window.wrongAttached);
        </script>`);
      return;
    }

    if (url.pathname === '/mail-read') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><title>다음 메일 - 받은메일함</title>
        <input type="search" placeholder="메일 검색">
        <div class="links">${links}</div>
        <button id="reply-btn" type="button">답장</button>
        <div id="compose-host"></div>
        ${attachCaptureScript()}
        <script>
          document.getElementById('reply-btn').onclick = () => {
            const host = document.getElementById('compose-host');
            host.innerHTML = '<form class="reply-box"><input type="text" placeholder="제목"><div class="file_attach"><button type="button">내 PC</button><input type="file" id="reply-file" multiple style="display:none"></div><div contenteditable="true" role="textbox" style="width:400px;height:120px;border:1px solid #ccc"></div></form>';
            bindFileInput(document.getElementById('reply-file'), window.attached);
          };
        </script>`);
      return;
    }

    if (url.pathname === '/mail-drop') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><title>Gmail - 새 메일</title>
        <div role="dialog" class="M9" style="width:520px;height:360px;border:1px solid #aaa">
          <input type="text" aria-label="제목" value="안내문 수정본">
          <div role="textbox" contenteditable="true" aria-label="메시지 본문" style="width:480px;height:200px;border:1px solid #ccc"></div>
        </div>
        ${attachCaptureScript()}
        <script>
          const dlg = document.querySelector('[role="dialog"]');
          dlg.addEventListener('dragenter', (e) => e.preventDefault());
          dlg.addEventListener('dragover', (e) => e.preventDefault());
          dlg.addEventListener('drop', (e) => {
            e.preventDefault();
            void recordFiles([...(e.dataTransfer?.files ?? [])], window.attached);
          });
        </script>`);
      return;
    }

    if (url.pathname === '/mail-nav') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><title>웹메일 - 메일 보기</title>
        <div class="links">${links}</div>
        <a id="go-reply" href="/reply-page">답장 페이지로 이동</a>`);
      return;
    }

    if (url.pathname === '/reply-page') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><title>웹메일 - 답장 쓰기</title>
        <form class="compose-page">
          <input type="text" placeholder="제목">
          <div class="attach-box"><label for="nav-file">파일 첨부</label><input type="file" id="nav-file" multiple style="display:none"></div>
          <textarea style="width:400px;height:100px"></textarea>
        </form>
        ${attachCaptureScript()}
        <script>bindFileInput(document.getElementById('nav-file'), window.attached);</script>`);
      return;
    }

    // 작성창이 다른 주소의 iframe에 있고, 남의 사이트 iframe에도 파일 입력칸이 있는 메일입니다.
    if (url.pathname === '/mail-frames') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><title>웹메일 - 쓰기</title><div class="links">${links}</div>
        <iframe src="http://ad.other.localhost:${server.address().port}/reply-page" width="600" height="250"></iframe>
        <iframe src="http://editor.example.localhost:${server.address().port}/reply-page" width="600" height="250"></iframe>`);
      return;
    }

    if (url.pathname === '/file') {
      const name = url.searchParams.get('n');
      const body = files[name];
      if (!body) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': body.length,
        'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      });
      res.end(body);
      return;
    }

    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  chrome = await startBrowser();
});

after(async () => {
  await chrome?.close();
  server?.closeAllConnections();
  server?.close();
});

async function openFromKeepMail(mailPage, name) {
  await mailPage.bringToFront();
  await mailPage.click(`[data-name="${name}"]`);
  return until(async () => {
    for (const candidate of await chrome.browser.pages()) {
      if (candidate.url().includes('view.html?doc=') && await candidate.evaluate(() => document.querySelector('.tab.active .title')?.textContent) === name) {
        return candidate;
      }
    }
    return null;
  }, `${name} 편집기 탭`);
}

async function pendingCount() {
  return chrome.worker.evaluate(() => new Promise((resolve, reject) => {
    const req = indexedDB.open('iljallab-office', 2);
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('pending')) { db.close(); resolve(0); return; }
      const countReq = db.transaction('pending').objectStore('pending').count();
      countReq.onsuccess = () => { db.close(); resolve(countReq.result); };
      countReq.onerror = reject;
    };
    req.onerror = reject;
  }));
}

async function bannerState(page) {
  return page.evaluate(() => document.getElementById('iljallab-attach-host')?.shadowRoot?.querySelector('.card')?.dataset.state ?? null);
}

test('수정한 문서와 추가 선택한 문서를 열려 있는 메일 작성창에 바로 첨부합니다', { timeout: 60_000 }, async () => {
  const mailPage = await chrome.browser.newPage();
  await mailPage.goto(`${baseUrl}/mail-compose`);

  const editorPage = await openFromKeepMail(mailPage, '신청서.hwpx');
  await openFromKeepMail(mailPage, '예산.xlsx');
  await editorPage.bringToFront();

  // 첫 번째 탭(신청서.hwpx)을 활성화하고 저장 없이 바로 수정합니다.
  await editorPage.evaluate(() => [...document.querySelectorAll('.tab')].find((t) => t.textContent.includes('신청서.hwpx')).click());
  const studio = await frameOf(editorPage, '/studio/');
  await until(() => studio.evaluate(() => /1페이지|페이지 \(/.test(document.body.innerText)), '신청서 표시');
  await editorPage.mouse.click(700, 500);
  await press(editorPage, 'Home', 'Control');
  await editorPage.keyboard.type('메일첨부시험 ');
  await statusIs(editorPage, '저장 안 됨');

  // 상단 '메일에 첨부' 버튼 클릭
  await editorPage.click('#attach-mail');
  await editorPage.waitForSelector('.attach-dialog[open]');

  // 수정한 신청서.hwpx만 기본 체크되어 있고, 원래 메일 탭이 첫 옵션인지 확인
  const initialState = await editorPage.evaluate(() => {
    const rows = [...document.querySelectorAll('.attach-file-row')].map((row) => ({
      name: row.querySelector('.attach-name').value,
      checked: row.querySelector('input[type="checkbox"]').checked,
      badge: row.querySelector('.attach-badge').textContent,
    }));
    const selectedOption = document.querySelector('.attach-select')?.selectedOptions[0]?.textContent ?? '';
    return { rows, selectedOption };
  });
  assert.equal(initialState.rows.length, 2);
  assert.equal(initialState.rows.find((r) => r.name === '신청서.hwpx')?.checked, true);
  assert.equal(initialState.rows.find((r) => r.name === '신청서.hwpx')?.badge, '수정됨');
  assert.equal(initialState.rows.find((r) => r.name === '예산.xlsx')?.checked, false);
  assert.match(initialState.selectedOption, /원래 메일/);

  // 예산.xlsx도 추가 선택하고 '_수정' 접미사를 켭니다.
  await editorPage.evaluate(() => {
    const row = [...document.querySelectorAll('.attach-file-row')].find((r) => r.querySelector('.attach-name').value === '예산.xlsx');
    row.querySelector('input[type="checkbox"]').click();
    document.querySelector('.attach-option input').click();
  });
  await shot(editorPage, 'attach-dialog');
  await clickText(editorPage, '선택한 파일 첨부 (2개)');

  // 원래 메일 탭에 2개 파일이 첨부되고, 이미지 전용 input에는 들어가지 않아야 합니다.
  const attached = await until(() => mailPage.evaluate(() => (window.attached.length === 2 ? window.attached : null)), '메일 첨부 2건', 15_000);
  assert.equal(await mailPage.evaluate(() => window.wrongAttached.length), 0);
  assert.deepEqual(attached.map((f) => f.name), ['신청서_수정.hwpx', '예산_수정.xlsx']);

  const hwpxZip = await JSZip.loadAsync(Buffer.from(attached[0].base64, 'base64'));
  assert.match(await hwpxZip.file('Contents/section0.xml').async('string'), /메일첨부시험/);
  assert.equal(await until(() => bannerState(mailPage), '완료 배너'), 'done');
  assert.equal(await until(async () => await pendingCount() === 0, '대기 정리'), true);

  await editorPage.close();
  await mailPage.close();
});

test('메일 읽기 화면이면 답장 창을 여는 순간 수정본을 자동 첨부합니다', { timeout: 60_000 }, async () => {
  const mailPage = await chrome.browser.newPage();
  await mailPage.goto(`${baseUrl}/mail-read`);

  const editorPage = await openFromKeepMail(mailPage, '표 서식.hwp');
  await editorPage.bringToFront();
  const studio = await frameOf(editorPage, '/studio/');
  await until(() => studio.evaluate(() => /페이지 \(/.test(document.body.innerText)), '표 서식 표시');
  await editorPage.mouse.click(700, 500);
  await press(editorPage, 'Home', 'Control');
  await editorPage.keyboard.type('답장자동첨부 ');
  await statusIs(editorPage, '저장 안 됨');

  await editorPage.click('#attach-mail');
  await editorPage.waitForSelector('.attach-dialog[open]');
  await clickText(editorPage, '선택한 파일 첨부 (1개)');

  // 아직 답장 창이 안 열렸으므로 대기 배너가 떠야 합니다.
  assert.equal(await until(() => bannerState(mailPage), '대기 배너'), 'waiting');
  await shot(mailPage, 'attach-waiting');

  // 사용자가 답장 버튼을 누르면 자동으로 수정본이 첨부됩니다.
  await mailPage.click('#reply-btn');
  const attached = await until(() => mailPage.evaluate(() => (window.attached.length === 1 ? window.attached : null)), '답장 자동 첨부', 15_000);
  assert.equal(attached[0].name, '표 서식.hwp');
  const raw = Buffer.from(attached[0].base64, 'base64');
  const { parse } = await import(process.env.KORDOC ?? 'kordoc');
  const parsed = await parse(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  assert.match(parsed.markdown, /답장자동첨부 표 위의 글/);

  assert.equal(await until(async () => await bannerState(mailPage) === 'done', '완료 배너 전환'), true);
  assert.equal(await until(async () => await pendingCount() === 0, '대기 정리'), true);

  await editorPage.close();
  await mailPage.close();
});

test('파일 input 없이 드롭만 지원하는 메일 작성창(Gmail 방식)에도 PDF 수정본을 첨부합니다', { timeout: 60_000 }, async () => {
  const dropMail = await chrome.browser.newPage();
  await dropMail.goto(`${baseUrl}/mail-drop`);

  const sourceMail = await chrome.browser.newPage();
  await sourceMail.goto(`${baseUrl}/mail-read`);
  const editorPage = await openFromKeepMail(sourceMail, '안내문.pdf');
  await editorPage.bringToFront();

  const pdfFrame = await frameOf(editorPage, '/editors/pdf/');
  await until(() => pdfFrame.evaluate(() => /Sample page 1/.test(document.body.innerText)), 'PDF 표시');
  await clickText(pdfFrame, '텍스트 넣기');
  await pdfFrame.waitForSelector('.pdf-modal-textarea');
  await pdfFrame.type('.pdf-modal-textarea', '드롭첨부시험');
  await clickText(pdfFrame, '확인');
  await pdfFrame.waitForSelector('.pdf-inserting-text');
  await editorPage.mouse.click(500, 500);
  await statusIs(editorPage, '저장 안 됨');

  await editorPage.click('#attach-mail');
  await editorPage.waitForSelector('.attach-dialog[open]');

  // 드롭다운에서 Gmail - 새 메일 탭을 선택합니다.
  await editorPage.evaluate(() => {
    const select = document.querySelector('.attach-select');
    const opt = [...select.options].find((o) => o.textContent.includes('Gmail - 새 메일'));
    if (opt) select.value = opt.value;
    select.dispatchEvent(new Event('change'));
  });
  await clickText(editorPage, '선택한 파일 첨부 (1개)');

  const attached = await until(() => dropMail.evaluate(() => (window.attached.length === 1 ? window.attached : null)), '드롭 첨부', 15_000);
  assert.equal(attached[0].name, '안내문.pdf');
  const savedPdf = Buffer.from(attached[0].base64, 'base64');
  assert.equal((await PDFDocument.load(savedPdf)).getPageCount(), 2);
  assert.notDeepEqual(savedPdf, files['안내문.pdf']);
  assert.equal(await until(async () => await pendingCount() === 0, '대기 정리'), true);

  await editorPage.close();
  await sourceMail.close();
  await dropMail.close();
});

test('답장 페이지로 이동해도 자동 첨부가 이어지고, 취소하면 대기 데이터를 즉시 지웁니다', { timeout: 60_000 }, async () => {
  const navMail = await chrome.browser.newPage();
  await navMail.goto(`${baseUrl}/mail-nav`);
  const editorPage = await openFromKeepMail(navMail, '예산.xlsx');
  await editorPage.bringToFront();

  const sheet = await frameOf(editorPage, '/editors/sheets/');
  await until(() => sheet.evaluate(() => /모두 로드했습니다/.test(document.body.innerText)), '시트 표시');

  // 1) 대기 상태에서 답장 페이지로 이동 → 자동 첨부
  await editorPage.click('#attach-mail');
  await editorPage.waitForSelector('.attach-dialog[open]');
  await clickText(editorPage, '선택한 파일 첨부 (1개)');
  assert.equal(await until(() => bannerState(navMail), '이동 전 대기 배너'), 'waiting');

  await Promise.all([
    navMail.waitForNavigation({ waitUntil: 'load' }),
    navMail.click('#go-reply'),
  ]);
  const attached = await until(() => navMail.evaluate(() => (window.attached?.length === 1 ? window.attached : null)), '페이지 이동 뒤 자동 첨부', 15_000);
  assert.equal(attached[0].name, '예산.xlsx');
  assert.equal(await until(async () => await pendingCount() === 0, '이동 후 대기 정리'), true);

  // 2) 대기 모드에서 취소하면 배너와 IndexedDB 대기 데이터가 즉시 사라집니다.
  await navMail.goto(`${baseUrl}/mail-nav`);
  await editorPage.bringToFront();
  await editorPage.click('#attach-mail');
  await editorPage.waitForSelector('.attach-dialog[open]');
  await clickText(editorPage, '선택한 파일 첨부 (1개)');
  assert.equal(await until(() => bannerState(navMail), '취소 테스트 대기 배너'), 'waiting');
  assert.equal(await pendingCount(), 1);

  await navMail.evaluate(() => document.getElementById('iljallab-attach-host').shadowRoot.querySelector('[data-act="cancel"]').click());
  assert.equal(await until(async () => (await bannerState(navMail)) === null, '배너 제거'), true);
  assert.equal(await until(async () => (await pendingCount()) === 0, '취소 시 대기 삭제'), true);

  await editorPage.close();
  await navMail.close();
});

async function attachActive(editorPage) {
  await editorPage.bringToFront();
  await editorPage.click('#attach-mail');
  await editorPage.waitForSelector('.attach-dialog[open]');
  await clickText(editorPage, '선택한 파일 첨부 (1개)');
}

test('첨부한 뒤에도 저장 안 됨 표시를 지키고, 내 컴퓨터의 HWP는 저장할 때 원본을 남깁니다', { timeout: 60_000 }, async () => {
  const mailPage = await chrome.browser.newPage();
  await mailPage.goto(`${baseUrl}/mail-compose`);
  const page = await chrome.browser.newPage();
  await page.goto(`chrome-extension://${chrome.id}/view.html`);
  const start = await until(() => page.frames().find((frame) => frame.url().includes('doc.html')), '시작 화면');
  await start.waitForSelector('body[data-state="start"]');
  await start.evaluate(async (base64) => {
    const handle = await (await navigator.storage.getDirectory()).getFileHandle('내 문서.hwp', { create: true });
    const stream = await handle.createWritable();
    await stream.write(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
    await stream.close();
    window.showOpenFilePicker = async () => [handle];
  }, files['표 서식.hwp'].toString('base64'));
  await start.click('main [data-command="open"]');
  await until(() => page.url().includes('doc='), '문서 열기');
  const studio = await frameOf(page, '/studio/');
  await until(() => studio.evaluate(() => /페이지 \(/.test(document.body.innerText)), '문서 표시');
  await page.mouse.click(700, 500);
  await press(page, 'Home', 'Control');
  await page.keyboard.type('첨부먼저 ');
  await statusIs(page, '저장 안 됨');

  await attachActive(page);
  await until(() => mailPage.evaluate(() => window.attached.length === 1), '첨부', 15_000);
  await statusIs(page, '메일에 첨부됨 · PC에는 저장 안 됨');
  await sleep(1000);
  assert.equal(await page.title(), '● 내 문서.hwp');
  assert.deepEqual(await readSaved(page, '내 문서.hwp'), files['표 서식.hwp']);

  await page.bringToFront();
  await press(page, 'KeyS', 'Control');
  await statusIs(page, '저장됨');
  assert.equal(await page.title(), '내 문서.hwp');
  assert.deepEqual(await readSaved(page, '내 문서.hwp'), Buffer.from(await mailPage.evaluate(() => window.attached[0].base64), 'base64'));
  await until(async () => (await readFile(join(chrome.downloads, '내 문서 (원본).hwp'))).equals(files['표 서식.hwp']), '원본 보관');

  // 저장한 뒤 다시 고쳐도 편집기가 스스로 저장합니다.
  await page.mouse.click(700, 500);
  await press(page, 'Home', 'Control');
  await page.keyboard.type('다시 ');
  await until(async () => (await docOf(page)).evaluate(() => document.getElementById('status').textContent === '저장 안 됨'), '다시 고침');
  await press(page, 'KeyS', 'Control');
  await statusIs(page, '저장됨');
  assert.equal((await readdir(chrome.downloads)).filter((name) => name.includes('(원본)')).length, 1);
  await page.close();
  await mailPage.close();
});

test('메일 탭이 다른 사이트로 옮겨 가면 첨부하지 않고, 메일로 돌아오면 한 번만 첨부합니다', { timeout: 60_000 }, async () => {
  const mailPage = await chrome.browser.newPage();
  await mailPage.goto(`${baseUrl}/mail-nav`);
  const editorPage = await openFromKeepMail(mailPage, '예산.xlsx');
  await attachActive(editorPage);
  assert.equal(await until(() => bannerState(mailPage), '대기 배너'), 'waiting');

  await mailPage.goto(`${baseUrl.replace('127.0.0.1', 'other.localhost')}/reply-page`);
  await sleep(2500);
  assert.deepEqual([await mailPage.evaluate(() => window.attached.length), await bannerState(mailPage), await pendingCount()], [0, null, 1]);

  await mailPage.goto(`${baseUrl}/reply-page`);
  await until(() => mailPage.evaluate(() => window.attached.length > 0), '돌아온 뒤 첨부', 15_000);
  // 화면 주소만 바뀌는 메일에서는 '다 읽음' 알림이 또 옵니다.
  await mailPage.evaluate(() => { history.pushState(null, '', '/reply-page?again'); });
  await sleep(1500);
  assert.equal(await mailPage.evaluate(() => window.attached.length), 1);
  assert.equal(await pendingCount(), 0);
  await editorPage.close();
  await mailPage.close();
});

test('작성창이 다른 주소의 iframe에 있으면 같은 기관의 프레임에만 첨부합니다', { timeout: 60_000 }, async () => {
  const mailPage = await chrome.browser.newPage();
  await mailPage.goto(`${baseUrl.replace('127.0.0.1', 'mail.example.localhost')}/mail-frames`);
  const editorPage = await openFromKeepMail(mailPage, '예산.xlsx');
  await attachActive(editorPage);
  const count = (host) => mailPage.frames().find((frame) => frame.url().includes(host)).evaluate(() => window.attached.map((file) => file.name));
  await until(async () => (await count('editor.example')).length === 1, 'iframe 첨부', 15_000);
  await sleep(1500);
  assert.deepEqual([await count('editor.example'), await count('ad.other')], [['예산.xlsx'], []]);
  await editorPage.close();
  await mailPage.close();
});

test('대기 배너의 PC에 저장은 큰 파일도 원래 이름으로 남깁니다', { timeout: 60_000 }, async () => {
  const mailPage = await chrome.browser.newPage();
  await mailPage.goto(`${baseUrl}/mail-nav`);
  const editorPage = await openFromKeepMail(mailPage, '큰 안내문.pdf');
  await attachActive(editorPage);
  assert.equal(await until(() => bannerState(mailPage), '대기 배너'), 'waiting');
  await mailPage.evaluate(() => document.getElementById('iljallab-attach-host').shadowRoot.querySelector('[data-act="download"]').click());
  await until(async () => (await readFile(join(chrome.downloads, '큰 안내문.pdf'))).equals(files['큰 안내문.pdf']), '내려받은 파일');
  assert.equal(await until(async () => await pendingCount() === 0, '대기 정리'), true);
  await editorPage.close();
  await mailPage.close();
});
