import { EXTENSIONS, isSupported } from '../page/formats.js';
import { DEFAULTS, HISTORY, PROVIDERS, patternedName, settings } from '../page/mail-settings.js';

const $ = id => document.getElementById(id);
const prefs = await settings();
const notice = $('notice');
function updateExample() {
  const example = rule => patternedName('신청서.hwpx',prefs[rule],prefs.organization);
  $('example').textContent = '저장  ·  ' + example('savePattern') + '\n첨부  ·  ' + example('attachPattern');
}
async function save(key,value) {
  prefs[key] = value;
  updateExample();
  await chrome.storage.local.set({[key]:value});
}
for (const button of document.querySelectorAll('nav button')) button.onclick = () => {
  for (const item of document.querySelectorAll('nav button')) {
    item.setAttribute('aria-pressed',String(item === button));
    $(item.dataset.page).hidden = item !== button;
  }
  notice.hidden = true;
};
for (const [name,list] of [['formats',EXTENSIONS.map(ext => [ext,ext.toUpperCase()])],['providers',Object.entries(PROVIDERS)]]) {
  const field = $(name);
  for (const [key,title] of list) {
    const label = document.createElement('label');
    const input = Object.assign(document.createElement('input'),{type:'checkbox', name:name === 'formats' ? 'format' : 'provider',value:key,checked:prefs[name].includes(key)});
    input.onchange = () => save(name,Array.from(field.querySelectorAll(':checked'),box => box.value));
    label.append(input,title);
    field.append(label);
  }
}
for (const control of document.querySelectorAll('[role="switch"]')) {
  const key = {'open-downloads':'openDownloads','one-tab':'oneTab'}[control.id] || control.id;
  control.checked = prefs[key];
  control.onchange = () => save(key,control.checked);
}
for (const control of document.querySelectorAll('select')) {
  for (const [value,label] of Object.entries({original:'원본명',org:'기관명_원본명',date:'날짜_기관명_원본명',modified:'원본명_기관명_수정'})) {
    control.append(new Option(label,value));
  }
  control.value = prefs[control.id];
  control.onchange = () => save(control.id,control.value);
}
$('organization').value = prefs.organization;
$('organization').oninput = event => save('organization',event.target.value);
updateExample();
$('team').onclick = () => chrome.tabs.create({url:chrome.runtime.getURL('team.html')});
$('erase').onclick = async () => {
  if (!confirm('이 프로필의 열람·저장·답변 기록을 지울까요? 공유 폴더와 실제 메일은 유지됩니다.')) return;
  await chrome.storage.local.remove(Object.keys(await chrome.storage.local.get(null)).filter(k => k.startsWith(HISTORY)));
  notice.textContent = '내 기록을 지웠습니다.';
  notice.hidden = false;
};
$('reset').onclick = async () => {
  if (!confirm('표시와 파일명 설정을 초기화할까요? 기록과 공유 연결은 유지됩니다.')) return;
  await chrome.storage.local.set(DEFAULTS);
  location.reload();
};
$('open-file').onclick = () => { void chrome.tabs.create({ url: chrome.runtime.getURL('view.html') }); window.close(); };
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
if (/^https?:/.test(tab?.url ?? '') && isSupported(new URL(tab.url).pathname)) {
  $('open-here').hidden = false;
  $('open-here').onclick = async () => { await chrome.runtime.sendMessage({ type:'open-url',url:tab.url,tabId:tab.id,tabTitle:tab.title,tabUrl:tab.url }).catch(() => {}); window.close(); };
}
