import { allPending, clearDocs, clearPending, dropDocsOfTab, dropPending, getPending, putDoc, putPending } from '../page/store.js';
import { extensionOf, isSupported, matchesFormat, nameFromResponse, safeName } from '../page/formats.js';

import { settings, fileKey, liveKey } from '../page/mail-settings.js';
import { getLang, pick } from '../page/i18n.js';
import { handleMail, consumeRequest } from './mail.js';
import { initZipBackground, openZipDocsFromBytes } from './zip.js';
const PENDING_TTL = 15 * 60 * 1000;
const CHUNK_SIZE = 3 * 1024 * 1024;
const viewUrl = (query) => chrome.runtime.getURL(`view.html?${new URLSearchParams(query)}`);

function siteOf(url) {
  try { return new URL(String(url).replace(/^blob:/, '')).hostname; } catch { return ''; }
}
function bytesToBase64(bytes) {
  const parts = [];
  for (let i = 0; i < bytes.length; i += 0x8000) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
  }
  return btoa(parts.join(''));
}

/** 알려진 웹메일 서비스인지 분류하고 정렬 우선순위를 매깁니다. */
function classifyTab(tab) {
  const url = tab.url ?? '';
  let host = '';
  try { host = new URL(url).hostname.toLowerCase(); } catch { return { mailScore: 0, service: '' }; }
  const title = (tab.title ?? '').toLowerCase();
  const known = [
    [/mail\.naver\.com$/, '네이버 메일', 90],
    [/mail\.daum\.net$|mail\.kakao\.com$/, '다음 메일', 90],
    [/mail\.google\.com$/, 'Gmail', 90],
    [/outlook\.(live|office|office365)\.com$/, 'Outlook', 85],
    [/mail\.nate\.com$/, '네이트 메일', 85],
    [/mail\.worksmobile\.com$|mail\.naverworks\.com$/, '네이버웍스', 85],
    [/mail\.hiworks\.com$/, '하이웍스', 85],
    [/mail\.yahoo\.com$/, 'Yahoo 메일', 80],
  ];
  for (const [pattern, service, mailScore] of known) if (pattern.test(host)) return { mailScore, service };
  if (/(^|\.)(web)?mail\./.test(host) || /메일|mail|webmail|inbox|받은편지함|받은메일함/.test(`${host} ${title}`)) {
    return { mailScore: 60, service: '웹메일' };
  }
  return { mailScore: 0, service: '' };
}

/** 대기 파일을 넘겨도 되는 화면인지 봅니다. 메일 탭이 다른 사이트로 옮겨 가면 그곳에는 올리지 않습니다. */
function allowedOn(pending, url) {
  const host = siteOf(url);
  if (!host || !pending.home) return false;
  if (host === pending.home.host) return true;
  const { mailScore, service } = classifyTab({ url });
  return mailScore > 60 && service === pending.home.service;
}
/** 같은 기관의 주소인지 봅니다. 예) mail.example.co.kr과 editor.example.co.kr */
function sameSite(a, b) {
  const key = (host) => {
    const parts = host.split('.');
    if (/^[\d.]+$/.test(host) || parts.length < 3) return host;
    return parts.slice(/^(co|or|go|ac|re|ne|pe|com|org|net|gov|edu)$/.test(parts.at(-2)) && parts.at(-1).length === 2 ? -3 : -2).join('.');
  };
  return Boolean(a && b) && key(a) === key(b);
}

/** 다운로드나 첨부 열기를 시작한 원래 웹 탭을 찾습니다. */
async function findSourceTab(referrer, url, fallbackTabId = null) {
  if (fallbackTabId) {
    const exact = await chrome.tabs.get(fallbackTabId).catch(() => null);
    if (exact && /^https?:/.test(exact.url ?? '')) return exact;
  }
  const tabs = (await chrome.tabs.query({})).filter((tab) => /^https?:/.test(tab.url ?? ''));
  const byRecent = (list) => [...list].sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
  if (referrer) {
    const exact = byRecent(tabs.filter((tab) => tab.url === referrer));
    if (exact[0]) return exact[0];
    const refOrigin = (() => { try { return new URL(referrer).origin; } catch { return ''; } })();
    if (refOrigin) {
      const sameOrigin = byRecent(tabs.filter((tab) => tab.url.startsWith(refOrigin)));
      if (sameOrigin[0]) return sameOrigin[0];
    }
  }
  const urlOrigin = (() => { try { return new URL(String(url).replace(/^blob:/, '')).origin; } catch { return ''; } })();
  if (urlOrigin) {
    const sameOrigin = byRecent(tabs.filter((tab) => tab.url.startsWith(urlOrigin)));
    if (sameOrigin[0]) return sameOrigin[0];
  }
  return byRecent(tabs.filter((tab) => tab.active))[0] ?? byRecent(tabs)[0] ?? null;
}

/** 웹페이지가 만든 blob 주소는 그 페이지 안에서만 읽힙니다. 같은 사이트의 탭에서 대신 읽어 옵니다. */
async function readPageBlob(url) {
  const { origin } = new URL(url.slice('blob:'.length));
  for (const tab of await chrome.tabs.query({ url: `${origin}/*` })) {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      args: [url],
      func: async (address) => {
        try {
          const blob = await (await fetch(address)).blob();
          return await new Promise((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => resolve(null);
            reader.readAsDataURL(blob);
          });
        } catch { return null; }
      },
    }).catch(() => []);
    const found = results.find(({ result }) => result)?.result;
    if (found) return { bytes: new Uint8Array(await (await fetch(found)).arrayBuffer()), tabId: tab.id };
  }
  throw new Error('페이지에서 파일을 읽지 못했습니다.');
}

/** 로그인한 상태 그대로 파일을 다시 받아 형식을 확인합니다. */
async function readDocument(url, suggestedName = '') {
  let bytes;
  let blobTabId = null;
  let name = safeName(suggestedName);
  if (url.startsWith('blob:')) {
    ({ bytes, tabId: blobTabId } = await readPageBlob(url));
  } else {
    const response = await fetch(url, { credentials: 'include' });
    if (!response.ok) throw new Error(`서버가 파일을 주지 않았습니다. (${response.status})`);
    if (!isSupported(name)) name = nameFromResponse(response.headers.get('content-disposition'), response.url);
    if (!isSupported(name) && /^application\/pdf\b/.test(response.headers.get('content-type') ?? '')) name = `${name || '문서'}.pdf`;
    // 지원하지 않는 큰 파일을 끝까지 받지 않습니다.
    if (!isSupported(name)) { await response.body?.cancel(); throw new Error('PDF, HWP, HWPX, XLSX 파일이 아닙니다.'); }
    bytes = new Uint8Array(await response.arrayBuffer());
  }
  if (!matchesFormat(bytes, extensionOf(name))) throw new Error('문서 대신 다른 내용이 왔습니다. 로그인이 풀렸거나 한 번만 받을 수 있는 주소일 수 있습니다.');
  return { name, bytes, blobTabId };
}

/** ZIP 파일을 메모리로 읽어 헤더를 확인합니다. */
async function readZipBytes(url, suggestedName = '') {
  let bytes;
  let blobTabId = null;
  let name = safeName(suggestedName);
  if (url.startsWith('blob:')) {
    ({ bytes, tabId: blobTabId } = await readPageBlob(url));
  } else {
    const response = await fetch(url, { credentials: 'include' });
    if (!response.ok) throw new Error(`서버가 파일을 주지 않았습니다. (${response.status})`);
    if (extensionOf(name) !== 'zip') name = nameFromResponse(response.headers.get('content-disposition'), response.url);
    bytes = new Uint8Array(await response.arrayBuffer());
  }
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new Error('ZIP 파일 대신 다른 내용이 왔습니다. 로그인이 풀렸거나 한 번만 받을 수 있는 주소일 수 있습니다.');
  }
  return { name: extensionOf(name) === 'zip' ? name : `${name || '압축'}.zip`, bytes, blobTabId };
}

async function openDocsBatch(docs, origin, sourceTab = null, { mailKey = '', pair = false } = {}) {
  if (!docs.length) return;
  const ids = [];
  for (const doc of docs) {
    const id = await putDoc({
      name: doc.name,
      bytes: doc.bytes,
      origin,
      sourceTabId: sourceTab?.id ?? null,
      sourceTitle: sourceTab?.title ?? '',
      sourceUrl: sourceTab?.url ?? '',
      mailKey: mailKey || undefined,
    });
    ids.push(id);
  }
  const split = Boolean(pair && ids.length === 2);
  if ((await settings()).oneTab) {
    const contexts = await chrome.runtime.getContexts({ contextTypes: ['TAB'] });
    const tabIds = new Set(contexts.filter(({ documentUrl }) => documentUrl?.startsWith(viewUrl({})) && !documentUrl.includes('preview=1')).map(({ tabId }) => tabId));
    const tabs = (await Promise.all([...tabIds].map((tabId) => chrome.tabs.get(tabId).catch(() => null)))).filter(Boolean);
    const [tab] = tabs.sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
    if (tab && await chrome.runtime.sendMessage({ type: 'mail-show', tabId: tab.id, ids, split, sourceTabId: sourceTab?.id ?? null }).catch(() => false)) {
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
      return;
    }
  }
  const params = new URLSearchParams(ids.map((id) => ['doc', id]));
  if (split) params.set('pair', '1');
  await chrome.tabs.create({ url: `${chrome.runtime.getURL('view.html')}?${params}` });
}

async function openDocument({ name, bytes }, origin, sourceTab = null) {
  const id = await putDoc({
    name,
    bytes,
    origin,
    sourceTabId: sourceTab?.id ?? null,
    sourceTitle: sourceTab?.title ?? '',
    sourceUrl: sourceTab?.url ?? '',
  });
  if ((await settings()).oneTab && await addToOpenTab(id)) return;
  await chrome.tabs.create({ url: viewUrl({ doc: id }) });
}
/** 이미 열린 편집기가 있으면 가장 최근에 쓴 곳에 문서 탭을 더합니다. */
async function addToOpenTab(id) {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['TAB'] });
  const ids = new Set(contexts.filter(({ documentUrl }) => documentUrl?.startsWith(viewUrl({})) && !documentUrl.includes('preview=1')).map(({ tabId }) => tabId));
  const tabs = (await Promise.all([...ids].map((tabId) => chrome.tabs.get(tabId).catch(() => null)))).filter(Boolean);
  const [tab] = tabs.sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
  if (!tab || !await chrome.runtime.sendMessage({ type: 'add-doc', tabId: tab.id, id }).catch(() => false)) return false;
  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
  return true;
}
async function openUrl(url, name, sourceTab = null) {
  try {
    if (extensionOf(name || (() => { try { return new URL(url).pathname; } catch { return ''; } })()) === 'zip') {
      const read = await readZipBytes(url, name);
      const resolvedTab = sourceTab ?? await findSourceTab('', url, read.blobTabId);
      const options = await settings();
      await openZipDocsFromBytes({
        name: read.name,
        bytes: read.bytes,
        origin: siteOf(resolvedTab?.url || url),
        sourceTab: resolvedTab,
        allowedFormats: options.formats,
      });
      return;
    }
    const read = await readDocument(url, name);
    const resolvedTab = sourceTab ?? await findSourceTab('', url, read.blobTabId);
    await openDocument(read, siteOf(resolvedTab?.url || url), resolvedTab);
  } catch (error) {
    await chrome.tabs.create({ url: viewUrl({ message: `${error.message} 파일을 내려받은 뒤 이 화면에 끌어 놓으면 열 수 있습니다.` }) });
  }
}

/**
 * 사이트가 문서를 내려받게 하면 가로채서 편집기로 엽니다.
 * 이름을 정하는 동안 크롬은 다운로드를 끝내지 않습니다. 그 사이에 파일을 읽고, 읽지 못하면 원래 다운로드를 그대로 마칩니다.
 */
async function interceptDownload(item) {
  const options = await settings();
  const { openDownloads, formats } = options;
  const name = safeName(item.filename);
  const ext = extensionOf(name);
  const request = consumeRequest(item, name);
  if (request?.mode === 'download') { request.finish(true); return false; }
  if (ext === 'zip') {
    if (request?.mode !== 'zip-open') return false;
    const url = item.finalUrl || item.url;
    if (!/^(https?|blob|data):/.test(url)) { request.finish(null); return false; }
    let read;
    try { read = await readZipBytes(url, name); } catch (error) {
      request.finish(null);
      console.info('ZIP 내려받기로 넘깁니다.', error.message);
      return false;
    }
    request.finish(read);
    await chrome.downloads.cancel(item.id).catch(() => {});
    await chrome.downloads.erase({ id: item.id }).catch(() => {});
    return true;
  }
  if ((!request && !openDownloads) || !formats.includes(ext)) return false;
  const url = item.finalUrl || item.url;
  if (!/^(https?|blob|data):/.test(url)) return false;
  let read;
  try { read = await readDocument(url, name); } catch (error) {
    request?.finish(null);
    console.info('내려받기로 넘깁니다.', error.message);
    return false;
  }
  if (request) request.finish(read);
  else {
    const sourceTab = await findSourceTab(item.referrer, url, read.blobTabId);
    await openDocument(read, siteOf(item.referrer || sourceTab?.url || url), sourceTab);
  }
  await chrome.downloads.cancel(item.id).catch(() => {});
  await chrome.downloads.erase({ id: item.id }).catch(() => {});
  return true;
}
/** 우리가 내려받는 파일의 이름입니다. 이름을 정하는 리스너가 있으면 크롬은 download()에 준 이름을 쓰지 않습니다. */
const ownNames = new Map();
function registerDownloadName(url, filename) {
  ownNames.set(url, filename);
  return () => { if (ownNames.get(url) === filename) ownNames.delete(url); };
}
chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  if (ownNames.has(item.url)) {
    suggest({ filename: ownNames.get(item.url), conflictAction: 'uniquify' });
    ownNames.delete(item.url);
    return undefined;
  }
  if (item.byExtensionId || (!isSupported(item.filename) && extensionOf(item.filename) !== 'zip')) return undefined;
  interceptDownload(item).then((opened) => { if (!opened) suggest(); }, error => {
    console.warn('편집기에서 열지 못해 내려받습니다.', error.name);
    suggest();
  });
  return true;
});

// ── 메일 첨부 연동 ──────────────────────────────────────────
async function pruneExpiredPending() {
  const now = Date.now();
  for (const item of await allPending()) {
    if (now - (item.createdAt ?? 0) > PENDING_TTL) await dropPending(item.id);
  }
}

async function listAttachTabs({ sourceTabIds = [], sourceOrigins = [] } = {}) {
  const sourceIdSet = new Set(sourceTabIds.filter(Boolean));
  const sourceOriginSet = new Set(sourceOrigins.filter(Boolean));
  const tabs = (await chrome.tabs.query({})).filter((tab) => /^https?:/.test(tab.url ?? ''));
  const items = tabs.map((tab) => {
    const { mailScore, service } = classifyTab(tab);
    const origin = siteOf(tab.url);
    const isSource = sourceIdSet.has(tab.id);
    const isSameOrigin = Boolean(origin && sourceOriginSet.has(origin));
    const score = (isSource ? 1000 : 0) + (isSameOrigin ? 200 : 0) + mailScore;
    return {
      id: tab.id,
      windowId: tab.windowId,
      title: tab.title || origin || tab.url,
      url: tab.url,
      origin,
      service,
      isSource,
      isSameOrigin,
      score,
      lastAccessed: tab.lastAccessed ?? 0,
    };
  });
  items.sort((a, b) => (b.score - a.score) || (b.lastAccessed - a.lastAccessed));
  return items;
}

async function injectAttachScript(tabId, pending) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['attach.js'] });
  const filesMeta = pending.files.map((file, index) => ({ index, name: file.name, mime: file.mime, size: file.bytes.byteLength, fileId:file.fileId }));
  return chrome.tabs.sendMessage(tabId, { type: 'iljallab-attach-start', pendingId: pending.id, files: filesMeta, replyKey:pending.replyKey }, {frameId:0});
}

async function startMailAttach({ pendingId, tabId }) {
  await pruneExpiredPending();
  const pending = await getPending(pendingId);
  if (!pending) return { ok: false, error: '첨부할 파일을 찾지 못했습니다. 다시 시도해 주세요.' };
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || !/^https?:/.test(tab.url ?? '')) return { ok: false, error: '선택한 웹메일 탭을 열 수 없습니다.' };

  // 같은 탭에 이전 대기 첨부가 있으면 정리합니다.
  for (const old of await allPending()) {
    if (old.id !== pendingId && (old.tabIds ?? []).includes(tabId)) {
      await dropPending(old.id);
      await chrome.tabs.sendMessage(tabId, { type: 'iljallab-attach-clear', pendingId: old.id }).catch(() => {});
    }
  }
  const updated = { ...pending, home: { host: siteOf(tab.url), service: classifyTab(tab).service }, tabIds: [...new Set([...(pending.tabIds ?? []), tabId])] };
  await putPending(updated);

  await chrome.tabs.update(tabId, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });

  try {
    if (pending.replyKey) {
      const prepared = await chrome.tabs.sendMessage(tabId, {type:'mail-reply',key:pending.replyKey}, {frameId:0});
      if (!prepared?.ok) throw new Error(prepared?.error || '원래 메일을 다시 열어 주세요.');
    }
    const result = await injectAttachScript(tabId, updated);
    if (result?.status === 'error') return { ok: false, error: `메일에 첨부하지 못했습니다. (${result.error})` };
    if (result?.status === 'attached') await finishPending(pendingId,tabId,true);
    return { ok: true, ...result };
  } catch (error) {
    return { ok: false, error: `메일 화면에 연결하지 못했습니다. (${error.message})` };
  }
}

/**
 * 하위 프레임에서 첨부 입력칸을 찾습니다. encoded가 있으면 그 자리에 파일을 넣습니다.
 * 메일 화면에 주입되는 함수라 바깥 값을 쓸 수 없습니다.
 */
async function subframeAttach(filesMeta, encoded) {
  if (window === window.top) return { found: false };
  // 주소가 같은 프레임은 attach.js가 이미 살펴봤습니다.
  try { if (window.top.document) return { found: false }; } catch { /* 다른 주소의 프레임 */ }
  const isVisible = (el) => {
    if (!el) return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const acceptsAll = (accept) => {
    const clean = (accept ?? '').trim().toLowerCase();
    if (!clean || clean === '*/*') return true;
    const tokens = clean.split(',').map((token) => token.trim()).filter(Boolean);
    return filesMeta.every(({ name, mime }) => {
      const ext = `.${name.split('.').pop()?.toLowerCase() ?? ''}`;
      return tokens.some((token) => token === '*/*' || token === ext || (token.endsWith('/*') && mime.startsWith(token.slice(0, -1))) || token === mime);
    });
  };
  const target = [...document.querySelectorAll('input[type="file"]')].filter((input) => !input.disabled && acceptsAll(input.accept)).find((input) => {
    const label = input.id ? document.querySelector(`label[for="${CSS.escape(input.id)}"]`) : null;
    return isVisible(input) || isVisible(label) || isVisible(input.parentElement);
  });
  if (!target) return { found: false };
  if (!encoded) return { found: true, host: location.hostname };
  const files = encoded.map((base64, index) => new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], filesMeta[index].name, { type: filesMeta[index].mime }));
  const fire = (list) => {
    const transfer = new DataTransfer();
    list.forEach((file) => transfer.items.add(file));
    target.files = transfer.files;
    target.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    target.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  };
  if (target.multiple || files.length === 1) fire(files);
  else for (const file of files) { fire([file]); await new Promise((resolve) => { setTimeout(resolve, 150); }); }
  return { found: true, attached: true };
}
/**
 * 주소가 다른 iframe 안에 작성창이 있는 웹메일을 위한 길입니다.
 * 이름만 보내 자리를 먼저 찾고, 메일과 같은 기관의 프레임 하나에만 파일을 보냅니다. 광고나 상담 창에는 넣지 않습니다.
 */
async function attachInSubframes(tabId, tabHost, pendingId) {
  const pending = await getPending(pendingId);
  if (!pending || !(pending.tabIds ?? []).includes(tabId) || !allowedOn(pending, `https://${tabHost}/`)) return { ok: false, attached: false };
  const filesMeta = pending.files.map(({ name, mime }) => ({ name, mime }));
  const found = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, args: [filesMeta, null], func: subframeAttach }).catch(() => []);
  const frame = found.find(({ result }) => result?.found && sameSite(result.host, tabHost));
  if (!frame) return { ok: true, attached: false };
  const encoded = pending.files.map((file) => bytesToBase64(file.bytes));
  const [hit] = await chrome.scripting.executeScript({ target: { tabId, frameIds: [frame.frameId] }, args: [filesMeta, encoded], func: subframeAttach }).catch(() => []);
  return { ok: true, attached: Boolean(hit?.result?.attached), via: 'subframe-input' };
}

async function finishPending(pendingId, excludeTabId = null, attached = false) {
  const pending = await getPending(pendingId);
  if (!pending) return;
  if (attached && (await settings()).fileHistory) {
    const keys = pending.files.map(f => f.fileId).filter(Boolean);
    await chrome.storage.local.set(Object.fromEntries(keys.map(id => [fileKey(id), {kind:'attached',at:Date.now()}])));
  }
  await dropPending(pendingId);
  for (const tabId of pending.tabIds ?? []) {
    if (tabId !== excludeTabId) {
      await chrome.tabs.sendMessage(tabId, { type: 'iljallab-attach-clear', pendingId }).catch(() => {});
    }
  }
}

async function syncContextMenu() {
  const lang = await getLang();
  const title = pick(lang, '일잘랩오피스로 열기', 'Open with Iljallab Office');
  chrome.contextMenus.update('open-link', { title }, () => {
    if (chrome.runtime.lastError) {
      chrome.contextMenus.create({ id: 'open-link', title, contexts: ['link'] }, () => void chrome.runtime.lastError);
    }
  });
}
chrome.runtime.onInstalled.addListener(() => { void syncContextMenu(); });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.language) void syncContextMenu();
});
chrome.contextMenus.onClicked.addListener((info, tab) => { if (info.menuItemId === 'open-link') void openUrl(info.linkUrl, '', tab); });
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return undefined;
  if (['mail-files','mail-team','mail-live'].includes(message.type)) {
    handleMail(message,sender,readDocument,readZipBytes).then(reply,error => reply({ok:false,error:error.message}));
    return true;
  }
  if (message.type === 'mail-edit' && sender.url?.startsWith(chrome.runtime.getURL('view.html'))) {
    const key = liveKey(message.id);
    const task = message.dirty ? chrome.storage.session.set({[key]:{tabId:sender.tab.id,fileId:message.fileId}}) : chrome.storage.session.remove(key);
    task.then(() => reply(true));
    return true;
  }
  if (message.type === 'open-url') {
    const sourceTab = message.tabId ? { id: message.tabId, title: message.tabTitle ?? '', url: message.tabUrl ?? '' } : null;
    void openUrl(message.url, '', sourceTab);
    return undefined;
  }
  if (message.type === 'keep-original') {
    ownNames.set(message.url, message.name);
    chrome.downloads.download({ url: message.url, filename: message.name, conflictAction: 'uniquify' }).then(() => reply({ ok: true }), (error) => reply({ ok: false, error: error.message }));
    return true;
  }
  if (message.type === 'list-attach-tabs') {
    listAttachTabs(message).then((tabs) => reply({ ok: true, tabs }), (error) => reply({ ok: false, error: error.message }));
    return true;
  }
  if (message.type === 'start-mail-attach') {
    startMailAttach(message).then(reply, (error) => reply({ ok: false, error: error.message }));
    return true;
  }
  if (message.type === 'get-pending-file-chunk') {
    (async () => {
      const tabId = sender.tab?.id;
      const pending = await getPending(message.pendingId);
      if (!pending || !tabId || !(pending.tabIds ?? []).includes(tabId) || !allowedOn(pending, sender.tab.url)) return { ok: false, error: '권한이 없거나 만료되었습니다.' };
      const file = pending.files[message.index];
      if (!file) return { ok: false, error: '파일을 찾을 수 없습니다.' };
      const bytes = file.bytes instanceof Uint8Array ? file.bytes : new Uint8Array(file.bytes);
      const offset = message.offset ?? 0;
      const slice = bytes.subarray(offset, offset + CHUNK_SIZE);
      return {
        ok: true,
        name: file.name,
        mime: file.mime,
        totalSize: bytes.byteLength,
        nextOffset: offset + slice.byteLength,
        done: offset + slice.byteLength >= bytes.byteLength,
        base64: bytesToBase64(slice),
      };
    })().then(reply, (error) => reply({ ok: false, error: error.message }));
    return true;
  }
  if (message.type === 'attach-in-subframes') {
    const tabId = sender.tab?.id;
    if (!tabId) { reply({ ok: false, attached: false }); return undefined; }
    attachInSubframes(tabId, siteOf(sender.tab.url), message.pendingId).then(reply, (error) => reply({ ok: false, attached: false, error: error.message }));
    return true;
  }
  if (message.type === 'finish-pending-attach') {
    finishPending(message.pendingId, sender.tab?.id ?? null, message.attached).then(() => reply({ ok: true }), (error) => reply({ ok: false, error: error.message }));
    return true;
  }
  if (message.type === 'download-pending-files') {
    (async () => {
      const tabId = sender.tab?.id;
      const pending = await getPending(message.pendingId);
      if (!pending || !tabId || !(pending.tabIds ?? []).includes(tabId)) return { ok: false, error: '파일이 만료되었습니다.' };
      for (const file of pending.files) {
        const bytes = file.bytes instanceof Uint8Array ? file.bytes : new Uint8Array(file.bytes);
        const dataUrl = `data:application/octet-stream;base64,${bytesToBase64(bytes)}`;
        ownNames.set(dataUrl, file.name);
        setTimeout(() => ownNames.delete(dataUrl), 60_000);
        await chrome.downloads.download({ url: dataUrl, filename: file.name, conflictAction: 'uniquify' });
      }
      return { ok: true };
    })().then(reply, (error) => reply({ ok: false, error: error.message }));
    return true;
  }
  return undefined;
});

// 답장/메일쓰기를 새 탭(또는 팝업)으로 열었을 때도 대기 첨부를 이어받습니다.
chrome.tabs.onCreated.addListener((tab) => {
  if (!tab.openerTabId) return;
  void (async () => {
    await pruneExpiredPending();
    for (const pending of await allPending()) {
      if (!pending.replyKey && (pending.tabIds ?? []).includes(tab.openerTabId) && !(pending.tabIds ?? []).includes(tab.id)) {
        await putPending({ ...pending, tabIds: [...pending.tabIds, tab.id] });
      }
    }
  })();
});

// 답장/쓰기 화면으로 페이지가 이동해도 대기 첨부를 자동으로 이어갑니다.
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete' || !/^https?:/.test(tab.url ?? '')) return;
  void (async () => {
    await pruneExpiredPending();
    for (const pending of await allPending()) {
      if (!(pending.tabIds ?? []).includes(tabId) || !allowedOn(pending, tab.url)) continue;
      const result = await injectAttachScript(tabId, pending).catch(() => null);
      if (result?.status === 'attached') await finishPending(pending.id, tabId,true);
      break;
    }
  })();
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void dropDocsOfTab(tabId);
  void chrome.storage.session.get(null).then(data => chrome.storage.session.remove(Object.keys(data).filter(key => key.startsWith(liveKey('')) && data[key]?.tabId === tabId)));
  void (async () => {
    for (const pending of await allPending()) {
      if (!(pending.tabIds ?? []).includes(tabId)) continue;
      const rest = pending.tabIds.filter((id) => id !== tabId);
      if (rest.length) await putPending({ ...pending, tabIds: rest });
      else await dropPending(pending.id);
    }
  })();
});
chrome.runtime.onStartup.addListener(() => { void clearDocs(); void clearPending(); });
initZipBackground({ openDocsBatch, registerDownloadName });
