import { getDoc, putDoc, dropDoc } from '../page/store.js';
import { isSupported, extensionOf, safeName } from '../page/formats.js';
import { providerOf, settings, validKey, fileKey, liveKey } from '../page/mail-settings.js';
import { exchange } from '../page/team.js';
import { openZipDocsFromBytes } from './zip.js';

const hostnames = {
  daum: ['daum.net', 'kakao.com', 'daumcdn.net', 'kakaocdn.net'],
  naver: ['naver.com', 'naver.net', 'pstatic.net'],
  gmail: ['google.com', 'googleusercontent.com'],
  outlook: ['office.com', 'office365.com', 'live.com', 'outlook.com', 'office.net'],
};
export function allowedFile(url, source) {
  try {
    const address = new URL(url);
    if (address.protocol === 'blob:') return address.origin === new URL(source).origin;
    return address.protocol === 'https:' && !address.username && !address.password &&
      hostnames[providerOf(source)]?.some(host => address.hostname === host || address.hostname.endsWith('.' + host));
  } catch { return false; }
}

async function editors() {
  const view = chrome.runtime.getURL('view.html');
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['TAB'] });
  const ids = new Set(contexts.filter(c => c.documentUrl?.startsWith(view) && !c.documentUrl.includes('preview=1')).map(c => c.tabId));
  const tabs = await Promise.all([...ids].map(id => chrome.tabs.get(id).catch(() => null)));
  return tabs.filter(Boolean).sort((a,b) => b.lastAccessed - a.lastAccessed);
}
async function existing(tab) {
  return await chrome.runtime.sendMessage({type:'mail-docs', tabId:tab.id}).catch(() => null) || {};
}

async function openGroup(files, mode, source, options, readDocument) {
  const view = chrome.runtime.getURL('view.html');
  const preview = mode === 'preview';
  const tabs = preview ? [] : await editors();
  const maps = await Promise.all(tabs.map(existing));
  const best = maps.findIndex(map => files.some(file => map[file.fileId]));
  const target = best >= 0 ? tabs[best] : options.oneTab && tabs[0];
  const current = maps[best] || {};
  const ids = [], added = [], failed = [], opened = [];
  try {
    for (const file of files) {
      if (current[file.fileId]) { ids.push(current[file.fileId]); opened.push(file); continue; }
      try {
        const data = file.url ? await readDocument(file.url, file.name) : await readNative(file, source,mode);
        const id = await putDoc({ name:data.name, bytes:data.bytes, origin:new URL(source.url).hostname,
          sourceTabId:source.id, sourceUrl:source.url, sourceTitle:source.title || '',
          mailKey:file.mailKey, fileId:file.fileId, preview });
        ids.push(id); added.push(id); opened.push(file);
      } catch { failed.push(file.name); }
    }
    if (!ids.length) throw new Error('문서를 읽지 못했습니다. 원래 내려받기를 이용하세요.');
    const split = mode === 'pair' && ids.length === 2;
    if (target) {
      const result = await chrome.runtime.sendMessage({type:'mail-show',tabId:target.id,ids,split,sourceTabId:source.id});
      if (!result) throw new Error('편집기 탭을 다시 열어 주세요.');
      await chrome.tabs.update(target.id,{active:true});
      await chrome.windows.update(target.windowId,{focused:true});
    } else {
      const params = new URLSearchParams(ids.map(id => ['doc',id]));
      if (split) params.set('pair','1');
      if (preview) params.set('preview','1');
      const url = view + '?' + params;
      if (preview) await chrome.windows.create({url,type:'popup',width:880,height:760,focused:true});
      else await chrome.tabs.create({url});
    }
    if (options.fileHistory) {
      const keys = opened.filter(file=>file.mailKey).map(file => fileKey(file.fileId));
      const prior = await chrome.storage.local.get(keys);
      const updates = {};
      for (const key of keys) if (!prior[key]) updates[key] = {kind:'opened',at:Date.now()};
      await chrome.storage.local.set(updates);
    }
    return {ok:true,failed};
  } catch (error) {
    for (const id of added) if (!(await getDoc(id))?.tabId) await dropDoc(id);
    throw error;
  }
}

// 파일 주소가 없는 웹메일은 사용자가 누른 원래 다운로드와 파일명·출처가 일치할 때만 이어받습니다.
const requests = new Map();
function readNative(file,source,mode) {
  return new Promise((resolve,reject) => {
    const token = crypto.randomUUID();
    const timer = setTimeout(() => finish(null),12000);
    function finish(read) {
      clearTimeout(timer);
      requests.delete(token);
      if (read) resolve(read);
      else reject(new Error('웹메일의 내려받기를 확인하지 못했습니다.'));
    }
    requests.set(token,{file,source,mode,until:Date.now()+12000,finish});
    chrome.tabs.sendMessage(source.id,{type:'mail-trigger',fileId:file.fileId},{frameId:0})
      .then(ok=>{ if(!ok) finish(null); },()=>finish(null));
  });
}
export function consumeRequest(item, name) {
  const now = Date.now();
  for (const [token, job] of requests) {
    if (job.until < now) { requests.delete(token); continue; }
    const address = item.finalUrl || item.url;
    const origin = new URL(job.source.url).origin;
    const ref = item.referrer || '';
    if (job.file.name === name && allowedFile(address,job.source.url) &&
        (ref.startsWith(origin + '/') || address.startsWith('blob:' + origin + '/'))) {
      requests.delete(token);
      return job;
    }
  }
  return null;
}
let queue = Promise.resolve();
export function openMail(files, mode, source, options, readDocument) {
  const result = queue.then(() => openGroup(files, mode, source, options, readDocument));
  queue = result.catch(() => {});
  return result;
}
export async function handleMail(message, sender, readDocument, readZipBytes) {
  const source = sender.tab;
  const provider = providerOf(sender.url);
  const options = await settings();
  if (!source || sender.frameId !== 0 || !provider || provider !== providerOf(source.url) || !options.providers.includes(provider)) {
    throw new Error('허용된 메일 화면이 아닙니다.');
  }
  if (message.type === 'mail-team') {
    if (!options.replies) throw new Error('답변 표시를 켜 주세요.');
    return {ok:true,records:await exchange(message)};
  }
  if (message.type === 'mail-live') {
    const values = await chrome.storage.session.get(null);
    return {ok:true,editing:Object.entries(values).filter(([k]) => k.startsWith(liveKey(''))).map(([,v]) => v.fileId)};
  }
  const { files, mode } = message;
  if (!options.mailButtons || !Array.isArray(files) || !files.length || files.length > 100 ||
    !['open','pair','preview','download','zip-open'].includes(mode) || (mode === 'pair' && files.length !== 2) ||
    (['preview','download','zip-open'].includes(mode) && files.length !== 1)) throw new Error('선택한 파일을 확인하세요.');
  const zipMode = mode === 'zip-open' || (mode === 'download' && extensionOf(files[0]?.name) === 'zip');
  for (const file of files) {
    const ext = extensionOf(file.name);
    const okFormat = zipMode ? ext === 'zip' : (isSupported(file.name) && options.formats.includes(ext));
    if (!okFormat || file.name !== safeName(file.name) ||
        !validKey(file.fileId) || (file.mailKey && !validKey(file.mailKey)) || file.read ||
        (file.url && !allowedFile(file.url,source.url))) throw new Error('이 첨부는 메일의 내려받기를 이용하세요.');
  }
  if (mode === 'download') {
    const [file] = files;
    if (file.url) await chrome.downloads.download({url:file.url,filename:file.name,conflictAction:'uniquify'});
    else await readNative(file,source,mode);
    return {ok:true};
  }
  if (mode === 'zip-open') {
    const [file] = files;
    const data = file.url ? await readZipBytes(file.url, file.name) : await readNative(file, source, mode);
    const res = await openZipDocsFromBytes({
      name: data.name,
      bytes: data.bytes,
      origin: new URL(source.url).hostname,
      sourceTab: source,
      mailKey: file.mailKey || '',
      allowedFormats: options.formats,
    });
    return { ok: true, count: res.count || 0, extractedFiles: res.extractedFiles || 0, needPassword: Boolean(res.needPassword), truncated: res.truncated || 0, message: res.message || '' };
  }
  return openMail(files,mode,source,options,readDocument);
}
