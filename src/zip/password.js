// 암호 입력 창. 암호는 압축을 푸는 데만 넘기고 어디에도 저장하지 않습니다.
import { applyDocumentLang, getLang, pick, resolveLang } from '../page/i18n.js';

const $ = (id) => document.getElementById(id);
const id = new URLSearchParams(location.search).get('id');

let openDocsMode = false;
let shown = [];
let lang = await getLang();
let currentOpt = {};

const t = (ko, en) => pick(lang, ko, en);

function applyStaticTexts() {
  applyDocumentLang(lang);
  document.title = t('암호 입력 · 일잘랩오피스', 'Enter Password · Iljallab Office');
  const header = document.querySelector('header');
  if (header) {
    const img = header.querySelector('img');
    header.replaceChildren(img, ' ' + t('일잘랩오피스', 'Iljallab Office'));
  }
  const h1 = document.querySelector('h1');
  if (h1) h1.textContent = t('암호가 걸린 압축 파일입니다', 'This ZIP archive is password-protected');
  const dangerSpan = $('danger')?.querySelector('span');
  if (dangerSpan) dangerSpan.textContent = t('보낸 사람을 확인할 수 없으면 풀지 말고 지우세요.', 'Do not extract if you cannot verify the sender.');
  const pwLabel = document.querySelector('label[for="password"]');
  if (pwLabel) pwLabel.textContent = t('압축 파일 암호', 'Archive password');
  const showLabel = document.querySelector('.zip-show');
  if (showLabel) {
    const cb = $('show');
    showLabel.replaceChildren(cb, ' ' + t('암호 보기', 'Show password'));
  }
  if (!$('cancel').disabled) $('cancel').textContent = t('나중에 하기', 'Later');
  const help = document.querySelector('.zip-help');
  if (help) help.textContent = t(
    '암호는 저장하지 않습니다. 창을 닫아도 팝업의 ‘ZIP 풀기’ 탭에서 다시 입력할 수 있습니다.',
    'Passwords are never saved. If you close this window, you can re-enter it in the popup Unzip tab.',
  );
  showMode(currentOpt);
  showRisky(shown);
}

function showRisky(risky) {
  $('danger').hidden = !risky.length;
  $('risky').textContent = t('실행될 수 있는 파일: ', 'Executable files: ') + risky.join(', ');
  $('submit').textContent = risky.length
    ? t('믿을 수 있어요, 풀기', 'Trust & Extract')
    : (openDocsMode ? t('문서 열기', 'Open docs') : t('압축 풀기', 'Extract'));
}

function showMode(opt) {
  currentOpt = opt || {};
  const box = $('modeBadge');
  box.replaceChildren();
  const labels = [];
  if (currentOpt.openDocs) labels.push([t('ZIP 속 문서 바로 열기', 'Open docs inside ZIP'), 'blue']);
  if (currentOpt.skipRisky) labels.push([t('안전한 파일만 풀기', 'Extract safe files only'), 'green']);
  if (Array.isArray(currentOpt.only) && currentOpt.only.length) labels.push([t(`선택한 ${currentOpt.only.length}개 파일`, `${currentOpt.only.length} selected file(s)`), 'blue']);
  box.hidden = !labels.length;
  for (const [text, color] of labels) {
    const span = document.createElement('span');
    span.className = 'zip-badge ' + color;
    span.textContent = text;
    box.append(span);
  }
}

function setBusy(busy) {
  for (const key of ['password', 'show', 'submit']) $(key).disabled = busy;
}

function finish(message) {
  setBusy(true);
  $('message').textContent = message;
  $('cancel').textContent = t('닫기', 'Close');
}

$('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const password = $('password').value;
  setBusy(true);
  $('submit').textContent = openDocsMode ? t('문서 여는 중…', 'Opening docs…') : t('푸는 중…', 'Extracting…');
  $('message').textContent = '';
  const reply = await chrome.runtime.sendMessage({ type: 'zip-unlock', id, password }).catch((error) => ({ ok: false, message: error.message }));
  if (reply?.ok) return window.close();
  showRisky(reply?.risky || shown);
  if (!reply?.retry) return finish(reply?.message || t('처리할 수 없습니다.', 'Cannot process archive.'));
  if (reply.risky) shown = reply.risky;
  setBusy(false);
  $('message').textContent = reply.message || '';
  if (reply.risky) $('cancel').focus();
  else $('password').select();
});

$('show').addEventListener('change', () => { $('password').type = $('show').checked ? 'text' : 'password'; });
$('cancel').addEventListener('click', () => window.close());

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.language) {
    lang = resolveLang(changes.language.newValue);
    applyStaticTexts();
  }
});

applyStaticTexts();

Promise.all([
  chrome.storage.local.get({ zipHistory: [] }),
  chrome.storage.session.get('zip-unlock-opt-' + id),
  chrome.runtime.sendMessage({ type: 'zip-mem-info', id }).catch(() => null),
]).then(([{ zipHistory }, session, mem]) => {
  const entry = mem?.entry || zipHistory.find((item) => item.id === id && item.path);
  if (!entry) return finish(t('이미 처리했거나 목록에서 지운 파일입니다.', 'This archive was already processed or removed.'));
  const opt = session['zip-unlock-opt-' + id] || (mem?.entry ? { openDocs: true } : {});
  openDocsMode = Boolean(opt.openDocs);
  $('name').textContent = entry.name;
  showMode(opt);
  shown = (opt.skipRisky || opt.openDocs) ? [] : (entry.risky || []);
  showRisky(shown);
});
