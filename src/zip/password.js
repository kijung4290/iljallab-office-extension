// 암호 입력 창. 암호는 압축을 푸는 데만 넘기고 어디에도 저장하지 않습니다.
const $ = (id) => document.getElementById(id);
const id = new URLSearchParams(location.search).get('id');

let openDocsMode = false;
let shown = [];

function showRisky(risky) {
  $('danger').hidden = !risky.length;
  $('risky').textContent = '실행될 수 있는 파일: ' + risky.join(', ');
  $('submit').textContent = risky.length
    ? '믿을 수 있어요, 풀기'
    : (openDocsMode ? '문서 열기' : '압축 풀기');
}

function showMode(opt) {
  const box = $('modeBadge');
  box.replaceChildren();
  const labels = [];
  if (opt.openDocs) labels.push(['ZIP 속 문서 바로 열기', 'blue']);
  if (opt.skipRisky) labels.push(['안전한 파일만 풀기', 'green']);
  if (Array.isArray(opt.only) && opt.only.length) labels.push([`선택한 ${opt.only.length}개 파일`, 'blue']);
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
  $('cancel').textContent = '닫기';
}

$('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const password = $('password').value;
  setBusy(true);
  $('submit').textContent = openDocsMode ? '문서 여는 중…' : '푸는 중…';
  $('message').textContent = '';
  const reply = await chrome.runtime.sendMessage({ type: 'zip-unlock', id, password }).catch((error) => ({ ok: false, message: error.message }));
  if (reply?.ok) return window.close();
  showRisky(reply?.risky || shown);
  if (!reply?.retry) return finish(reply?.message || '처리할 수 없습니다.');
  if (reply.risky) shown = reply.risky;
  setBusy(false);
  $('message').textContent = reply.message || '';
  if (reply.risky) $('cancel').focus();
  else $('password').select();
});

$('show').addEventListener('change', () => { $('password').type = $('show').checked ? 'text' : 'password'; });
$('cancel').addEventListener('click', () => window.close());

Promise.all([
  chrome.storage.local.get({ zipHistory: [] }),
  chrome.storage.session.get('zip-unlock-opt-' + id),
  chrome.runtime.sendMessage({ type: 'zip-mem-info', id }).catch(() => null),
]).then(([{ zipHistory }, session, mem]) => {
  const entry = mem?.entry || zipHistory.find((item) => item.id === id && item.path);
  if (!entry) return finish('이미 처리했거나 목록에서 지운 파일입니다.');
  const opt = session['zip-unlock-opt-' + id] || (mem?.entry ? { openDocs: true } : {});
  openDocsMode = Boolean(opt.openDocs);
  $('name').textContent = entry.name;
  showMode(opt);
  shown = (opt.skipRisky || opt.openDocs) ? [] : (entry.risky || []);
  showRisky(shown);
});
