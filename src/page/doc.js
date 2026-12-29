/** 문서 하나를 여는 화면입니다. 탭 화면(view.js) 안의 iframe에서 돕니다. */
import { ask } from './ask.js';
import { putDoc, getDoc } from './store.js';
import { settings, patternedName, fileKey } from './mail-settings.js';
import { EDITOR_OF, MIME, extensionOf, matchesFormat, safeName } from './formats.js';
import { applyDocumentLang, getLang, pick, resolveLang } from './i18n.js';

const $ = (id) => document.getElementById(id);
let lang = 'ko';
const t = (ko, en) => pick(lang, ko, en);

function applyStaticTexts() {
  applyDocumentLang(lang);
  const cmdLabels = {
    open: t('열기', 'Open'),
    print: t('인쇄', 'Print'),
    'save-as': t('다른 이름으로 저장', 'Save as'),
    save: t('저장', 'Save'),
  };
  for (const [cmd, label] of Object.entries(cmdLabels)) {
    const btn = document.querySelector(`.bar [data-command="${cmd}"]`);
    if (btn) btn.textContent = label;
  }
  const h1 = document.querySelector('.start h1');
  if (h1) h1.textContent = t('일잘랩오피스', 'Iljallab Office');
  const dropP = document.querySelector('.drop p');
  if (dropP) dropP.textContent = t('PDF, HWP, HWPX, XLSX 파일을 여기에 끌어 놓으세요.', 'Drop PDF, HWP, HWPX, XLSX, or ZIP files here.');
  const dropBtn = document.querySelector('.drop [data-command="open"]');
  if (dropBtn) dropBtn.textContent = t('파일 열기', 'Open file');
  if (doc) $('origin').textContent = doc.origin ? t(`${doc.origin}에서 받음`, `From ${doc.origin}`) : '';
}
const params = new URLSearchParams(location.search);
const { workspace } = window.parent;
const DIRTY = { 'hwp:dirty-changed': Boolean, 'pdf:dirty-changed': Boolean, 'workbook:pending-edits': (count) => count > 0 };

let doc = null;
let editor = '';
let worker = null;
/** 편집기가 알려 준 상태입니다. */
let editorDirty = false;
/** 메일에 첨부하려고 꺼냈지만 PC에는 저장하지 않은 내용의 가상 경로입니다. 편집기는 이미 저장한 줄 압니다. */
let unsavedPath = null;
/** 첨부용으로 꺼낼 때 편집기가 남기려던 원본입니다. 편집기는 다시 남기지 않으므로 진짜 저장 직전에 대신 남깁니다. */
let heldOriginal = null;
const isDirty = () => editorDirty || unsavedPath !== null;
let modified = false;
let initialName = '';
let toEditor = false;
let pendingCapture = null;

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
    if (channel === 'app:open-dropped-files') void workspace.openFiles((args[0] ?? []).map((path) => droppedFiles.get(path)).filter(Boolean));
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
  focused: () => workspace.focused(params.get('doc')),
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
const pickSaveFile = (name, filters) => withGesture('저장할 위치를 골라 주세요.', '위치 고르기', async () => {
  const options = await settings();
  name = patternedName(name, options.savePattern, options.organization);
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

async function keepOriginal(path, bytes) {
  // 형식을 적지 않으면 크롬이 내용을 보고 확장자를 바꿉니다.
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  const kept = await chrome.runtime.sendMessage({ type: 'keep-original', url, name: safeName(path) });
  if (!kept?.ok) throw new Error(`원본을 따로 남기지 못해 저장하지 않았습니다. ${kept?.error ?? ''}`);
}

const asks = {
  async write({ path, bytes }) {
    if (pendingCapture) {
      if (path === `/docs/${withOriginal(initialName)}`) { heldOriginal = { path, bytes }; return true; }
      const captured = new Uint8Array(bytes);
      const capture = pendingCapture;
      pendingCapture = null;
      clearTimeout(capture.timer);
      // 보관소(putDoc)에는 넣지 않습니다. 새로고침하면 PC에 있는 내용부터 다시 시작해야 원본 보관이 맞습니다.
      doc = { ...doc, bytes: captured };
      unsavedPath = path;
      modified = true;
      showName();
      setStatus('첨부 준비됨');
      capture.resolve(captured);
      return true;
    }
    if (path === `/docs/${withOriginal(initialName)}`) { await keepOriginal(path, bytes); return true; }
    const handle = targets.get(path) ?? await pickSaveFile(safeName(path));
    if (!handle) return false;
    if (heldOriginal && path === `/docs/${initialName}`) {
      await keepOriginal(heldOriginal.path, heldOriginal.bytes);
      heldOriginal = null;
    }
    setStatus(t('저장하는 중', 'Saving…'));
    let saved = false;
    try { saved = await writeTo(handle, bytes); } finally { if (!saved) setStatus(isDirty() ? t('저장 안 됨', 'Unsaved') : ''); }
    if (!saved) return false;
    targets.set(path, handle);
    // 새로고침해도 저장한 내용이 열리게 합니다. 다른 형식으로 내보낸 파일은 지금 문서가 아닙니다.
    if (EDITOR_OF[extensionOf(handle.name)] === editor && !(editor === 'pdf' && path !== `/docs/${initialName}`)) {
      doc = { ...doc, name: handle.name, bytes, handle };
      editorDirty = false;
      unsavedPath = null;
      modified = true;
      await putDoc(doc);
      if (doc.fileId && (await settings()).fileHistory) await chrome.storage.local.set({[fileKey(doc.fileId)]:{kind:'saved',at:Date.now()}});
      showName();
    }
    setStatus(t('저장됨', 'Saved'));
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
  const top = window.parent.document;
  const title = top.title;
  try {
    await new Promise((resolve) => { frame.onload = resolve; document.body.append(frame); });
    await Promise.all([...frame.contentDocument.images].map((image) => image.decode().catch(() => {})));
    await frame.contentDocument.fonts.ready;
    // 'PDF로 저장'의 파일 이름이 됩니다.
    top.title = frame.contentDocument.title = doc.name.replace(/\.[^.]+$/, '');
    frame.contentWindow.print();
  } finally {
    top.title = title;
    setTimeout(() => { frame.remove(); [page, ...urls].forEach((url) => URL.revokeObjectURL(url)); }, 1000);
  }
}

// ── 화면 ────────────────────────────────────────────────
const setStatus = (text) => { $('status').textContent = text; };
function setDirty(value) {
  if (value) modified = true;
  if (editorDirty === value) return;
  editorDirty = value;
  const unsavedLabel = t('저장 안 됨', 'Unsaved');
  if (isDirty()) { if (value) setStatus(unsavedLabel); }
  else if ($('status').textContent === '저장 안 됨' || $('status').textContent === 'Unsaved') setStatus('');
  showName();
}
function showName() {
  $('name').textContent = doc.name;
  document.title = doc.name;
  workspace.update(doc.id, { name: doc.name, editor, dirty: isDirty(), modified });
}

/** 수정 중인 내용을 디스크 저장 없이 최신 바이트로 꺼냅니다. */
async function exportBytes() {
  if (!doc) throw new Error('열린 문서가 없습니다.');
  if (!editorDirty) return new Uint8Array(doc.bytes);
  if (pendingCapture) throw new Error(`'${doc.name}'을(를) 이미 준비하고 있습니다.`);
  setStatus('첨부 준비 중');
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingCapture = null;
      setStatus(isDirty() ? '저장 안 됨' : '');
      reject(new Error(`'${doc.name}'의 수정 내용을 가져오는 데 시간이 초과되었습니다.`));
    }, 15_000);
    pendingCapture = { resolve, reject, timer };
    try {
      command('save');
    } catch (error) {
      clearTimeout(timer);
      pendingCapture = null;
      setStatus(isDirty() ? '저장 안 됨' : '');
      reject(error);
    }
  });
}

window.docApi = {
  exportBytes,
  markAttached(status = t('메일에 첨부됨', 'Attached to mail')) { setStatus(isDirty() ? `${status} · ${t('PC에는 저장 안 됨', 'Not saved to PC')}` : status); },
};
function showStart(message = '') {
  document.body.dataset.state = 'start';
  $('start-message').textContent = message;
  $('start-message').hidden = !message;
}

function command(action) {
  if (action === 'open') void pickAndOpen();
  // 첨부용으로 꺼낸 뒤 더 고치지 않았으면 편집기는 저장할 것이 없다고 봅니다. 꺼내 둔 내용을 직접 씁니다.
  else if (action === 'save' && unsavedPath && !editorDirty) void saveCaptured();
  else if (editor === 'hwp') window.officeBridge.send('hwp:file-command', [{ save: 'save', 'save-as': 'saveAs', print: 'print' }[action]]);
  else if (editor === 'pdf' && action !== 'save-as') {
    // PDF 편집기는 저장과 인쇄 단축키를 스스로 처리합니다. 다시 이쪽으로 넘어오지 않게 하고 눌러 줍니다.
    const code = action === 'save' ? 'KeyS' : 'KeyP';
    toEditor = true;
    const view = $('editor').contentWindow;
    try { view.dispatchEvent(new view.KeyboardEvent('keydown', { key: code.at(-1).toLowerCase(), code, ctrlKey: true, bubbles: true, cancelable: true })); } finally { toEditor = false; }
  } else if (editor) worker.postMessage({ type: 'menu', action });
}

async function saveCaptured() {
  try { if (!await asks.write({ path: unsavedPath, bytes: doc.bytes })) setStatus('저장 안 됨'); } catch (error) {
    setStatus('저장 안 됨');
    await ask({ message: `저장하지 못했습니다. ${error.message}`, buttons: ['확인'] });
  }
}

async function pickAndOpen() {
  const files = await withGesture('열 파일을 골라 주세요.', '파일 고르기', () => workspace.pickFiles(window));
  await workspace.openFiles(files ?? []);
}

async function boot() {
  lang = await getLang();
  applyStaticTexts();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.language) {
      lang = resolveLang(changes.language.newValue);
      applyStaticTexts();
    }
  });
  const id = params.get('doc');
  const stored = id ? await getDoc(id) : null;
  if (!stored) {
    showStart(params.get('message') ?? (id ? t('닫은 문서는 남겨 두지 않습니다. 메일에서 다시 열거나 파일을 골라 주세요.', 'Closed documents are not kept. Reopen from your email or pick a local file.') : ''));
    return;
  }
  const extension = extensionOf(stored.name);
  if (!matchesFormat(stored.bytes, extension)) { showStart(t(`'${stored.name}'의 내용이 ${extension.toUpperCase()} 문서가 아닙니다.`, `'${stored.name}' is not a valid ${extension.toUpperCase()} document.`)); return; }
  doc = stored;
  editor = EDITOR_OF[extension];
  initialName = doc.name;
  document.body.dataset.state = 'editor';
  document.body.dataset.editor = editor;
  $('origin').textContent = doc.origin ? t(`${doc.origin}에서 받음`, `From ${doc.origin}`) : '';
  showName();
  if (doc.handle) targets.set(`/docs/${doc.name}`, doc.handle);

  worker = new Worker(`main-${editor}.js`);
  worker.onmessage = onWorkerMessage;
  worker.onerror = (event) => console.error('편집기 Worker 오류', event.message);
  const resources = await (await fetch('resources.json')).json();
  worker.postMessage({ type: 'start', name: doc.name, bytes: doc.bytes, local: Boolean(doc.handle), bundledFiles: resources[editor], base: location.href });
  $('editor').src = `editors/${editor}/index.html`;
}

for (const button of document.querySelectorAll('[data-command]')) button.onclick = () => command(button.dataset.command);
addEventListener('keydown', (event) => { if (window.officeBridge.key(event)) event.preventDefault(); });
addEventListener('pointerdown', () => window.officeBridge.focused(), true);
addEventListener('dragover', (event) => { event.preventDefault(); document.body.classList.add('dragging'); });
addEventListener('dragleave', (event) => { if (!event.relatedTarget) document.body.classList.remove('dragging'); });
addEventListener('drop', (event) => {
  event.preventDefault();
  document.body.classList.remove('dragging');
  void workspace.openDropped(event.dataTransfer);
});
void boot().catch((error) => { console.error(error); showStart(`문서를 열지 못했습니다. ${error.message}`); });
