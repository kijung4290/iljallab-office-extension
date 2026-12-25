import { clearDocs, dropDocsOfTab, putDoc } from '../page/store.js';
import { EXTENSIONS, extensionOf, isSupported, matchesFormat, nameFromResponse, safeName } from '../page/formats.js';

const DEFAULTS = { openDownloads: true, formats: EXTENSIONS, oneTab: true };
const settings = () => chrome.storage.local.get(DEFAULTS);
const viewUrl = (query) => chrome.runtime.getURL(`view.html?${new URLSearchParams(query)}`);

function siteOf(url) {
  try { return new URL(String(url).replace(/^blob:/, '')).hostname; } catch { return ''; }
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
    if (found) return new Uint8Array(await (await fetch(found)).arrayBuffer());
  }
  throw new Error('페이지에서 파일을 읽지 못했습니다.');
}

/** 로그인한 상태 그대로 파일을 다시 받아 형식을 확인합니다. */
async function readDocument(url, suggestedName = '') {
  let bytes;
  let name = safeName(suggestedName);
  if (url.startsWith('blob:')) bytes = await readPageBlob(url);
  else {
    const response = await fetch(url, { credentials: 'include' });
    if (!response.ok) throw new Error(`서버가 파일을 주지 않았습니다. (${response.status})`);
    if (!isSupported(name)) name = nameFromResponse(response.headers.get('content-disposition'), response.url);
    if (!isSupported(name) && /^application\/pdf\b/.test(response.headers.get('content-type') ?? '')) name = `${name || '문서'}.pdf`;
    // 지원하지 않는 큰 파일을 끝까지 받지 않습니다.
    if (!isSupported(name)) { await response.body?.cancel(); throw new Error('PDF, HWP, HWPX, XLSX 파일이 아닙니다.'); }
    bytes = new Uint8Array(await response.arrayBuffer());
  }
  if (!matchesFormat(bytes, extensionOf(name))) throw new Error('문서 대신 다른 내용이 왔습니다. 로그인이 풀렸거나 한 번만 받을 수 있는 주소일 수 있습니다.');
  return { name, bytes };
}

async function openDocument({ name, bytes }, origin) {
  const id = await putDoc({ name, bytes, origin });
  if ((await settings()).oneTab && await addToOpenTab(id)) return;
  await chrome.tabs.create({ url: viewUrl({ doc: id }) });
}
/** 이미 열린 편집기가 있으면 가장 최근에 쓴 곳에 문서 탭을 더합니다. */
async function addToOpenTab(id) {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['TAB'] });
  const ids = new Set(contexts.filter(({ documentUrl }) => documentUrl?.startsWith(viewUrl({}))).map(({ tabId }) => tabId));
  const tabs = (await Promise.all([...ids].map((tabId) => chrome.tabs.get(tabId).catch(() => null)))).filter(Boolean);
  const [tab] = tabs.sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
  if (!tab || !await chrome.runtime.sendMessage({ type: 'add-doc', tabId: tab.id, id }).catch(() => false)) return false;
  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
  return true;
}
async function openUrl(url, name) {
  try { await openDocument(await readDocument(url, name), siteOf(url)); } catch (error) {
    await chrome.tabs.create({ url: viewUrl({ message: `${error.message} 파일을 내려받은 뒤 이 화면에 끌어 놓으면 열 수 있습니다.` }) });
  }
}

/**
 * 사이트가 문서를 내려받게 하면 가로채서 편집기로 엽니다.
 * 이름을 정하는 동안 크롬은 다운로드를 끝내지 않습니다. 그 사이에 파일을 읽고, 읽지 못하면 원래 다운로드를 그대로 마칩니다.
 */
async function interceptDownload(item) {
  const { openDownloads, formats } = await settings();
  const name = safeName(item.filename);
  if (!openDownloads || !formats.includes(extensionOf(name))) return false;
  const url = item.finalUrl || item.url;
  if (!/^(https?|blob|data):/.test(url)) return false;
  let read;
  try { read = await readDocument(url, name); } catch (error) {
    console.info('내려받기로 넘깁니다.', error.message);
    return false;
  }
  await openDocument(read, siteOf(item.referrer || url));
  await chrome.downloads.cancel(item.id).catch(() => {});
  await chrome.downloads.erase({ id: item.id }).catch(() => {});
  return true;
}
/** 우리가 내려받는 파일의 이름입니다. 이름을 정하는 리스너가 있으면 크롬은 download()에 준 이름을 쓰지 않습니다. */
const ownNames = new Map();
chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  if (ownNames.has(item.url)) {
    suggest({ filename: ownNames.get(item.url), conflictAction: 'uniquify' });
    ownNames.delete(item.url);
    return undefined;
  }
  if (item.byExtensionId || !isSupported(item.filename)) return undefined;
  interceptDownload(item).then((opened) => { if (!opened) suggest(); }, () => suggest());
  return true;
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: 'open-link', title: '일잘랩오피스로 열기', contexts: ['link'] });
});
chrome.contextMenus.onClicked.addListener((info) => { if (info.menuItemId === 'open-link') void openUrl(info.linkUrl); });
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return undefined;
  if (message.type === 'open-url') void openUrl(message.url);
  if (message.type !== 'keep-original') return undefined;
  ownNames.set(message.url, message.name);
  chrome.downloads.download({ url: message.url, filename: message.name, conflictAction: 'uniquify' }).then(() => reply({ ok: true }), (error) => reply({ ok: false, error: error.message }));
  return true;
});

chrome.tabs.onRemoved.addListener((tabId) => void dropDocsOfTab(tabId));
chrome.runtime.onStartup.addListener(() => void clearDocs());
