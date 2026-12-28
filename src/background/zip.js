// 다운로드가 끝난 ZIP 파일 자동 압축 풀기 + ZIP 속 한글·엑셀·PDF 문서 바로 열기.
import { ZIP_DEFAULTS, zipSettings } from '../zip/settings.js';
import { extractOfficeDocs, WrongPassword, ZipError } from '../zip/zip.js';

const MAX_HISTORY = 10;
const MAX_WAITING = 50;
const PARALLEL = 8;
const ASKING = '저장을 취소했습니다. 크롬 설정 → 다운로드에서 "다운로드 전에 각 파일의 저장 위치 확인"을 꺼 주세요.';
const REVIEW = 'review';
const RESUME_ALARM = 'resume-auto-unzip';

let running = 0;
let historyQueue = Promise.resolve();
let jobQueue = Promise.resolve();
const settled = new Map();
/** 메일/웹에서 메모리로 읽은 암호 ZIP 임시 보관 (암호 입력 후 바로 열기용, 15분 TTL). */
const memZips = new Map();

let openDocsCallback = null;
let registerNameCallback = null;

function bytesToBase64(bytes) {
  const parts = [];
  for (let i = 0; i < bytes.length; i += 0x8000) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
  }
  return btoa(parts.join(''));
}

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function askOffscreen(message) {
  if (!(await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length) {
    await chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['BLOBS'],
      justification: '받은 ZIP 파일의 압축을 풀고 문서를 읽습니다.',
    });
  }
  return chrome.runtime.sendMessage({ target: 'offscreen', ...message });
}

function enqueue(work) {
  running += 1;
  void updateBadge();
  const job = jobQueue.then(work).finally(() => { running -= 1; return updateBadge(); });
  jobQueue = job.catch(() => {});
  return job;
}

const isStuck = (danger) => danger && !['safe', 'accepted'].includes(danger);
const isPaused = (prefs) => (prefs.zipPausedUntil || 0) > Date.now();
const acceptable = (part) => part.replace(/[~\p{Cc}\p{Cf}]/gu, '_').replace(/^[.\s]/, '_').replace(/\.(lnk|url|local|\{[^}]*\})$/i, '$&_');

async function save(url, filename) {
  let id;
  let actualTarget = filename;
  let clearName = registerNameCallback?.(url, actualTarget);
  try {
    try {
      id = await chrome.downloads.download({ url, filename: actualTarget, conflictAction: 'uniquify', saveAs: false });
    } catch (error) {
      if (!/filename/i.test(error.message)) throw error;
      clearName?.();
      actualTarget = filename.split('/').map(acceptable).join('/');
      clearName = registerNameCallback?.(url, actualTarget);
      id = await chrome.downloads.download({ url, filename: actualTarget, conflictAction: 'uniquify', saveAs: false });
    }
    const state = await new Promise((resolve) => {
      settled.set(id, resolve);
      chrome.downloads.search({ id }).then(([item]) => {
        if (!item || item.state !== 'in_progress') resolve(item?.state || 'interrupted');
        else if (isStuck(item.danger)) resolve('danger');
      });
    });
    settled.delete(id);
    const [item] = await chrome.downloads.search({ id });
    const renamed = !item?.filename.replaceAll('\\', '/').endsWith('/' + actualTarget);
    return { id, state, error: item?.error, renamed, depth: actualTarget.split('/').length };
  } finally {
    clearName?.();
  }
}

async function openDocsFromLocalZip(path, password = '', only = null) {
  const { formats } = await chrome.storage.local.get({ formats: ['pdf', 'hwp', 'hwpx', 'xlsx'] });
  const reply = await enqueue(() => askOffscreen({ cmd: 'readDocs', path, password, only, allowedFormats: formats }))
    .catch((error) => ({ ok: false, message: `문서를 읽지 못했습니다. (${error.message})` }));
  if (!reply.ok || reply.needPassword || reply.wrongPassword) return reply;
  if (!reply.docs?.length) return { ok: false, message: 'ZIP 안에 열 수 있는 문서(PDF·HWP·HWPX·XLSX)가 없습니다.' };
  const docs = reply.docs.map(({ name, bytes, base64 }) => ({
    name,
    bytes: bytes || base64ToBytes(base64),
  }));
  const origin = path.split(/[\\/]/).pop() || 'ZIP';
  await openDocsCallback?.(docs, origin, null, {});
  return { ok: true, count: docs.length };
}

async function extract(path, archiveId, prefs, allowRisky, password = '', id = crypto.randomUUID(), extra = {}) {
  const name = path.split(/[\\/]/).pop();
  const { skipRisky = false, only = null } = extra;
  let autoOpenDocs = null;
  const reply = await enqueue(async () => {
    const zip = await askOffscreen({
      cmd: 'prepare', path, allowRisky, password,
      smartFolder: prefs.zipSmartFolder !== false, skipRisky, only,
    });
    if (!zip.ok || zip.held || zip.needPassword || zip.wrongPassword) return zip;
    // ZIP을 풀면서 안의 지원 문서도 바로 열기 옵션이 켜져 있으면 미리 읽습니다.
    if (prefs.zipOpenDocs && zip.docCount > 0) {
      const { formats } = await chrome.storage.local.get({ formats: ['pdf', 'hwp', 'hwpx', 'xlsx'] });
      const read = await askOffscreen({ cmd: 'readDocs', path, password, only, allowedFormats: formats }).catch(() => null);
      if (read?.ok && read.docs?.length) autoOpenDocs = read.docs;
    }
    const hide = !zip.riskyCount || skipRisky;
    const saved = [];
    let failed = '';
    try {
      if (hide) await chrome.downloads.setUiOptions({ enabled: false }).catch(() => {});
      const items = [...zip.items];
      const work = async (limit) => {
        for (let item; limit-- > 0 && !failed && (item = items.shift());) {
          try {
            const target = zip.folder ? `${zip.folder}/${item.path}` : item.path;
            const result = await save(item.url, target);
            saved.push(result);
            if (zip.items.length > 20) chrome.action.setBadgeText({ text: Math.floor(saved.length / zip.items.length * 100) + '%' });
            if (!['complete', 'danger'].includes(result.state)) failed = result.error === 'USER_CANCELED' ? ASKING : '파일을 저장하지 못했습니다. 디스크 공간과 파일 이름을 확인해 주세요.';
          } catch (error) { failed = `파일을 저장하지 못했습니다. (${error.message})`; }
        }
      };
      await work(1);
      await Promise.all(Array.from({ length: PARALLEL }, () => work(Infinity)));
      if (failed) {
        await Promise.all(saved.map(({ id: sid, state }) => (state === 'complete' ? chrome.downloads.removeFile(sid) : chrome.downloads.cancel(sid)).catch(() => {})));
        await Promise.all(saved.map(({ id: sid }) => chrome.downloads.erase({ id: sid })));
        return { ok: false, message: failed };
      }
      const blocked = saved.filter((item) => item.state === 'danger').length;
      const done = saved.filter((item) => item.state === 'complete').sort((a, b) => a.depth - b.depth);
      await Promise.all(done.slice(1).map(({ id: sid }) => chrome.downloads.erase({ id: sid })));
      const renamed = done.filter((item) => item.renamed).length;
      let kept = false;
      if (prefs.zipRemove) {
        kept = blocked > 0 || renamed > 0 || zip.skipped > 0
          || !await chrome.downloads.removeFile(archiveId).then(() => true, () => false);
      }
      return { ok: true, files: done.length, partial: zip.skipped > 0, blocked, renamed, kept, showId: done[0]?.id, docCount: zip.docCount || 0 };
    } finally {
      if (hide) await chrome.downloads.setUiOptions({ enabled: true }).catch(() => {});
      await askOffscreen({ cmd: 'release' });
    }
  }).catch((error) => ({ ok: false, message: `압축을 풀지 못했습니다. (${error.message})` }));

  const entry = { id, name, time: Date.now(), path: '', risky: [] };
  if (reply.held || reply.needPassword || reply.wrongPassword) {
    await addHistory({
      ...entry, path, archiveId, inspected: true,
      files: reply.files, bytes: reply.bytes, names: reply.names,
      risky: reply.risky, riskyCount: reply.riskyCount, riskyPaths: reply.riskyPaths || [],
      docPaths: reply.docPaths || [], docCount: reply.docCount || 0, locked: reply.locked,
    });
    if (reply.needPassword) await askPassword(id, name, extra);
    else if (reply.held) await notify('실행 파일이 있어 멈췄습니다', `${name}\n${reply.risky.join(', ')}\n누르면 확인 화면을 엽니다.`, REVIEW);
    return reply;
  }
  await addHistory({
    ...entry, ok: reply.ok, files: reply.files || 0, partial: !!reply.partial,
    blocked: reply.blocked || 0, renamed: reply.renamed || 0, kept: !!reply.kept,
    showId: reply.showId, message: reply.message || '', docCount: reply.docCount || 0,
  });
  if (reply.ok && autoOpenDocs?.length) {
    const docs = autoOpenDocs.map(({ name: dName, base64 }) => ({ name: dName, bytes: base64ToBytes(base64) }));
    await openDocsCallback?.(docs, name, null, {}).catch(() => {});
  }
  if (reply.ok && prefs.zipAutoOpen && reply.showId !== undefined) await showFolder(reply.showId);
  if (!reply.ok) await notify('압축을 풀지 못했습니다', `${name}\n${reply.message}`);
  else if (reply.blocked) await notify('크롬이 막은 파일이 있습니다', `${name} · ${reply.blocked}개\n크롬 다운로드 목록에서 확인해 주세요.`);
  else if (prefs.zipNotify) await notify('압축 풀기 완료', `${name} · 파일 ${reply.files}개\n누르면 폴더를 열어요.`, reply.showId);
  return reply;
}

async function inspect(path, archiveId) {
  const name = path.split(/[\\/]/).pop();
  const reply = await enqueue(() => askOffscreen({ cmd: 'inspect', path })).catch((error) => ({ ok: false, message: error.message }));
  const entry = { id: crypto.randomUUID(), name, time: Date.now(), ok: false };
  if (!reply.ok) {
    await addHistory({ ...entry, path: '', risky: [], files: 0, message: reply.message });
    await notify('압축 파일을 점검하지 못했습니다', `${name}\n${reply.message}`);
    return;
  }
  await addHistory({
    ...entry, path, archiveId, inspected: true,
    files: reply.files, bytes: reply.bytes, names: reply.names,
    risky: reply.risky, riskyCount: reply.riskyCount, riskyPaths: reply.riskyPaths || [],
    docPaths: reply.docPaths || [], docCount: reply.docCount || 0, locked: reply.locked,
  });
  if (reply.riskyCount) await notify('실행 파일이 들어 있습니다', `${name}\n${reply.risky.join(', ')}\n누르면 확인 화면을 엽니다.`, REVIEW);
  else await notify('압축 파일을 확인해 주세요', `${name} · 파일 ${reply.files}개\n누르면 확인 화면을 엽니다.`, REVIEW);
}

/** 메모리 ZIP을 다운로드 폴더에 안전하게 압축 해제합니다(실행 파일은 자동 제외). */
async function extractMemoryZipToDownloads({ name, bytes, password = '' }) {
  const prefs = await zipSettings();
  const base64 = bytesToBase64(bytes);
  const reply = await enqueue(async () => {
    const zip = await askOffscreen({
      cmd: 'prepareBytes',
      name,
      base64,
      password,
      smartFolder: prefs.zipSmartFolder !== false,
      skipRisky: true,
    });
    if (!zip.ok || zip.needPassword || zip.wrongPassword) return zip;
    const saved = [];
    let failed = '';
    try {
      await chrome.downloads.setUiOptions({ enabled: false }).catch(() => {});
      const items = [...zip.items];
      const work = async (limit) => {
        for (let item; limit-- > 0 && !failed && (item = items.shift());) {
          try {
            const target = zip.folder ? `${zip.folder}/${item.path}` : item.path;
            const result = await save(item.url, target);
            saved.push(result);
            if (!['complete', 'danger'].includes(result.state)) {
              failed = result.error === 'USER_CANCELED' ? ASKING : '파일을 저장하지 못했습니다. 디스크 공간과 파일 이름을 확인해 주세요.';
            }
          } catch (error) { failed = `파일을 저장하지 못했습니다. (${error.message})`; }
        }
      };
      await work(1);
      await Promise.all(Array.from({ length: PARALLEL }, () => work(Infinity)));
      if (failed) {
        await Promise.all(saved.map(({ id: sid, state }) => (state === 'complete' ? chrome.downloads.removeFile(sid) : chrome.downloads.cancel(sid)).catch(() => {})));
        await Promise.all(saved.map(({ id: sid }) => chrome.downloads.erase({ id: sid })));
        return { ok: false, message: failed };
      }
      const blocked = saved.filter((item) => item.state === 'danger').length;
      const done = saved.filter((item) => item.state === 'complete').sort((a, b) => a.depth - b.depth);
      await Promise.all(done.slice(1).map(({ id: sid }) => chrome.downloads.erase({ id: sid })));
      return {
        ok: true,
        files: done.length,
        partial: zip.skipped > 0,
        blocked,
        riskyCount: zip.riskyCount || 0,
        showId: done[0]?.id,
        docCount: zip.docCount || 0,
      };
    } finally {
      await chrome.downloads.setUiOptions({ enabled: true }).catch(() => {});
      await askOffscreen({ cmd: 'release' });
    }
  }).catch((error) => ({ ok: false, message: `압축을 풀지 못했습니다. (${error.message})` }));

  if (reply.ok) {
    await addHistory({
      id: crypto.randomUUID(),
      name,
      time: Date.now(),
      path: '',
      risky: [],
      ok: true,
      files: reply.files || 0,
      partial: !!reply.partial,
      blocked: reply.blocked || 0,
      renamed: 0,
      kept: false,
      showId: reply.showId,
      message: '',
      docCount: reply.docCount || 0,
    });
    if (prefs.zipAutoOpen && reply.showId !== undefined) await showFolder(reply.showId);
    if (prefs.zipNotify) {
      const note = reply.riskyCount ? ` (실행 파일 ${reply.riskyCount}개 제외)` : '';
      await notify('압축 풀기 완료', `${name} · 파일 ${reply.files}개${note}\n누르면 폴더를 열어요.`, reply.showId);
    }
  }
  return reply;
}

/** 메일·웹에서 메모리로 읽은 ZIP을 다운로드 폴더에 자동으로 풀고, 안의 지원 문서를 바로 일잘랩오피스 탭으로 엽니다. */
export async function openZipDocsFromBytes({ name, bytes, origin = '', sourceTab = null, mailKey = '', allowedFormats = null, password = '', alsoExtract = true }) {
  const blob = new Blob([bytes], { type: 'application/zip' });
  let result;
  try {
    result = await extractOfficeDocs(blob, { allowedFormats, password });
  } catch (error) {
    if (error instanceof WrongPassword) return { ok: false, wrongPassword: true, message: '암호가 맞지 않습니다.' };
    throw new Error(error instanceof ZipError ? error.message : 'ZIP 파일을 읽지 못했습니다.');
  }
  if (result.needPassword) {
    const id = crypto.randomUUID();
    const timer = setTimeout(() => memZips.delete(id), 15 * 60 * 1000);
    memZips.set(id, { id, name, bytes, origin, sourceTab, mailKey, allowedFormats, alsoExtract, risky: result.risky || [], timer });
    await askPassword(id, name, { openDocs: true });
    return { ok: true, needPassword: true };
  }
  let extracted = null;
  if (alsoExtract) {
    extracted = await extractMemoryZipToDownloads({ name, bytes, password });
    if (extracted?.needPassword) {
      const id = crypto.randomUUID();
      const timer = setTimeout(() => memZips.delete(id), 15 * 60 * 1000);
      memZips.set(id, { id, name, bytes, origin, sourceTab, mailKey, allowedFormats, alsoExtract, risky: result.risky || [], timer });
      await askPassword(id, name, { openDocs: true });
      return { ok: true, needPassword: true };
    }
    if (extracted?.wrongPassword) return { ok: false, wrongPassword: true, message: '암호가 맞지 않습니다.' };
  }
  if (result.docs.length) {
    await openDocsCallback?.(result.docs, origin || name, sourceTab, { mailKey, pair: result.docs.length === 2 });
    return { ok: true, count: result.docs.length, extractedFiles: extracted?.files || 0, truncated: result.truncated || 0 };
  }
  if (extracted?.ok) {
    return { ok: true, count: 0, extractedFiles: extracted.files || 0, message: `압축을 풀었습니다(${extracted.files}개). 바로 열 수 있는 문서(PDF·HWP·HWPX·XLSX)는 없어 폴더에서 확인해 주세요.` };
  }
  throw new Error(extracted?.message || 'ZIP 안에 열 수 있는 문서(PDF·HWP·HWPX·XLSX)가 없습니다. 내려받기를 이용하세요.');
}

async function updateBadge() {
  const { zipHistory = [], zipPausedUntil = 0 } = await chrome.storage.local.get({ zipHistory: [], zipPausedUntil: 0 });
  const waiting = zipHistory.filter((item) => item.path).length;
  const paused = zipPausedUntil > Date.now();
  await chrome.action.setBadgeText({ text: running ? '…' : waiting ? String(waiting) : paused ? '멈춤' : '' });
}

function updateHistory(change) {
  const job = historyQueue.then(async () => {
    const { zipHistory = [] } = await chrome.storage.local.get({ zipHistory: [] });
    await chrome.storage.local.set({ zipHistory: change(zipHistory) });
    await updateBadge();
  });
  historyQueue = job.catch(console.error);
  return job;
}

const unlockOptKey = (id) => 'zip-unlock-opt-' + id;

async function askPassword(id, name, extra = {}) {
  const { skipRisky = false, only = null, openDocs = false } = extra;
  if (skipRisky || openDocs || (Array.isArray(only) && only.length)) {
    await chrome.storage.session.set({ [unlockOptKey(id)]: { skipRisky, only, openDocs } });
  } else {
    await chrome.storage.session.remove(unlockOptKey(id));
  }
  const url = chrome.runtime.getURL('password.html?id=' + id);
  const [opened] = await chrome.runtime.getContexts({ contextTypes: ['TAB'], documentUrls: [url] });
  try {
    if (opened) await chrome.windows.update(opened.windowId, { focused: true });
    else await chrome.windows.create({ url, type: 'popup', width: 420, height: 460, focused: true });
  } catch {
    await notify('암호가 걸린 압축 파일입니다', `${name}\n누르면 확인 화면을 엽니다.`, REVIEW);
  }
}

function addHistory(entry) {
  return updateHistory((history) => {
    let done = 0, waiting = 0;
    return [entry, ...history].filter((item) => (item.path ? ++waiting <= MAX_WAITING : ++done <= MAX_HISTORY));
  });
}

async function takeWaiting(id) {
  let taken;
  await updateHistory((history) => {
    taken = history.find((item) => item.id === id && item.path);
    return history.filter((item) => item !== taken);
  });
  return taken;
}

async function notify(title, message, target) {
  const id = 'unzip-' + crypto.randomUUID();
  if (target !== undefined) await chrome.storage.session.set({ [id]: target });
  await chrome.notifications.create(id, { type: 'basic', iconUrl: 'icons/128.png', title, message });
}

async function showFolder(id) {
  const [item] = id === undefined ? [] : await chrome.downloads.search({ id });
  if (!item) return { ok: false, message: '크롬 다운로드 기록이 지워져 폴더를 열 수 없습니다.' };
  chrome.downloads.show(id);
  return { ok: true };
}

const openReview = () => chrome.tabs.create({ url: chrome.runtime.getURL('popup.html#zip') });

async function setPause(minutes) {
  const zipPausedUntil = minutes > 0 ? Date.now() + minutes * 60 * 1000 : 0;
  await chrome.storage.local.set({ zipPausedUntil });
  await chrome.alarms.clear(RESUME_ALARM);
  if (zipPausedUntil) await chrome.alarms.create(RESUME_ALARM, { when: zipPausedUntil });
  await updateBadge();
  return { ok: true, zipPausedUntil };
}

async function syncPauseAlarm() {
  const { zipPausedUntil = 0 } = await chrome.storage.local.get({ zipPausedUntil: 0 });
  if (zipPausedUntil > Date.now()) await chrome.alarms.create(RESUME_ALARM, { when: zipPausedUntil });
  else if (zipPausedUntil) await chrome.storage.local.set({ zipPausedUntil: 0 });
  await updateBadge();
}

function matchSite(item, sites) {
  const hosts = [item.url, item.finalUrl, item.referrer].flatMap((url) => {
    try { return [new URL(url.replace(/^blob:/, '')).hostname.toLowerCase()]; } catch { return []; }
  });
  return (sites || []).some((site) => hosts.some((host) => host === site || host.endsWith('.' + site)));
}

async function handleDownload(id) {
  const prefs = await zipSettings();
  if (!prefs.zipEnabled || isPaused(prefs)) return;
  const [item] = await chrome.downloads.search({ id });
  if (!item || item.byExtensionId === chrome.runtime.id || !/\.zip$/i.test(item.filename)) return;
  if (isStuck(item.danger)) return;
  if (prefs.zipSiteRule !== 'include' && matchSite(item, prefs.zipExcluded)) return;
  if (!await chrome.extension.isAllowedFileSchemeAccess()) {
    await notify('ZIP 자동 풀기 설정이 하나 남았어요', '파일 URL 액세스를 허용해야 받은 ZIP을 자동으로 풀 수 있습니다.\n누르면 방법을 보여 드립니다.', REVIEW);
    return;
  }
  const forceAsk = prefs.zipSiteRule === 'include' && !matchSite(item, prefs.zipTrusted);
  if (prefs.zipMode === 'ask' || forceAsk) await inspect(item.filename, id);
  else await extract(item.filename, id, prefs, !prefs.zipAskRisky);
}

const actions = {
  'zip-open': ({ showId }) => showFolder(showId),
  'zip-pause': ({ minutes }) => setPause(Number(minutes) || 0),
  'zip-resume': () => setPause(0),
  'zip-mem-info': async ({ id }) => {
    const item = memZips.get(id);
    return item ? { ok: true, entry: { id: item.id, name: item.name, risky: item.risky } } : { ok: false };
  },
  async 'zip-extract'({ id, skipRisky = false, only = null }) {
    const entry = await takeWaiting(id);
    if (!entry) return { ok: false, message: '보류한 파일을 찾을 수 없습니다.' };
    const prefs = await zipSettings();
    await extract(entry.path, entry.archiveId, prefs, skipRisky || entry.risky.length > 0 || !prefs.zipAskRisky, '', id, { skipRisky, only });
    return { ok: true };
  },
  async 'zip-open-docs'({ id, only = null }) {
    const { zipHistory = [] } = await chrome.storage.local.get({ zipHistory: [] });
    const entry = zipHistory.find((item) => item.id === id && item.path);
    if (!entry) return { ok: false, message: '보류한 파일을 찾을 수 없습니다.' };
    if (entry.locked) {
      await askPassword(id, entry.name, { openDocs: true, only });
      return { ok: true };
    }
    return openDocsFromLocalZip(entry.path, '', only);
  },
  async 'zip-ask-password'({ id, skipRisky = false, only = null, openDocs = false }) {
    const { zipHistory = [] } = await chrome.storage.local.get({ zipHistory: [] });
    const entry = zipHistory.find((item) => item.id === id && item.path);
    if (entry) await askPassword(id, entry.name, { skipRisky, only, openDocs });
    return { ok: true };
  },
  async 'zip-unlock'({ id, password }) {
    const mem = memZips.get(id);
    if (mem) {
      try {
        const res = await openZipDocsFromBytes({ ...mem, password });
        if (res.wrongPassword) return { ok: false, retry: true, message: '암호가 맞지 않아요. 다시 확인해 주세요.' };
        clearTimeout(mem.timer);
        memZips.delete(id);
        await chrome.storage.session.remove(unlockOptKey(id));
        return { ok: true };
      } catch (error) {
        clearTimeout(mem.timer);
        memZips.delete(id);
        return { ok: false, message: error.message };
      }
    }
    const opt = (await chrome.storage.session.get(unlockOptKey(id)))[unlockOptKey(id)] || {};
    if (opt.openDocs) {
      const { zipHistory = [] } = await chrome.storage.local.get({ zipHistory: [] });
      const entry = zipHistory.find((item) => item.id === id && item.path);
      if (!entry) return { ok: false, message: '이미 처리했거나 목록에서 지운 파일입니다.' };
      const reply = await openDocsFromLocalZip(entry.path, password, opt.only || null);
      if (reply.wrongPassword) return { ok: false, retry: true, message: '암호가 맞지 않아요. 암호가 맞다면 파일이 손상되었을 수 있어요.' };
      if (!reply.ok) return { ok: false, message: reply.message };
      await chrome.storage.session.remove(unlockOptKey(id));
      return { ok: true };
    }
    const entry = await takeWaiting(id);
    if (!entry) return { ok: false, message: '이미 처리했거나 목록에서 지운 파일입니다.' };
    const prefs = await zipSettings();
    const reply = await extract(
      entry.path, entry.archiveId, prefs,
      opt.skipRisky || entry.risky.length > 0 || !prefs.zipAskRisky,
      password, id, opt,
    );
    if (reply.wrongPassword) return { ok: false, retry: true, message: '암호가 맞지 않아요. 암호가 맞다면 파일이 손상되었을 수 있어요.' };
    if (reply.held) return { ok: false, retry: true, risky: reply.risky };
    await chrome.storage.session.remove(unlockOptKey(id));
    return { ok: reply.ok, message: reply.message };
  },
  async 'zip-dismiss'({ id }) {
    await chrome.storage.session.remove(unlockOptKey(id));
    await takeWaiting(id);
    return { ok: true };
  },
  async 'zip-clear-history'() {
    await updateHistory((history) => history.filter((item) => item.path));
    return { ok: true };
  },
  async 'zip-open-settings'() {
    await chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` });
    return { ok: true };
  },
};

export function initZipBackground({ openDocsBatch, registerDownloadName }) {
  openDocsCallback = openDocsBatch;
  registerNameCallback = registerDownloadName;

  chrome.downloads.onChanged.addListener((delta) => {
    const waiting = settled.get(delta.id);
    if (waiting) {
      if (isStuck(delta.danger?.current)) waiting('danger');
      else if (delta.state && delta.state.current !== 'in_progress') waiting(delta.state.current);
      return;
    }
    if (delta.state?.current === 'complete') handleDownload(delta.id).catch(console.error);
  });

  chrome.notifications.onClicked.addListener(async (id) => {
    const target = (await chrome.storage.session.get(id))[id];
    chrome.notifications.clear(id);
    if (target === REVIEW) await openReview();
    else if (target !== undefined) await showFolder(target);
  });
  chrome.notifications.onClosed.addListener((id) => chrome.storage.session.remove(id));

  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === RESUME_ALARM) setPause(0).catch(console.error);
  });

  chrome.runtime.onConnect.addListener((port) => {
    if (port.name === 'zip-busy') port.onMessage.addListener(() => {});
  });

  chrome.runtime.onStartup.addListener(() => syncPauseAlarm().catch(console.error));
  chrome.runtime.onInstalled.addListener(async () => {
    await chrome.downloads.setUiOptions({ enabled: true }).catch(() => {});
    await syncPauseAlarm();
  });

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || !Object.hasOwn(actions, message.type)) return undefined;
    actions[message.type](message).then(respond, (error) => respond({ ok: false, message: String(error) }));
    return true;
  });
}

export { ZIP_DEFAULTS };
