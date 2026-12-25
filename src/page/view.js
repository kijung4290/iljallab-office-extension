import { putDoc, getDoc } from './store.js';
import { EDITOR_OF, EXTENSIONS, MIME, extensionOf, isSupported, matchesFormat, safeName } from './formats.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const DIRTY = { 'hwp:dirty-changed': Boolean, 'pdf:dirty-changed': Boolean, 'workbook:pending-edits': (count) => count > 0 };

let doc = null;
let editor = '';
let worker = null;
let dirty = false;
let initialName = '';
let toEditor = false;

// ── 편집기와 Worker 사이의 다리 ─────────────────────────────
let nextCall = 1;
const calls = new Map();
const listeners = new Map();
const droppedFiles = new Map();

window.officeBridge = {
  invoke: (channel, args) => new Promise((resolve, reject) => {
    const id = nextCall++;
    calls.set(id, { resolve, reject });
    try { worker.postMessage({ type: 'invoke', id, channel, args }); } catch (error) { calls.delete(id); reject(error); }
  }),
  send(channel, args) {
    if (DIRTY[channel]) setDirty(DIRTY[channel](args[0]));
    // 편집기 위에 놓은 문서는 새 탭으로 엽니다. 일잘랩오피스에서도 탭으로 열립니다.
    if (channel === 'app:open-dropped-files') void openFiles((args[0] ?? []).map((path) => droppedFiles.get(path)).filter(Boolean));
    else worker.postMessage({ type: 'send', channel, args });
  },
  listen(channel, listener) { if (!listeners.has(channel)) listeners.set(channel, new Set()); listeners.get(channel).add(listener); },
  unlisten(channel, listener) { listeners.get(channel)?.delete(listener); },
  addFile(file) {
    const path = `/docs/${crypto.randomUUID()}/${safeName(file.name)}`;
    droppedFiles.set(path, file);
    worker.postMessage({ type: 'file', path, bytes: file });
    return path;
  },
  key(event) {
    if (toEditor || !(event.ctrlKey || event.metaKey) || event.altKey) return false;
    const action = event.code === 'KeyS' ? (event.shiftKey ? 'save-as' : 'save') : event.shiftKey ? '' : { KeyP: 'print', KeyO: 'open' }[event.code];
    if (!action) return false;
    if (!event.repeat) command(action);
    return true;
  },
};

function onWorkerMessage({ data }) {
  if (data.type === 'result') {
    const call = calls.get(data.id);
    calls.delete(data.id);
    if (data.ok) call?.resolve(data.result); else call?.reject(new Error(data.error));
  } else if (data.type === 'event') {
    for (const listener of [...listeners.get(data.channel) ?? []]) listener({}, ...data.args);
  } else if (data.type === 'ask') {
    Promise.resolve().then(() => asks[data.op](data.args)).then(
      (result) => worker.postMessage({ type: 'answer', id: data.id, result }),
      (error) => worker.postMessage({ type: 'answer', id: data.id, error: error?.message ?? String(error) }),
    );
  } else if (data.type === 'failed') {
    console.error(data.error);
    showStart('편집기를 시작하지 못했습니다. 탭을 새로고침해 보세요.');
  }
}

// ── 파일에 쓰기 ───────────────────────────────────────────
/** 가상 경로마다 이어진 실제 파일입니다. */
const targets = new Map();
let picked = null;
const withOriginal = (name) => name.replace(/(\.[^.]+)$/, ' (원본)$1');

function pickerTypes(filters) {
  // PDF로 내보내기는 인쇄 창의 'PDF로 저장'으로 하므로 저장 형식 목록에서 뺍니다.
  const usable = filters.filter(({ extensions }) => editor === 'pdf' || !extensions.includes('pdf'));
  return usable.flatMap(({ name, extensions }) => {
    const accept = extensions.filter((ext) => /^[a-z0-9]+$/i.test(ext)).map((ext) => `.${ext}`);
    return accept.length ? [{ description: name, accept: { [MIME[extensions[0]] ?? 'application/octet-stream']: accept } }] : [];
  });
}
/** 파일 선택 창은 방금 누른 동작이 있어야 열립니다. 시간이 지났으면 단추를 한 번 더 눌러 달라고 합니다. */
async function withGesture(message, button, action) {
  if (!navigator.userActivation.isActive && await ask({ message, buttons: [button, '취소'] }) !== 0) return null;
  try { return await action(); } catch (error) {
    if (error.name === 'AbortError') return null;
    throw error;
  }
}
const pickSaveFile = (name, filters) => withGesture('저장할 위치를 골라 주세요.', '위치 고르기', () => {
  const extension = extensionOf(name);
  const types = pickerTypes(filters ?? [{ name: extension.toUpperCase(), extensions: [extension] }]);
  const fits = (type) => Object.values(type.accept)[0].includes(`.${extension}`);
  types.sort((a, b) => fits(b) - fits(a));
  return showSaveFilePicker({ suggestedName: name, ...(types.length ? { types } : {}) });
});
async function writeTo(handle, bytes) {
  if (await handle.queryPermission({ mode: 'readwrite' }) !== 'granted') {
    const state = await withGesture(`'${handle.name}'에 저장하려면 크롬에서 수정을 허용해 주세요.`, '계속', () => handle.requestPermission({ mode: 'readwrite' }));
    if (state !== 'granted') return false;
  }
  const stream = await handle.createWritable();
  try { await stream.write(bytes); await stream.close(); } catch (error) { await stream.abort().catch(() => {}); throw error; }
  return true;
}

const asks = {
  async write({ path, bytes }) {
    if (path === `/docs/${withOriginal(initialName)}`) {
      // 형식을 적지 않으면 크롬이 내용을 보고 확장자를 바꿉니다.
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      const kept = await chrome.runtime.sendMessage({ type: 'keep-original', url, name: safeName(path) });
      if (!kept?.ok) throw new Error(`원본을 따로 남기지 못해 저장하지 않았습니다. ${kept?.error ?? ''}`);
      return true;
    }
    const handle = targets.get(path) ?? await pickSaveFile(safeName(path));
    if (!handle) return false;
    setStatus('저장하는 중');
    let saved = false;
    try { saved = await writeTo(handle, bytes); } finally { if (!saved) setStatus(dirty ? '저장 안 됨' : ''); }
    if (!saved) return false;
    targets.set(path, handle);
    // 새로고침해도 저장한 내용이 열리게 합니다. 다른 형식으로 내보낸 파일은 지금 문서가 아닙니다.
    if (EDITOR_OF[extensionOf(handle.name)] === editor && !(editor === 'pdf' && path !== `/docs/${initialName}`)) {
      doc = { ...doc, name: handle.name, bytes, handle };
      await putDoc(doc);
      showName();
    }
    setStatus('저장됨');
    return true;
  },
  async pickSave({ name, filters }) {
    picked = await pickSaveFile(extensionOf(name) ? name : `${name}.${extensionOf(doc.name)}`, filters);
    return picked?.name ?? null;
  },
  bindSave({ path }) { targets.set(path, picked); picked = null; },
  async pickOpen({ filters, multiple }) {
    const handles = await withGesture('넣을 파일을 골라 주세요.', '파일 고르기', () => showOpenFilePicker({ multiple, types: pickerTypes(filters) }));
    return Promise.all((handles ?? []).map(async (handle) => {
      const file = await handle.getFile();
      return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
    }));
  },
  message: (options) => ask(options),
  openUrl({ url }) { if (/^(https?|mailto):/.test(url)) void chrome.tabs.create({ url }); },
  copyText: ({ text }) => navigator.clipboard.writeText(text),
  print,
};

async function print({ html, files }) {
  const urls = [];
  // 인쇄용 HTML의 CSP는 같은 폴더의 그림만 허용합니다. 여기서는 그림이 blob 주소라 뺍니다. 스크립트는 확장프로그램 CSP가 막습니다.
  let text = html.replace(/<meta[^>]+Content-Security-Policy[^>]*>/i, '');
  for (const [name, bytes] of Object.entries(files)) {
    const url = URL.createObjectURL(new Blob([bytes], { type: /\.svg$/.test(name) ? 'image/svg+xml' : '' }));
    urls.push(url);
    text = text.replaceAll(name, url);
  }
  const page = URL.createObjectURL(new Blob([text], { type: 'text/html;charset=utf-8' }));
  const frame = Object.assign(document.createElement('iframe'), { className: 'print-frame', src: page });
  const title = document.title;
  try {
    await new Promise((resolve) => { frame.onload = resolve; document.body.append(frame); });
    await Promise.all([...frame.contentDocument.images].map((image) => image.decode().catch(() => {})));
    await frame.contentDocument.fonts.ready;
    // 'PDF로 저장'의 파일 이름이 됩니다.
    document.title = frame.contentDocument.title = doc.name.replace(/\.[^.]+$/, '');
    frame.contentWindow.print();
  } finally {
    document.title = title;
    setTimeout(() => { frame.remove(); [page, ...urls].forEach((url) => URL.revokeObjectURL(url)); }, 1000);
  }
}

// ── 화면 ────────────────────────────────────────────────
function ask({ message, detail = '', buttons, defaultId = 0, cancelId = buttons.length - 1 }) {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    const row = document.createElement('div');
    row.className = 'ask-buttons';
    const finish = (index) => { dialog.close(); dialog.remove(); resolve(index); };
    buttons.forEach((label, index) => {
      const button = Object.assign(document.createElement('button'), { type: 'button', textContent: label, className: index === defaultId ? 'button primary' : 'button' });
      button.onclick = () => finish(index);
      row.append(button);
    });
    dialog.append(Object.assign(document.createElement('h2'), { textContent: message }));
    if (detail) dialog.append(Object.assign(document.createElement('p'), { textContent: detail }));
    dialog.append(row);
    dialog.oncancel = (event) => { event.preventDefault(); finish(cancelId); };
    document.body.append(dialog);
    dialog.showModal();
    row.children[defaultId]?.focus();
  });
}
const setStatus = (text) => { $('status').textContent = text; };
function setDirty(value) {
  if (dirty === value) return;
  dirty = value;
  if (dirty) setStatus('저장 안 됨'); else if ($('status').textContent === '저장 안 됨') setStatus('');
  showName();
}
function showName() {
  $('name').textContent = doc.name;
  document.title = `${dirty ? '● ' : ''}${doc.name}`;
}
function showStart(message = '') {
  document.body.dataset.state = 'start';
  $('start-message').textContent = message;
  $('start-message').hidden = !message;
}

function command(action) {
  if (action === 'open') void pickAndOpen();
  else if (editor === 'hwp') window.officeBridge.send('hwp:file-command', [{ save: 'save', 'save-as': 'saveAs', print: 'print' }[action]]);
  else if (editor === 'pdf' && action !== 'save-as') {
    // PDF 편집기는 저장과 인쇄 단축키를 스스로 처리합니다. 다시 이쪽으로 넘어오지 않게 하고 눌러 줍니다.
    const code = action === 'save' ? 'KeyS' : 'KeyP';
    toEditor = true;
    const view = $('editor').contentWindow;
    try { view.dispatchEvent(new view.KeyboardEvent('keydown', { key: code.at(-1).toLowerCase(), code, ctrlKey: true, bubbles: true, cancelable: true })); } finally { toEditor = false; }
  } else if (editor) worker.postMessage({ type: 'menu', action });
}

async function openFiles(files) {
  const supported = files.filter((file) => isSupported(file.name));
  if (files.length && !supported.length) await ask({ message: 'PDF, HWP, HWPX, XLSX 파일만 열 수 있습니다.', buttons: ['확인'] });
  for (const [index, file] of supported.entries()) {
    const id = await putDoc({ name: safeName(file.name), bytes: new Uint8Array(await file.arrayBuffer()), handle: file.handle ?? null, origin: '' });
    const url = `view.html?doc=${id}`;
    if (!doc && index === 0) location.replace(url); else await chrome.tabs.create({ url: chrome.runtime.getURL(url) });
  }
}
async function pickAndOpen() {
  const types = [{ description: '문서', accept: { 'application/octet-stream': EXTENSIONS.map((ext) => `.${ext}`) } }];
  const handles = await withGesture('열 파일을 골라 주세요.', '파일 고르기', () => showOpenFilePicker({ multiple: true, types }));
  await openFiles(await Promise.all((handles ?? []).map(async (handle) => Object.assign(await handle.getFile(), { handle }))));
}

async function boot() {
  const id = params.get('doc');
  const stored = id ? await getDoc(id) : null;
  if (!stored) {
    showStart(params.get('message') ?? (id ? '닫은 문서는 남겨 두지 않습니다. 메일에서 다시 열거나 파일을 골라 주세요.' : ''));
    return;
  }
  const extension = extensionOf(stored.name);
  if (!matchesFormat(stored.bytes, extension)) { showStart(`'${stored.name}'의 내용이 ${extension.toUpperCase()} 문서가 아닙니다.`); return; }
  doc = stored;
  editor = EDITOR_OF[extension];
  initialName = doc.name;
  document.body.dataset.state = 'editor';
  document.body.dataset.editor = editor;
  $('origin').textContent = doc.origin ? `${doc.origin}에서 받음` : '';
  showName();
  if (doc.handle) targets.set(`/docs/${doc.name}`, doc.handle);
  doc.tabId = (await chrome.tabs.getCurrent())?.id;
  await putDoc(doc);

  worker = new Worker(`main-${editor}.js`);
  worker.onmessage = onWorkerMessage;
  worker.onerror = (event) => console.error('편집기 Worker 오류', event.message);
  const resources = await (await fetch('resources.json')).json();
  worker.postMessage({ type: 'start', name: doc.name, bytes: doc.bytes, local: Boolean(doc.handle), bundledFiles: resources[editor], base: location.href });
  $('editor').src = `editors/${editor}/index.html`;
}

for (const button of document.querySelectorAll('[data-command]')) button.onclick = () => command(button.dataset.command);
addEventListener('keydown', (event) => { if (window.officeBridge.key(event)) event.preventDefault(); });
addEventListener('beforeunload', (event) => { if (dirty) event.preventDefault(); });
addEventListener('dragover', (event) => { event.preventDefault(); document.body.classList.add('dragging'); });
addEventListener('dragleave', (event) => { if (!event.relatedTarget) document.body.classList.remove('dragging'); });
addEventListener('drop', async (event) => {
  event.preventDefault();
  document.body.classList.remove('dragging');
  // 끌어 놓은 파일도 원래 자리에 저장할 수 있게 핸들을 받습니다. 이벤트가 끝나기 전에 요청해야 합니다.
  const items = [...event.dataTransfer.items].filter((item) => item.kind === 'file');
  const files = await Promise.all(items.map((item) => {
    const file = item.getAsFile();
    return item.getAsFileSystemHandle().then((handle) => (handle?.kind === 'file' ? Object.assign(file, { handle }) : file), () => file);
  }));
  await openFiles(files.filter(Boolean));
});
void boot().catch((error) => { console.error(error); showStart(`문서를 열지 못했습니다. ${error.message}`); });
