import { EXTENSIONS, isSupported } from '../page/formats.js';

const settings = await chrome.storage.local.get({ openDownloads: true, formats: EXTENSIONS, oneTab: true });
const toggle = document.getElementById('open-downloads');
const boxes = [...document.querySelectorAll('[name="format"]')];
const save = () => {
  boxes.forEach((box) => { box.disabled = !toggle.checked; });
  return chrome.storage.local.set({ openDownloads: toggle.checked, formats: boxes.filter((box) => box.checked).map((box) => box.value) });
};
toggle.checked = settings.openDownloads;
boxes.forEach((box) => { box.checked = settings.formats.includes(box.value); box.disabled = !toggle.checked; box.onchange = save; });
toggle.onchange = save;
const oneTab = document.getElementById('one-tab');
oneTab.checked = settings.oneTab;
oneTab.onchange = () => chrome.storage.local.set({ oneTab: oneTab.checked });

document.getElementById('open-file').onclick = () => { void chrome.tabs.create({ url: chrome.runtime.getURL('view.html') }); window.close(); };

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const here = document.getElementById('open-here');
if (/^https?:/.test(tab?.url ?? '') && isSupported(new URL(tab.url).pathname)) {
  here.hidden = false;
  here.onclick = async () => { await chrome.runtime.sendMessage({ type: 'open-url', url: tab.url, tabId: tab.id, tabTitle: tab.title ?? '', tabUrl: tab.url }).catch(() => {}); window.close(); };
}
