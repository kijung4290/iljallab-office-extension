import { EXTENSIONS, isSupported } from '../page/formats.js';
import { DEFAULTS, HISTORY, PROVIDERS, PROVIDERS_EN, patternedName, sharedAccountsOf } from '../page/mail-settings.js';
import { applyDocumentLang, isEnglish, pick, resolveLang } from '../page/i18n.js';
import { ZIP_DEFAULTS } from '../zip/settings.js';
import { initZipTab } from './zip-tab.js';

const $ = (id) => document.getElementById(id);
const prefs = await chrome.storage.local.get({ ...DEFAULTS, ...ZIP_DEFAULTS, sharedAccount: '', sharedAccounts: [] });
const notice = $('notice');

let lang = resolveLang(prefs.language);

function t(ko, en) {
  return pick(lang, ko, en);
}

function updateExample() {
  const sample = t('신청서.hwpx', 'application.hwpx');
  const example = (rule) => patternedName(sample, prefs[rule], prefs.organization);
  $('example').textContent = `${t('저장', 'Save')}  ·  ${example('savePattern')}\n${t('첨부', 'Attach')}  ·  ${example('attachPattern')}`;
}

function updateTeamButton() {
  const sharedCount = sharedAccountsOf(prefs).length;
  $('team').textContent = sharedCount
    ? t(`공유 폴더 설정 (공용메일 ${sharedCount}개)`, `Shared folder settings (${sharedCount} shared)`)
    : t('공유 폴더 설정', 'Shared folder settings');
}

function populatePatterns() {
  const labels = isEnglish(lang)
    ? { original: 'Original name', org: 'Org_Original', date: 'Date_Org_Original', modified: 'Original_Org_edited' }
    : { original: '원본명', org: '기관명_원본명', date: '날짜_기관명_원본명', modified: '원본명_기관명_수정' };
  for (const id of ['savePattern', 'attachPattern']) {
    const control = $(id);
    control.replaceChildren();
    for (const [value, label] of Object.entries(labels)) {
      control.append(new Option(label, value));
    }
    control.value = prefs[id];
  }
}

function populateLanguageSelect() {
  const select = $('language');
  select.replaceChildren(
    new Option(t('자동 (브라우저 언어)', 'Auto (Browser language)'), 'auto'),
    new Option('한국어', 'ko'),
    new Option('English', 'en'),
  );
  select.value = prefs.language || 'auto';
}

function renderProviders() {
  const field = $('providers');
  const legend = $('leg-providers');
  field.replaceChildren(legend);
  const map = isEnglish(lang) ? PROVIDERS_EN : PROVIDERS;
  for (const [key, title] of Object.entries(map)) {
    const label = document.createElement('label');
    const input = Object.assign(document.createElement('input'), {
      type: 'checkbox',
      name: 'provider',
      value: key,
      checked: prefs.providers.includes(key),
    });
    input.onchange = () => save('providers', Array.from(field.querySelectorAll(':checked'), (box) => box.value));
    label.append(input, title);
    field.append(label);
  }
}

function applyTexts() {
  lang = resolveLang(prefs.language);
  applyDocumentLang(lang);
  document.title = t('일잘랩오피스', 'Iljallab Office');
  $('brand-title').textContent = t('일잘랩오피스', 'Iljallab Office');
  $('lang-toggle').textContent = isEnglish(lang) ? '한글' : 'EN';
  $('lang-toggle').title = isEnglish(lang) ? '한국어로 전환' : 'Switch to English';
  $('open-here').textContent = t('지금 보는 문서 고치기', 'Edit current document');
  $('open-file').textContent = t('내 컴퓨터의 파일 열기 (문서·ZIP)', 'Open local file (Docs · ZIP)');
  $('nav-mail').textContent = t('붙임자료', 'Attachments');
  $('nav-zip').textContent = t('ZIP 풀기', 'Unzip');
  $('nav-reply').textContent = t('답변 관리', 'Replies');
  $('nav-save').textContent = t('저장·설정', 'Settings');

  $('lbl-mailButtons').textContent = t('파일 옆에 일잘랩 열기', 'Show Open button next to attachments');
  $('lbl-zipMailButton').textContent = t('ZIP 옆에 압축 풀고 열기', 'Show Unzip & Open on ZIP attachments');
  $('lbl-bulk').textContent = t('모두 열기·선택·나란히 보기', 'Open all, select & split view');
  $('lbl-preview').textContent = t('미리보기', 'Preview button');
  $('lbl-fileHistory').textContent = t('내 문서 작업 상태 표시', 'Show my document status');
  $('leg-formats').textContent = t('열 수 있는 문서', 'Supported formats');
  $('lbl-open-downloads').textContent = t('내려받을 때 자동으로 열기', 'Auto-open downloaded documents');
  $('lbl-one-tab').textContent = t('열린 편집기에 탭으로 모으기', 'Group tabs in open editor');

  $('lbl-zipEnabled').textContent = t('ZIP 자동 압축 풀기', 'Auto-extract downloaded ZIPs');
  $('zip-setup-title').textContent = t('처음 한 번만 켜 주세요', 'One-time setup required');
  $('zip-setup-desc').innerHTML = t(
    '받은 ZIP을 자동으로 풀려면 확장 설정에서 <b>파일 URL에 대한 액세스 허용</b>을 켜야 합니다. (메일의 ‘압축 풀고 열기’는 이 설정 없이도 됩니다.)',
    'Enable <b>Allow access to file URLs</b> in Chrome extension settings to auto-extract downloaded ZIPs. (Mail “Unzip & Open” works without it.)',
  );
  $('zip-open-settings').textContent = t('설정 화면 열기', 'Open extension settings');
  $('zip-waiting-title').textContent = t('확인을 기다리는 파일', 'Waiting for confirmation');
  $('zip-history-title').textContent = t('최근 ZIP 기록', 'Recent ZIP activity');
  $('zip-clear').textContent = t('기록 지우기', 'Clear history');
  $('zip-empty').textContent = t(
    '크롬에서 ZIP 파일을 내려받으면 여기에서 풀기 상태와 기록을 확인할 수 있습니다.',
    'Downloaded ZIP files and extraction status will appear here.',
  );
  $('zip-details-summary').textContent = t('ZIP 세부 설정', 'ZIP extraction options');
  $('lbl-zipMode-auto').textContent = t('바로 풀기', 'Extract immediately');
  $('lbl-zipMode-ask').textContent = t('확인하고 풀기', 'Ask before extracting');
  $('lbl-zipSmartFolder').textContent = t('알아서 폴더 정리', 'Smart folder cleanup');
  $('lbl-zipOpenDocs').textContent = t('ZIP 속 문서도 바로 열기', 'Also open docs inside ZIP');
  $('lbl-zipAskRisky').textContent = t('실행 파일이 있으면 먼저 묻기', 'Warn on executable files');
  $('lbl-zipRemove').textContent = t('풀고 나면 압축 파일 지우기', 'Delete ZIP after extracting');
  $('lbl-zipAutoOpen').textContent = t('풀고 나면 폴더 바로 열기', 'Open folder when done');
  $('lbl-zipNotify').textContent = t('완료 알림', 'Completion notification');
  $('lbl-zipSiteRule').textContent = t('사이트 규칙', 'Site rules');
  $('lbl-zipRule-exclude').textContent = t('제외할 사이트만 건너뛰기', 'Skip excluded sites');
  $('lbl-zipRule-include').textContent = t('믿는 사이트만 바로 풀기', 'Auto-extract trusted sites only');
  $('zipExcluded').placeholder = t('예: example.com', 'e.g. example.com');
  $('zipTrusted').placeholder = t('예: mail.daum.net', 'e.g. mail.google.com');

  $('lbl-replies').textContent = t('메일에 답변 상태 표시', 'Show reply status in mail');
  $('lbl-list').textContent = t('메일 목록에 상태와 문서 형식 표시', 'Show status & format badges in list');
  $('lbl-dates').textContent = t('답변 날짜와 시각 표시', 'Show reply date & time');
  $('leg-providers').textContent = t('사용할 웹메일', 'Enabled webmail services');
  $('reply-help').textContent = t(
    '공용메일에서 확인되는 답장은 다른 직원의 PC에도 표시됩니다. 직접 표시한 완료 기록은 같은 공유 폴더를 연결한 PC에서 볼 수 있습니다.',
    'Replies detected in shared mailboxes appear on teammates’ PCs. Manual completion marks sync via a shared local/network folder.',
  );

  $('lbl-language').textContent = t('언어 / Language', 'Language / 언어');
  $('lbl-organization').textContent = t('기관명', 'Organization name');
  $('organization').placeholder = t('기관명 입력', 'Optional prefix');
  $('lbl-savePattern').textContent = t('PC에 저장할 때', 'Filename when saving to PC');
  $('lbl-attachPattern').textContent = t('메일에 첨부할 때', 'Filename when attaching to mail');
  $('erase').textContent = t('내 기록 삭제', 'Clear my history');
  $('reset').textContent = t('설정 초기화', 'Reset settings');

  renderProviders();
  populateLanguageSelect();
  populatePatterns();
  updateExample();
  updateTeamButton();
}

async function save(key, value) {
  prefs[key] = value;
  updateExample();
  await chrome.storage.local.set({ [key]: value });
}

function selectPage(page) {
  for (const item of document.querySelectorAll('nav button')) {
    const active = item.dataset.page === page;
    item.setAttribute('aria-pressed', String(active));
    $(item.dataset.page).hidden = !active;
  }
  notice.hidden = true;
}

for (const button of document.querySelectorAll('nav button')) {
  button.onclick = () => selectPage(button.dataset.page);
}

const formatsField = $('formats');
for (const ext of EXTENSIONS) {
  const label = document.createElement('label');
  const input = Object.assign(document.createElement('input'), {
    type: 'checkbox',
    name: 'format',
    value: ext,
    checked: prefs.formats.includes(ext),
  });
  input.onchange = () => save('formats', Array.from(formatsField.querySelectorAll(':checked'), (box) => box.value));
  label.append(input, ext.toUpperCase());
  formatsField.append(label);
}

const zipSwitchKeys = new Set(['zipEnabled', 'zipSmartFolder', 'zipOpenDocs', 'zipAskRisky', 'zipRemove', 'zipAutoOpen', 'zipNotify']);
for (const control of document.querySelectorAll('[role="switch"]')) {
  if (zipSwitchKeys.has(control.id)) continue;
  const key = { 'open-downloads': 'openDownloads', 'one-tab': 'oneTab' }[control.id] || control.id;
  control.checked = prefs[key];
  control.onchange = () => save(key, control.checked);
}

for (const id of ['savePattern', 'attachPattern']) {
  $(id).onchange = () => save(id, $(id).value);
}

$('language').onchange = async () => {
  prefs.language = $('language').value;
  await chrome.storage.local.set({ language: prefs.language });
  applyTexts();
};

$('lang-toggle').onclick = async () => {
  const next = isEnglish(lang) ? 'ko' : 'en';
  prefs.language = next;
  await chrome.storage.local.set({ language: next });
  applyTexts();
};

$('organization').value = prefs.organization;
$('organization').oninput = (event) => save('organization', event.target.value);

$('team').onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('team.html') });
$('erase').onclick = async () => {
  if (!confirm(t(
    '이 프로필의 열람·저장·답변 기록과 ZIP 기록을 지울까요? 공유 폴더와 실제 메일은 유지됩니다.',
    'Clear your local document, reply, and ZIP history? Shared folder records and actual emails are not affected.',
  ))) return;
  const keys = Object.keys(await chrome.storage.local.get(null)).filter((k) => k.startsWith(HISTORY) || k === 'zipHistory');
  await chrome.storage.local.remove(keys);
  notice.textContent = t('내 기록을 지웠습니다.', 'Local history cleared.');
  notice.hidden = false;
};
$('reset').onclick = async () => {
  if (!confirm(t(
    '표시·파일명·ZIP 설정을 초기화할까요? 기록과 공유 연결은 유지됩니다.',
    'Reset display, filename, and ZIP settings? Your history and shared folder connection will be kept.',
  ))) return;
  await chrome.storage.local.set({ ...DEFAULTS, ...ZIP_DEFAULTS });
  location.reload();
};
$('open-file').onclick = () => { void chrome.tabs.create({ url: chrome.runtime.getURL('view.html') }); window.close(); };

applyTexts();
initZipTab();
if (location.hash === '#zip') selectPage('zip');

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.language) {
    prefs.language = changes.language.newValue ?? 'auto';
    applyTexts();
  }
  if (changes.sharedAccounts || changes.sharedAccount) {
    if (changes.sharedAccounts) prefs.sharedAccounts = changes.sharedAccounts.newValue || [];
    if (changes.sharedAccount) prefs.sharedAccount = changes.sharedAccount.newValue || '';
    updateTeamButton();
  }
});

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
if (/^https?:/.test(tab?.url ?? '') && isSupported(new URL(tab.url).pathname)) {
  $('open-here').hidden = false;
  $('open-here').onclick = async () => {
    await chrome.runtime.sendMessage({ type: 'open-url', url: tab.url, tabId: tab.id, tabTitle: tab.title, tabUrl: tab.url }).catch(() => {});
    window.close();
  };
}
