import { createServer } from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { documents } from './documents.mjs';

const chrome = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
export const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
export async function until(check, label, timeout = 12_000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try { const value = await check(); if (value) return value; } catch (error) { last = error; }
    await sleep(150);
  }
  throw new Error(`${label}: 시간이 지났습니다. ${last?.message ?? ''}`);
}

/** 로그인 쿠키가 있어야 첨부를 주는 가짜 메일 사이트입니다. */
export async function startMail() {
  const files = await documents();
  const used = new Set();
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/mail') {
      const links = Object.keys(files).map((name) => `<a data-name="${name}" href="/file?n=${encodeURIComponent(name)}">${name}</a><button data-blob="${name}">${name}</button><a data-once="${name}" href="/once?n=${encodeURIComponent(name)}">한 번</a>`).join('<br>');
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'set-cookie': 'login=yes; Path=/' });
      response.end(`<!doctype html><title>메일</title>${links}<a id="zip" href="/other.zip">zip</a><script>
        document.querySelectorAll('[data-blob]').forEach((b) => b.onclick = async () => {
          const blob = await (await fetch('/file?n=' + encodeURIComponent(b.dataset.blob))).blob();
          const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: b.dataset.blob }); a.click();
        });</script>`);
      return;
    }
    const name = url.searchParams.get('n');
    const once = url.pathname === '/once';
    if (!/login=yes/.test(request.headers.cookie ?? '') || (once && used.has(name))) { response.writeHead(200, { 'content-type': 'text/html' }); response.end('<h1>login</h1>'); return; }
    if (once) used.add(name);
    const body = url.pathname === '/other.zip' ? Buffer.from('PK\u0003\u0004zip') : files[name];
    if (!body) { response.writeHead(404); response.end(); return; }
    response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': body.length, 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name ?? 'other.zip')}` });
    response.end(body);
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  return { files, url: `http://127.0.0.1:${server.address().port}/mail`, close: () => { server.closeAllConnections(); server.close(); } };
}

export async function startBrowser() {
  const profile = await mkdtemp(join(tmpdir(), 'iljallab-ext-'));
  const downloads = join(profile, 'downloads');
  // CDP로 받는 폴더를 정하면 크롬이 확장프로그램의 다운로드 이벤트를 건너뜁니다. 프로필 설정으로 정합니다.
  await mkdir(join(profile, 'Default'), { recursive: true });
  await mkdir(downloads);
  await writeFile(join(profile, 'Default', 'Preferences'), JSON.stringify({ download: { default_directory: downloads, prompt_for_download: false } }));
  const browser = await puppeteer.launch({
    executablePath: chrome, headless: process.env.HEADED !== '1', pipe: true, userDataDir: profile,
    enableExtensions: [fileURLToPath(new URL('../../dist', import.meta.url))],
    defaultViewport: { width: 1360, height: 860 }, args: ['--no-first-run', '--lang=ko'],
  });
  const worker = await (await browser.waitForTarget((target) => target.type() === 'service_worker' && target.url().endsWith('background.js'))).worker();
  // 새 프로필에서는 서비스 워커 대상이 먼저 나타나고 내려받기 리스너는 뒤늦게 등록될 수 있습니다.
  await until(() => worker.evaluate(() => chrome.downloads.onDeterminingFilename.hasListeners()), '확장프로그램 초기화');
  return { browser, downloads, worker, id: new URL(worker.url()).hostname, async close() { await browser.close(); await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }).catch(() => {}); } };
}

/** 첨부를 누르고 편집기 탭이 뜰 때까지 기다립니다. */
export async function openAttachment(browser, mailUrl, selector, name, log = []) {
  const mail = await browser.newPage();
  await mail.goto(mailUrl);
  await mail.evaluate((query) => document.querySelector(query).click(), selector);
  const page = await until(async () => {
    for (const candidate of await browser.pages()) if (candidate.url().includes('view.html?doc=') && await candidate.evaluate(() => document.querySelector('.tab.active .title')?.textContent) === name) return candidate;
    return null;
  }, `${name} 탭`);
  page.on('console', (message) => log.push(`${message.type()} ${message.text()}`));
  page.on('pageerror', (error) => log.push(`pageerror ${error.message}`));
  await mail.close();
  return page;
}

/** 지금 쓰는 문서의 화면(doc.html)입니다. */
export const docOf = (page) => until(async () => {
  const id = await page.evaluate(() => JSON.parse(sessionStorage.getItem('layout'))?.active);
  const frame = page.frames().find((item) => item.url().includes(`doc.html?doc=${id}`));
  return await frame?.evaluate(() => Boolean(document.getElementById('name')?.textContent)) ? frame : null;
}, '문서 화면');

/** 파일 고르기 창은 자동으로 누를 수 없어, 같은 형식의 진짜 파일 핸들(OPFS)을 돌려주게 합니다. 인쇄 창도 내용만 남깁니다. */
export async function fakePickers(page) {
  await (await docOf(page)).evaluate(() => {
    window.picks = [];
    window.showSaveFilePicker = async (options) => { window.picks.push(options); return (await navigator.storage.getDirectory()).getFileHandle(options.suggestedName, { create: true }); };
    window.prints = [];
    new MutationObserver((records) => {
      for (const frame of records.flatMap((record) => [...record.addedNodes])) {
        if (frame.className === 'print-frame') frame.addEventListener('load', () => { frame.contentWindow.print = () => window.prints.push({ title: window.parent.document.title, images: [...frame.contentDocument.images].map((image) => image.naturalWidth), text: frame.contentDocument.body.innerText, html: frame.contentDocument.body.innerHTML.length }); }, { once: true });
      }
    }).observe(document.body, { childList: true });
  });
}
export const readSaved = async (page, name) => Buffer.from(await page.evaluate(async (file) => {
  const bytes = new Uint8Array(await (await (await (await navigator.storage.getDirectory()).getFileHandle(file)).getFile()).arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
}, name), 'base64');
export const statusIs = (page, text, label = text) => until(async () => (await docOf(page)).evaluate((want) => document.getElementById('status').textContent === want, text), `상태 '${label}'`);
export async function frameOf(page, part) { return until(async () => {
  const inside = (frame) => frame.childFrames().flatMap((child) => [child, ...inside(child)]);
  return inside(await docOf(page)).find((frame) => frame.url().includes(part));
}, part); }
export async function shot(page, name) { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); }
export async function press(page, code, ...modifiers) {
  for (const modifier of modifiers) await page.keyboard.down(modifier);
  await page.keyboard.press(code);
  for (const modifier of modifiers.reverse()) await page.keyboard.up(modifier);
}
/** 편집기 안에서 보이는 단추를 글자로 찾아 진짜 마우스로 누릅니다. */
export async function clickText(frame, text) {
  const handle = await until(async () => {
    const found = await frame.evaluateHandle((want) => [...document.querySelectorAll('button, [role="button"]')].find((b) => (b.textContent.trim() === want || b.getAttribute('aria-label') === want) && b.getClientRects().length && !b.disabled), text);
    return found.asElement();
  }, `단추 '${text}'`, 8000);
  await handle.click();
}
export const printed = (page) => until(async () => (await docOf(page)).evaluate(() => window.prints[0]), '인쇄 창', 15_000);
