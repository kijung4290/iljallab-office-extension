import { digest } from './mail-settings.js';
import { getTeam, setTeam } from './team.js';

const $ = id => document.getElementById(id);
const status = $('connection');
const input = $('account');
const feedback = $('account-feedback');
const listEl = $('account-list');
const emptyEl = $('account-empty');
const countEl = $('account-count');
const mode = { mode: 'readwrite' };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

let saved = null;
let allowed = false;
let draft = [];

function showFeedback(text, isError = false) {
  feedback.textContent = text;
  feedback.dataset.error = String(isError);
  feedback.hidden = !text;
}

function parseEmails(raw) {
  const tokens = raw.split(/[\s,;]+/).map(part => part.trim().toLowerCase()).filter(Boolean);
  const invalid = tokens.filter(token => !EMAIL_RE.test(token));
  return { emails: [...new Set(tokens)], invalid };
}

function currentAccounts() {
  return saved ? saved.accounts : draft;
}

async function mergeEmails(base, emails) {
  const next = base.map(item => ({ ...item }));
  let added = 0;
  let updated = 0;
  let duplicated = 0;
  for (const email of emails) {
    const hash = await digest(email);
    const existing = next.find(item => item.hash === hash);
    if (existing) {
      if (!existing.email) {
        existing.email = email;
        updated += 1;
      } else {
        duplicated += 1;
      }
      continue;
    }
    next.push({ hash, email });
    added += 1;
  }
  return { list: next, added, updated, duplicated };
}

function renderAccounts() {
  const accounts = currentAccounts();
  countEl.textContent = accounts.length ? `총 ${accounts.length}개` : '';
  countEl.hidden = !accounts.length;
  emptyEl.hidden = accounts.length > 0;
  listEl.hidden = !accounts.length;
  listEl.replaceChildren();
  for (const item of accounts) {
    const li = document.createElement('li');
    li.className = 'team-account-item';
    const label = document.createElement('span');
    label.className = 'team-account-email';
    label.textContent = item.email || `기존에 연결된 주소 (${item.hash.slice(0, 8)}…)`;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'link-button team-account-remove';
    remove.textContent = '삭제';
    remove.ariaLabel = `${label.textContent} 삭제`;
    remove.onclick = async () => {
      const next = currentAccounts().filter(entry => entry.hash !== item.hash);
      if (saved) {
        await setTeam({ dir: saved.dir, accounts: next });
        showFeedback('공용메일 주소를 목록에서 제거했습니다.');
        await refresh();
      } else {
        draft = next;
        showFeedback('');
        render();
      }
    };
    li.append(label, remove);
    listEl.append(li);
  }
}

function renderStatus() {
  const accounts = currentAccounts();
  $('connect').textContent = saved ? '공유 폴더 변경' : '공유 폴더 선택';
  $('grant').hidden = !saved || allowed;
  $('disconnect').hidden = !saved;
  if (!saved) {
    status.textContent = accounts.length
      ? `공유 폴더 연결 안 됨 · 공용메일 ${accounts.length}개 준비됨`
      : '공유 폴더 연결 안 됨';
    return;
  }
  if (!allowed) {
    status.textContent = `${saved.dir.name} · 권한 필요`;
    return;
  }
  status.textContent = accounts.length
    ? `${saved.dir.name} · 연결됨 (공용메일 ${accounts.length}개)`
    : `${saved.dir.name} · 폴더 연결됨 (공용메일 주소를 추가하세요)`;
}

function render() {
  renderAccounts();
  renderStatus();
}

async function refresh() {
  saved = await getTeam();
  allowed = Boolean(saved && await saved.dir.queryPermission(mode) === 'granted');
  render();
}

async function addFromInput() {
  const raw = input.value.trim();
  if (!raw) {
    showFeedback('추가할 공용메일 주소를 입력하세요.', true);
    input.focus();
    return false;
  }
  const { emails, invalid } = parseEmails(raw);
  if (invalid.length) {
    showFeedback(`올바른 메일 주소 형식이 아닙니다: ${invalid.join(', ')}`, true);
    input.focus();
    return false;
  }
  const merged = await mergeEmails(currentAccounts(), emails);
  if (saved) {
    await setTeam({ dir: saved.dir, accounts: merged.list });
    input.value = '';
    await refresh();
  } else {
    draft = merged.list;
    input.value = '';
    render();
  }
  if (merged.added) {
    const suffix = merged.duplicated ? ` (중복 ${merged.duplicated}개 제외)` : '';
    showFeedback(`공용메일 ${merged.added}개를 추가했습니다.${suffix}`);
  } else if (merged.updated) {
    showFeedback('기존 연결 주소 정보를 확인했습니다.');
  } else {
    showFeedback('이미 등록된 공용메일 주소입니다.', true);
  }
  return true;
}

$('add-account').onclick = () => { void addFromInput(); };
input.addEventListener('keydown', event => {
  if (event.key === 'Enter') {
    event.preventDefault();
    void addFromInput();
  }
});

$('connect').onclick = async () => {
  let accounts = currentAccounts();
  const raw = input.value.trim();
  if (raw) {
    const { emails, invalid } = parseEmails(raw);
    if (invalid.length) {
      showFeedback(`올바른 메일 주소 형식이 아닙니다: ${invalid.join(', ')}`, true);
      input.focus();
      return;
    }
    const merged = await mergeEmails(accounts, emails);
    accounts = merged.list;
  }
  if (!accounts.length) {
    showFeedback('먼저 공용메일 주소를 1개 이상 입력하세요.', true);
    input.focus();
    return;
  }
  showFeedback('');
  try {
    const root = await showDirectoryPicker(mode);
    const dir = await root.getDirectoryHandle('Iljallab-Replies', { create: true });
    await setTeam({ dir, accounts });
    draft = [];
    if (raw) input.value = '';
    await refresh();
  } catch (error) {
    if (error.name !== 'AbortError') status.textContent = '폴더를 연결할 수 없습니다. 쓰기 권한을 확인하세요.';
  }
};

$('disconnect').onclick = async () => {
  await setTeam(null);
  draft = [];
  showFeedback('');
  await refresh();
};

$('grant').onclick = async () => {
  if (await saved.dir.requestPermission(mode) === 'granted') await setTeam(saved);
  await refresh();
};

await refresh();
