import { digest } from './mail-settings.js';
import { getTeam, setTeam } from './team.js';
import { applyDocumentLang, getLang, isEnglish, pick, resolveLang } from './i18n.js';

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
let lang = await getLang();

const t = (ko, en) => pick(lang, ko, en);

function applyStaticTexts() {
  applyDocumentLang(lang);
  document.title = t('공용메일 연결 · 일잘랩오피스', 'Shared Mailbox Sync · Iljallab Office');
  $('team-brand').textContent = t('일잘랩오피스', 'Iljallab Office');
  $('lang-toggle').textContent = isEnglish(lang) ? '한글' : 'EN';
  $('team-title').textContent = t('답변 완료 기록 공유', 'Share Reply Status Across Team');
  $('team-intro').textContent = t(
    '같은 공용메일에서 확인되는 답장 표시는 연결 없이도 보입니다. 웹메일에 표시가 남지 않는 경우에는 직원 모두가 같은 내부 공유 폴더를 선택하세요.',
    'Replies shown by your webmail appear automatically. To also share manual reply marks across teammates, select the same shared network folder on each PC.',
  );
  $('account-heading').textContent = t('공용메일 주소', 'Shared mailbox addresses');
  input.placeholder = t('office@example.org (쉼표로 여러 개 입력 가능)', 'office@example.org (comma-separated supported)');
  $('add-account').textContent = t('추가', 'Add');
  emptyEl.textContent = t(
    '등록된 공용메일 주소가 없습니다. 여러 공용메일을 추가해 하나의 공유 폴더에 함께 연결할 수 있습니다.',
    'No shared mailbox addresses added yet. You can add multiple addresses to one shared folder.',
  );
  $('team-privacy').innerHTML = t(
    '현재 로그인한 주소가 위 목록에 있을 때만 공유합니다. <strong>답변 완료와 해제 기록</strong>에는 계정과 메일을 조합한 해시 코드와 처리 방식, 시각만 들어가므로 같은 폴더에서도 메일함이 서로 섞이지 않습니다.',
    'Sync only runs when the signed-in email matches one of the addresses above. <strong>Reply records</strong> store only a hashed ID, action type, and timestamp — keeping mailboxes isolated in the same folder.',
  );
  $('team-folder-tip').textContent = t(
    '직원만 접근할 수 있는 내부 공유 드라이브의 전용 빈 폴더를 사용하세요. 개인 폴더를 고르면 다른 PC에서 보이지 않습니다.',
    'Choose a dedicated folder on an internal shared drive accessible only to your team. A local personal folder will not sync with other PCs.',
  );
  $('grant').textContent = t('권한 다시 허용', 'Re-grant folder access');
  $('disconnect').textContent = t('이 PC 연결 해제', 'Disconnect this PC');
  $('team-note').textContent = t(
    '연결을 해제하거나 개인 기록을 지워도 공유 폴더의 기존 기록은 남습니다.',
    'Disconnecting or clearing local history does not delete existing records in the shared folder.',
  );
}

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
  countEl.textContent = accounts.length ? t(`총 ${accounts.length}개`, `${accounts.length} total`) : '';
  countEl.hidden = !accounts.length;
  emptyEl.hidden = accounts.length > 0;
  listEl.hidden = !accounts.length;
  listEl.replaceChildren();
  for (const item of accounts) {
    const li = document.createElement('li');
    li.className = 'team-account-item';
    const label = document.createElement('span');
    label.className = 'team-account-email';
    label.textContent = item.email || t(`기존에 연결된 주소 (${item.hash.slice(0, 8)}…)`, `Previously linked address (${item.hash.slice(0, 8)}…)`);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'link-button team-account-remove';
    remove.textContent = t('삭제', 'Remove');
    remove.ariaLabel = `${label.textContent} ${t('삭제', 'remove')}`;
    remove.onclick = async () => {
      const next = currentAccounts().filter(entry => entry.hash !== item.hash);
      if (saved) {
        await setTeam({ dir: saved.dir, accounts: next });
        showFeedback(t('공용메일 주소를 목록에서 제거했습니다.', 'Removed address from the list.'));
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
  $('connect').textContent = saved ? t('공유 폴더 변경', 'Change shared folder') : t('공유 폴더 선택', 'Select shared folder');
  $('grant').hidden = !saved || allowed;
  $('disconnect').hidden = !saved;
  if (!saved) {
    status.textContent = accounts.length
      ? t(`공유 폴더 연결 안 됨 · 공용메일 ${accounts.length}개 준비됨`, `Not connected · ${accounts.length} address(es) ready`)
      : t('공유 폴더 연결 안 됨', 'Shared folder not connected');
    return;
  }
  if (!allowed) {
    status.textContent = `${saved.dir.name} · ${t('권한 필요', 'Permission required')}`;
    return;
  }
  status.textContent = accounts.length
    ? `${saved.dir.name} · ${t(`연결됨 (공용메일 ${accounts.length}개)`, `Connected (${accounts.length} shared)`)}`
    : `${saved.dir.name} · ${t('폴더 연결됨 (공용메일 주소를 추가하세요)', 'Folder connected (add a mailbox address)')}`;
}

function render() {
  applyStaticTexts();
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
    showFeedback(t('추가할 공용메일 주소를 입력하세요.', 'Enter a shared mailbox address to add.'), true);
    input.focus();
    return false;
  }
  const { emails, invalid } = parseEmails(raw);
  if (invalid.length) {
    showFeedback(t(`올바른 메일 주소 형식이 아닙니다: ${invalid.join(', ')}`, `Invalid email format: ${invalid.join(', ')}`), true);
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
    const suffix = merged.duplicated
      ? t(` (중복 ${merged.duplicated}개 제외)`, ` (${merged.duplicated} duplicate skipped)`)
      : '';
    showFeedback(t(`공용메일 ${merged.added}개를 추가했습니다.${suffix}`, `Added ${merged.added} address(es).${suffix}`));
  } else if (merged.updated) {
    showFeedback(t('기존 연결 주소 정보를 확인했습니다.', 'Confirmed previously linked address.'));
  } else {
    showFeedback(t('이미 등록된 공용메일 주소입니다.', 'This address is already in the list.'), true);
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

$('lang-toggle').onclick = async () => {
  lang = isEnglish(lang) ? 'ko' : 'en';
  await chrome.storage.local.set({ language: lang });
  render();
};

$('connect').onclick = async () => {
  let accounts = currentAccounts();
  const raw = input.value.trim();
  if (raw) {
    const { emails, invalid } = parseEmails(raw);
    if (invalid.length) {
      showFeedback(t(`올바른 메일 주소 형식이 아닙니다: ${invalid.join(', ')}`, `Invalid email format: ${invalid.join(', ')}`), true);
      input.focus();
      return;
    }
    const merged = await mergeEmails(accounts, emails);
    accounts = merged.list;
  }
  if (!accounts.length) {
    showFeedback(t('먼저 공용메일 주소를 1개 이상 입력하세요.', 'Add at least one shared mailbox address first.'), true);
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
    if (error.name !== 'AbortError') status.textContent = t('폴더를 연결할 수 없습니다. 쓰기 권한을 확인하세요.', 'Could not connect folder. Check write permissions.');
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

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.language) {
    lang = resolveLang(changes.language.newValue);
    render();
  }
});

await refresh();
