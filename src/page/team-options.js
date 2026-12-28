import { digest } from './mail-settings.js';
import { getTeam, setTeam } from './team.js';

const $ = id => document.getElementById(id);
const status = $('connection');
const input = $('account');
const mode = { mode: 'readwrite' };
let saved;
async function refresh() {
  saved = await getTeam();
  const allowed = saved && await saved.dir.queryPermission(mode) === 'granted';
  $('grant').hidden = !saved || allowed;
  $('disconnect').hidden = !saved;
  status.textContent = !saved ? '공유 폴더 연결 안 됨' : saved.dir.name + (allowed ? ' · 연결됨' : ' · 권한 필요');
}
$('connect').onclick = async () => {
  if (!input.reportValidity()) return;
  const email = input.value.trim().toLowerCase();
  try {
    const root = await showDirectoryPicker(mode);
    const dir = await root.getDirectoryHandle('Iljallab-Replies', { create: true });
    await setTeam({ dir, account: await digest(email) });
    input.value = '';
    await refresh();
  } catch (error) { if (error.name !== 'AbortError') status.textContent = '폴더를 연결할 수 없습니다. 쓰기 권한을 확인하세요.'; }
};
$('disconnect').onclick = async () => { await setTeam(null); await refresh(); };
$('grant').onclick = async () => {
  if (await saved.dir.requestPermission(mode) === 'granted') await setTeam(saved);
  await refresh();
};
await refresh();
