/** 여러 문서를 탭으로 묶고 둘을 한 화면에 보여 줍니다. 문서는 저마다 doc.html iframe에서 따로 돕니다. */
import { ask } from './ask.js';
import { openAttachDialog } from './attach-dialog.js';
import { EDITOR_OF, EXTENSIONS, extensionOf, isSupported, safeName } from './formats.js';
import { dropDoc, getDoc, putDoc } from './store.js';
import { extractOfficeDocs, WrongPassword, ZipError } from '../zip/zip.js';
import { applyDocumentLang, getLang, pick, resolveLang } from './i18n.js';

const $ = (query) => document.querySelector(query);
const [strip, panes, divider, zones] = ['.tabs', '.panes', '.divider', '.drop-zones'].map($);
const params = new URLSearchParams(location.search);
let preview = params.has('preview');
const GAP = 6;
let lang = 'ko';
const t = (ko, en) => pick(lang, ko, en);

function applyStaticTexts() {
  applyDocumentLang(lang);
  strip.ariaLabel = t('연 문서', 'Open documents');
  $('#add').title = t('문서를 탭으로 추가', 'Add document tab');
  $('#add').ariaLabel = t('문서를 탭으로 추가', 'Add document tab');
  $('#edit-preview').textContent = t('편집 도구 열기', 'Open editor');
  $('#reply-mail').textContent = t('원래 메일에 답장', 'Reply to original mail');
  $('#attach-mail').textContent = t('메일에 첨부', 'Attach to mail');
  divider.ariaLabel = t('두 문서의 너비 조절', 'Resize split panes');
  zones.querySelector('[data-direction="side"]').textContent = t('오른쪽에 나란히', 'Split right');
  zones.querySelector('[data-direction="stack"]').textContent = t('아래에 나란히', 'Split below');
}

/** id → { id, name, editor, dirty, tab, frame } */
const docs = new Map();
let active = null;
/** 한 화면에 보는 두 문서입니다. 다른 탭을 보고 돌아와도 유지합니다. */
let pair = null;
let startFrame = null;
let tabId;

const paired = (id) => pair !== null && (pair.a === id || pair.b === id);
const makeFrame = (query) => {
  const frame = Object.assign(document.createElement('iframe'), { src: `doc.html?${new URLSearchParams(query)}`, allow: 'clipboard-read; clipboard-write; fullscreen' });
  panes.append(frame);
  return frame;
};

// ── 화면 그리기 ───────────────────────────────────────────
function place(frame, shown, rect = { left: 0, top: 0, width: 100, height: 100 }, cut = {}) {
  frame.classList.toggle('shown', shown);
  frame.style.cssText = shown ? `left:calc(${rect.left}% + ${cut.left ?? 0}px);top:calc(${rect.top}% + ${cut.top ?? 0}px);width:calc(${rect.width}% - ${cut.width ?? 0}px);height:calc(${rect.height}% - ${cut.height ?? 0}px)` : '';
}
function render() {
  const split = paired(active);
  for (const doc of docs.values()) {
    const shown = doc.id === active || (split && paired(doc.id));
    if (shown) doc.frame ??= Object.assign(makeFrame({ doc: doc.id }), { title: doc.name });
    if (doc.frame) {
      if (!shown || !split) place(doc.frame, shown);
      else {
        const [start, size] = doc.id === pair.a ? [0, pair.ratio * 100] : [pair.ratio * 100, 100 - pair.ratio * 100];
        const offset = doc.id === pair.a ? 0 : GAP / 2;
        if (pair.direction === 'side') place(doc.frame, true, { left: start, top: 0, width: size, height: 100 }, { left: offset, width: GAP / 2 });
        else place(doc.frame, true, { left: 0, top: start, width: 100, height: size }, { top: offset, height: GAP / 2 });
      }
      markPaired(doc.frame, split);
    }
    doc.tab.classList.toggle('shown', shown);
    doc.tab.classList.toggle('active', doc.id === active);
    doc.tab.classList.toggle('paired', paired(doc.id));
    doc.tab.setAttribute('aria-selected', String(doc.id === active));
    doc.tab.tabIndex = doc.id === active ? 0 : -1;
    doc.tab.dataset.editor = doc.editor;
    doc.tab.title = doc.name;
    doc.tab.querySelector('.title').textContent = `${doc.dirty ? '● ' : ''}${doc.name}`;
  }
  divider.hidden = !split;
  if (split) {
    const side = pair.direction === 'side';
    divider.setAttribute('aria-orientation', side ? 'vertical' : 'horizontal');
    divider.setAttribute('aria-valuenow', String(Math.round(pair.ratio * 100)));
    const at = `calc(${pair.ratio * 100}% - ${GAP / 2}px)`;
    divider.style.cssText = side ? `left:${at};top:0;width:${GAP}px;height:100%` : `top:${at};left:0;height:${GAP}px;width:100%`;
  }
  if (!docs.size) startFrame ??= makeFrame(params.has('message') ? { message: params.get('message') } : {});
  else if (startFrame) { startFrame.remove(); startFrame = null; }
  if (startFrame) place(startFrame, true);
  $('.strip').hidden = !docs.size;
  document.body.style.gridTemplateRows = docs.size ? '' : '1fr';
  $('#split').textContent = split ? t('나누기 풀기', 'Exit split view') : t('한 화면에서 보기', 'Split view');
  const current = docs.get(active);
  document.title = current ? `${current.dirty ? '● ' : ''}${current.name}` : t('일잘랩오피스', 'Iljallab Office');
  const query = new URLSearchParams([...docs.keys()].map((id) => ['doc', id]));
  if (preview) query.set('preview','1');
  document.body.classList.toggle('preview',preview);
  $('#reply-mail').hidden = !current?.mailKey;
  history.replaceState(null, '', docs.size ? `?${query}` : location.pathname);
  sessionStorage.setItem('layout', JSON.stringify({ active, pair }));
}
function markPaired(frame, split) { frame.contentDocument?.body?.classList.toggle('paired', split); }

function activate(id, focus = true) {
  if (!docs.has(id)) return;
  active = id;
  render();
  if (focus) docs.get(id).frame.contentWindow.focus();
}
function setPair(a, b, direction = 'side') {
  if (a === b || !docs.has(a) || !docs.has(b)) return;
  pair = { a, b, direction, ratio: .5 };
  if (!paired(active)) active = b;
  render();
}

// ── 문서 더하기와 닫기 ─────────────────────────────────────
async function addDoc(id, show = true) {
  if (docs.has(id)) { activate(id); return true; }
  const stored = await getDoc(id);
  if (!stored) return false;
  tabId ??= (await chrome.tabs.getCurrent())?.id;
  // 크롬 탭을 닫을 때 아직 펼치지 않은 문서도 지울 수 있게 적어 둡니다.
  await putDoc({ ...stored, tabId });
  const tab = document.createElement('div');
  tab.className = 'tab';
  tab.role = 'tab';
  tab.draggable = true;
  const close = Object.assign(document.createElement('button'), { type: 'button', className: 'icon-button', textContent: '×', ariaLabel: `${stored.name} 닫기` });
  tab.append(Object.assign(document.createElement('span'), { className: 'kind' }), Object.assign(document.createElement('span'), { className: 'title' }), close);
  close.onclick = (event) => { event.stopPropagation(); void closeDoc(id); };
  tab.onclick = () => activate(id);
  tab.onauxclick = (event) => { if (event.button === 1) void closeDoc(id); };
  tab.onkeydown = (event) => {
    if (event.target !== tab) return;
    const order = [...docs.keys()];
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (step) { const next = order.at((order.indexOf(id) + step) % order.length); activate(next, false); docs.get(next).tab.focus(); }
    else if (event.key === 'Enter' || event.key === ' ') activate(id);
    else if (event.key === 'Delete') void closeDoc(id);
    else return;
    event.preventDefault();
  };
  tab.oncontextmenu = (event) => { event.preventDefault(); openMenu(id, event.clientX, event.clientY); };
  tab.ondragstart = (event) => {
    event.dataTransfer.setData('text/plain', stored.name);
    event.dataTransfer.effectAllowed = 'move';
    dragged = id;
    // 끌기가 시작된 뒤에 화면을 바꿔야 크롬이 끌기를 취소하지 않습니다.
    if (docs.size > 1) setTimeout(() => { zones.hidden = dragged === null; }, 0);
  };
  tab.ondragend = () => { dragged = null; zones.hidden = true; };
  strip.append(tab);
  docs.set(id, {
    id,
    name: stored.name,
    editor: EDITOR_OF[extensionOf(stored.name)] ?? '',
    dirty: false,
    modified: false,
    origin: stored.origin ?? '',
    sourceTabId: stored.sourceTabId ?? null,
    mailKey: stored.mailKey,
    fileId: stored.fileId,
    tab,
    frame: null,
  });
  if (show) activate(id);
  return true;
}
async function closeDoc(id) {
  const doc = docs.get(id);
  if (!doc) return;
  if (doc.dirty) {
    activate(id);
    if (await ask({ message: t(`'${doc.name}'에 저장하지 않은 내용이 있습니다.`, `'${doc.name}' has unsaved changes.`), buttons: [t('계속 고치기', 'Keep editing'), t('저장하지 않고 닫기', 'Close without saving')], cancelId: 0 }) !== 1) return;
  }
  const order = [...docs.keys()];
  const partner = paired(id) ? (pair.a === id ? pair.b : pair.a) : null;
  const next = partner ?? order[order.indexOf(id) + 1] ?? order[order.indexOf(id) - 1] ?? null;
  if (paired(id)) pair = null;
  doc.frame?.remove();
  doc.tab.remove();
  docs.delete(id);
  if (doc.fileId) void editStatus(doc,false);
  params.delete('message');
  await dropDoc(id);
  if (active === id) active = next;
  render();
}

async function openFiles(files, beside = null) {
  const supported = files.filter((file) => isSupported(file.name));
  const zips = files.filter((file) => extensionOf(file.name) === 'zip');
  if (files.length && !supported.length && !zips.length) {
    await ask({ message: t('PDF, HWP, HWPX, XLSX 또는 ZIP 파일만 열 수 있습니다.', 'Only PDF, HWP, HWPX, XLSX, or ZIP files are supported.'), buttons: [t('확인', 'OK')] });
  }
  const added = [];
  for (const file of supported) {
    const id = await putDoc({ name: safeName(file.name), bytes: new Uint8Array(await file.arrayBuffer()), handle: file.handle ?? null, origin: '' });
    await addDoc(id, false);
    added.push(id);
  }
  for (const zipFile of zips) {
    try {
      let result = await extractOfficeDocs(zipFile);
      while (result.needPassword) {
        const password = prompt(`'${zipFile.name}'의 암호를 입력해 주세요.`);
        if (password === null) { result = { docs: [] }; break; }
        try {
          result = await extractOfficeDocs(zipFile, { password });
        } catch (error) {
          if (error instanceof WrongPassword) { alert('암호가 맞지 않습니다. 다시 입력해 주세요.'); continue; }
          throw error;
        }
      }
      if (!result.docs.length && !added.length) {
        await ask({ message: `'${zipFile.name}' 안에 열 수 있는 문서(PDF·HWP·HWPX·XLSX)가 없습니다.`, buttons: ['확인'] });
        continue;
      }
      for (const doc of result.docs) {
        const id = await putDoc({ name: doc.name, bytes: doc.bytes, handle: null, origin: safeName(zipFile.name) });
        await addDoc(id, false);
        added.push(id);
      }
    } catch (error) {
      await ask({ message: error instanceof ZipError ? error.message : `'${zipFile.name}' 압축을 풀지 못했습니다.`, buttons: ['확인'] });
    }
  }
  if (!added.length) return;
  activate(added.at(-1));
  if (beside) setPair(beside, added.at(-1));
  else if (!beside && zips.length && added.length === 2 && docs.size === 2) setPair(added[0], added[1]);
}
/** 파일 고르기 창은 누른 화면(iframe)에서 열어야 합니다. */
async function pickFiles(view = window) {
  const types = [{ description: '문서 및 ZIP', accept: { 'application/octet-stream': [...EXTENSIONS, 'zip'].map((ext) => `.${ext}`) } }];
  try {
    const handles = await view.showOpenFilePicker({ multiple: true, types });
    return await Promise.all(handles.map(async (handle) => Object.assign(await handle.getFile(), { handle })));
  } catch (error) {
    if (error.name === 'AbortError') return [];
    throw error;
  }
}
async function openDropped(transfer) {
  // 끌어 놓은 파일도 원래 자리에 저장할 수 있게 핸들을 받습니다. 이벤트가 끝나기 전에 요청해야 합니다.
  const items = [...transfer.items].filter((item) => item.kind === 'file');
  const files = await Promise.all(items.map((item) => {
    const file = item.getAsFile();
    return item.getAsFileSystemHandle().then((handle) => (handle?.kind === 'file' ? Object.assign(file, { handle }) : file), () => file);
  }));
  await openFiles(files.filter(Boolean));
}

function editStatus(doc, dirty) {
  return chrome.runtime.sendMessage({type:'mail-edit',id:doc.id,fileId:doc.fileId,dirty}).catch(() => {});
}
/** doc.html이 부르는 함수입니다. */
window.workspace = {
  openFiles, pickFiles, openDropped,
  update(id, change) {
    const doc = docs.get(id);
    if (!doc) return;
    if (doc.fileId && doc.dirty !== change.dirty) void editStatus(doc,change.dirty);
    Object.assign(doc, change);
    render(); // 막 열린 iframe에 나누기 표시도 붙입니다.
  },
  focused(id) { closeMenu(); if (docs.has(id) && active !== id) { active = id; render(); } },
};

// ── 메뉴, 나누기, 끌기 ──────────────────────────────────────
let menu = null;
function closeMenu() { menu?.remove(); menu = null; }
function openMenu(id, x, y) {
  closeMenu();
  menu = Object.assign(document.createElement('div'), { className: 'menu', role: 'menu' });
  const item = (label, action) => {
    const button = Object.assign(document.createElement('button'), { type: 'button', role: 'menuitem', textContent: label });
    button.onclick = () => { closeMenu(); void action(); };
    menu.append(button);
  };
  menu.append(Object.assign(document.createElement('p'), { textContent: t('이 탭과 한 화면에서 보기', 'Split view with this tab') }));
  for (const other of docs.values()) if (other.id !== id) item(other.name, () => setPair(id, other.id));
  item(t('다른 파일 열기…', 'Open another file…'), async () => openFiles(await pickFiles(), id));
  if (paired(id)) {
    item(pair.direction === 'side' ? t('위아래로 보기', 'Stack vertically') : t('좌우로 보기', 'Place side by side'), () => { pair.direction = pair.direction === 'side' ? 'stack' : 'side'; pair.ratio = .5; activate(id); });
    item(t('나누기 풀기', 'Exit split view'), () => { pair = null; render(); });
  }
  item(t('메일에 첨부…', 'Attach to mail…'), () => openAttachDialog({ docs, active, preselectIds: [id] }));
  item(t('탭 닫기', 'Close tab'), () => closeDoc(id));
  document.body.append(menu);
  menu.style.left = `${Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${Math.min(y, innerHeight - menu.offsetHeight - 8)}px`;
  menu.querySelector('button').focus();
}
addEventListener('pointerdown', (event) => { if (menu && !menu.contains(event.target)) closeMenu(); }, true);
addEventListener('keydown', (event) => { if (event.key === 'Escape') closeMenu(); });

$('#add').onclick = async () => openFiles(await pickFiles());
$('#attach-mail').onclick = () => void openAttachDialog({ docs, active });
$('#reply-mail').onclick = () => {
  const base = docs.get(active);
  const sameMail = new Map([...docs].filter(([,doc]) => doc.mailKey === base.mailKey));
  void openAttachDialog({docs:sameMail, active, replyTo:base});
};
$('#edit-preview').onclick = () => { preview = false; render(); };
$('#split').onclick = () => {
  if (paired(active)) { pair = null; render(); return; }
  const box = $('#split').getBoundingClientRect();
  openMenu(active, box.right - 220, box.bottom + 4);
};

function resize(ratio) { pair.ratio = Math.min(.8, Math.max(.2, ratio)); render(); }
divider.onpointerdown = (event) => { divider.setPointerCapture(event.pointerId); event.preventDefault(); };
divider.onpointermove = (event) => {
  if (!divider.hasPointerCapture(event.pointerId)) return;
  const box = panes.getBoundingClientRect();
  resize(pair.direction === 'side' ? (event.clientX - box.left) / box.width : (event.clientY - box.top) / box.height);
};
divider.ondblclick = () => resize(.5);
divider.onkeydown = (event) => {
  const step = { ArrowLeft: -.05, ArrowUp: -.05, ArrowRight: .05, ArrowDown: .05 }[event.key];
  if (step) { event.preventDefault(); resize(pair.ratio + step); }
};

let dragged = null;
for (const zone of zones.children) {
  zone.ondragover = (event) => { event.preventDefault(); zone.classList.add('over'); };
  zone.ondragleave = () => zone.classList.remove('over');
  zone.ondrop = (event) => {
    event.preventDefault();
    event.stopPropagation();
    zone.classList.remove('over');
    // 보고 있던 탭을 끌면 다음 탭과 나눕니다.
    const base = dragged !== active ? active : [...docs.keys()].find((id) => id !== dragged);
    if (dragged && base) setPair(base, dragged, zone.dataset.direction);
  };
}
addEventListener('dragover', (event) => event.preventDefault());
addEventListener('drop', (event) => { event.preventDefault(); if (dragged === null) void openDropped(event.dataTransfer); });
addEventListener('beforeunload', (event) => { if ([...docs.values()].some((doc) => doc.dirty)) event.preventDefault(); });

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || message.tabId !== tabId || preview) return undefined;
  if (message.type === 'mail-docs') {
    reply(Object.fromEntries([...docs.values()].filter(d => d.fileId).map(d => [d.fileId,d.id])));
    return undefined;
  }
  if (message.type === 'mail-show') {
    (async () => {
      for (const id of message.ids) {
        if (!docs.has(id) && !await addDoc(id,false)) return false;
        docs.get(id).sourceTabId = message.sourceTabId;
      }
      activate(message.ids[0]);
      if (message.split) setPair(...message.ids);
      return true;
    })().then(reply,() => reply(false));
    return true;
  }
  if (message.type !== 'add-doc') return undefined;
  addDoc(message.id).then(reply, () => reply(false));
  return true;
});

async function boot() {
  lang = await getLang();
  applyStaticTexts();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.language) {
      lang = resolveLang(changes.language.newValue);
      applyStaticTexts();
      render();
    }
  });
  tabId = (await chrome.tabs.getCurrent())?.id;
  const ids = params.getAll('doc');
  for (const id of ids) await addDoc(id, false);
  if (ids.length && !docs.size) params.set('message', '닫은 문서는 남겨 두지 않습니다. 메일에서 다시 열거나 파일을 골라 주세요.');
  const saved = JSON.parse(sessionStorage.getItem('layout') ?? 'null');
  if (saved?.pair && docs.has(saved.pair.a) && docs.has(saved.pair.b)) pair = saved.pair;
  active = docs.has(saved?.active) ? saved.active : docs.keys().next().value ?? null;
  if (params.has('pair') && ids.length === 2) setPair(...ids);
  for (const doc of docs.values()) if (doc.fileId) void editStatus(doc,false);
  render();
}
void boot();
