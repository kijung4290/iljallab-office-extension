import { validKey } from './mail-settings.js';

// 문서·첨부의 임시 저장소와 수명을 분리합니다. 공유 폴더 핸들은 확장 내부에만 둡니다.
async function connection(value) {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open('iljallab-team', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('settings');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('settings', value === undefined ? 'readonly' : 'readwrite');
      const store = tx.objectStore('settings');
      const request = value === undefined ? store.get('team') : value ? store.put(value, 'team') : store.delete('team');
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

export function normalizeTeam(raw) {
  if (!raw?.dir) return null;
  const items = Array.isArray(raw.accounts)
    ? raw.accounts
    : raw.account ? [{ hash: raw.account, email: '' }] : [];
  const accounts = [];
  const seen = new Set();
  for (const item of items) {
    const hash = typeof item === 'string' ? item : item?.hash;
    if (!validKey(hash) || seen.has(hash)) continue;
    seen.add(hash);
    const email = typeof item === 'object' && typeof item.email === 'string' ? item.email.trim().toLowerCase() : '';
    accounts.push({ hash, email });
  }
  return { dir: raw.dir, accounts };
}

export const getTeam = async () => normalizeTeam(await connection());
export async function setTeam(value) {
  const normalized = normalizeTeam(value);
  await connection(normalized);
  const hashes = normalized ? normalized.accounts.map(item => item.hash) : [];
  await chrome.storage.local.set({
    sharedAccounts: hashes,
    sharedAccount: hashes[0] || '',
    teamRevision: Date.now(),
  });
}

export function normalizeStatus(data) {
  if (!data || !['manual', 'sent', 'clear'].includes(data.kind) ||
      !Number.isSafeInteger(data.at) || data.at <= 0 || data.at > Date.now() + 60000) return null;
  return { kind: data.kind, at: data.at };
}

// 메일별로 따로 기록해 다른 직원이 다른 메일을 처리해도 덮어쓰지 않습니다.
export async function teamRecord(dir, key, value) {
  if (!validKey(key)) throw new Error('메일 식별 정보가 없습니다.');
  const name = 'reply-' + key + '.json';
  if (value) {
    const clean = normalizeStatus(value);
    if (!clean) throw new Error('올바른 답변 기록이 아닙니다.');
    const file = await dir.getFileHandle(name, { create: true });
    const writer = await file.createWritable();
    try { await writer.write(JSON.stringify(clean)); await writer.close(); }
    catch (err) { await writer.abort().catch(() => {}); throw err; }
    return clean;
  }
  let handle;
  try { handle = await dir.getFileHandle(name); }
  catch (err) { if (err.name === 'NotFoundError') return null; throw err; }
  const file = await handle.getFile();
  if (file.size > 512) throw new Error('공유 기록의 크기를 확인하세요.');
  const result = normalizeStatus(JSON.parse(await file.text()));
  if (!result) throw new Error('공유 기록을 읽을 수 없습니다.');
  return result;
}

export async function exchange({ account, keys, value }) {
  if (!validKey(account) || !Array.isArray(keys) || keys.length > 100 || keys.some(k => !validKey(k)) ||
      (value && keys.length !== 1)) throw new Error('공유할 메일을 확인할 수 없습니다.');
  const team = await getTeam();
  if (!team || !team.accounts.some(item => item.hash === account)) throw new Error('연결된 공용메일이 아닙니다.');
  if (await team.dir.queryPermission({ mode: 'readwrite' }) !== 'granted') throw new Error('공유 폴더 권한을 다시 허용하세요.');
  const result = {};
  for (let i = 0; i < keys.length; i += 8) {
    await Promise.all(keys.slice(i, i + 8).map(async key => { result[key] = await teamRecord(team.dir, key, value); }));
  }
  return result;
}
