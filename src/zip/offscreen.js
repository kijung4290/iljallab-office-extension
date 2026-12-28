// 화면에 보이지 않는 문서. 서비스 워커가 만들 수 없는 Blob 주소 생성과 로컬 file:// ZIP 읽기를 맡습니다.
import { WrongPassword } from './crypt.js';
import { extractOfficeDocs, isSupportedDocPath, findKey, listZip, readEntry, ZipError } from './zip.js';

let urls = [];

function fileUrl(path) {
  const slashed = encodeURI(path.replaceAll('\\', '/')).replaceAll('#', '%23').replaceAll('?', '%3F');
  return slashed.startsWith('//') ? 'file:' + slashed : 'file:///' + slashed;
}

async function open(path) {
  let blob;
  try { blob = await (await fetch(fileUrl(path))).blob(); } catch { throw new ZipError('압축 파일을 읽을 수 없습니다. 옮겼거나 지웠을 수 있어요.'); }
  return { blob, listing: await listZip(blob) };
}

async function exists(path) {
  try { await (await fetch(fileUrl(path) + '/')).text(); return true; } catch { return false; }
}

const summary = ({ files, bytes }) => {
  const riskyFiles = files.filter((file) => file.risky);
  const docFiles = files.filter((file) => !file.risky && isSupportedDocPath(file.path));
  return {
    files: files.length,
    bytes,
    names: files.slice(0, 100).map((file) => file.path.slice(0, 300)),
    risky: riskyFiles.map((file) => file.path.split('/').pop()).slice(0, 5),
    riskyCount: riskyFiles.length,
    riskyPaths: riskyFiles.map((file) => file.path).slice(0, 100),
    docPaths: docFiles.map((file) => file.path).slice(0, 50),
    docCount: docFiles.length,
    locked: files.some((file) => file.encrypted),
  };
};

function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function folderBaseName(name, items, smartFolder) {
  const base = String(name || '압축').replace(/\.zip$/i, '').replace(/[. ]+$/, '') || '압축';
  if (smartFolder && items.length === 1 && !items[0].path.includes('/')) return '';
  const top = items[0].path.split('/')[0];
  const singleFolder = items.every((item) => item.path.startsWith(top + '/'));
  if (singleFolder) {
    if (smartFolder) {
      items.forEach((item) => { item.path = item.path.slice(top.length + 1); });
      return top;
    }
    const same = [base, base.replace(/ \(\d+\)$/, '')].some((n) => n.toLowerCase() === top.toLowerCase());
    if (same) items.forEach((item) => { item.path = item.path.slice(top.length + 1); });
  }
  return base;
}

const commands = {
  async inspect({ path }) {
    return summary((await open(path)).listing);
  },
  async prepareBytes({ name, base64, password = '', smartFolder = true, skipRisky = true }) {
    const blob = new Blob([base64ToBytes(base64)], { type: 'application/zip' });
    const listing = await listZip(blob);
    const info = summary(listing);
    const selected = listing.files.filter((file) => !skipRisky || !file.risky);
    if (!selected.length) throw new ZipError('안전하게 풀 수 있는 파일이 없습니다.');
    const targetLocked = selected.some((file) => file.encrypted);
    if (targetLocked && !password) return { ...info, needPassword: true };
    const skipped = listing.skipped + (listing.files.length - selected.length);
    try {
      const found = targetLocked ? await findKey(blob, selected, password) : {};
      const items = [];
      for (const file of selected) {
        const url = URL.createObjectURL(file === found.file ? found.data : await readEntry(blob, file, found.key));
        urls.push(url);
        items.push({ path: file.path, url });
      }
      return { ...info, items, skipped, folder: folderBaseName(name, items, smartFolder) };
    } catch (error) {
      if (!(error instanceof WrongPassword)) throw error;
      await commands.release();
      return { ...info, wrongPassword: true };
    }
  },
  async prepare({ path, allowRisky, password, smartFolder = true, skipRisky = false, only = null }) {
    const { blob, listing } = await open(path);
    const info = summary(listing);
    const onlySet = Array.isArray(only) && only.length ? new Set(only.map((name) => name.replaceAll('\\', '/'))) : null;
    const selected = listing.files.filter((file) => (!onlySet || onlySet.has(file.path)) && (!skipRisky || !file.risky));
    if (!selected.length) throw new ZipError('선택하거나 안전하게 풀 수 있는 파일이 없습니다.');
    const targetRisky = selected.filter((file) => file.risky);
    if (targetRisky.length && !allowRisky) return { ...info, held: true };
    const targetLocked = selected.some((file) => file.encrypted);
    if (targetLocked && !password) return { ...info, needPassword: true };
    const skipped = listing.skipped + (listing.files.length - selected.length);
    try {
      return await unpack(path, blob, selected, skipped, info, password, smartFolder);
    } catch (error) {
      if (!(error instanceof WrongPassword)) throw error;
      await commands.release();
      return { ...info, wrongPassword: true };
    }
  },
  async readDocs({ path, password = '', only = null, allowedFormats = null }) {
    const { blob, listing } = await open(path);
    const info = summary(listing);
    try {
      const result = await extractOfficeDocs(blob, { password, only, allowedFormats });
      if (result.needPassword) return { ...info, needPassword: true };
      return {
        ...info,
        docs: result.docs.map(({ name, path: docPath, bytes }) => ({ name, path: docPath, base64: bytesToBase64(bytes) })),
        truncated: result.truncated || 0,
      };
    } catch (error) {
      if (error instanceof WrongPassword) return { ...info, wrongPassword: true };
      throw error;
    }
  },
  async release() {
    urls.forEach((url) => URL.revokeObjectURL(url));
    urls = [];
    return {};
  },
};

async function unpack(path, blob, files, skipped, info, password, smartFolder) {
  const locked = files.some((file) => file.encrypted);
  const found = locked ? await findKey(blob, files, password) : {};
  const items = [];
  for (const file of files) {
    const url = URL.createObjectURL(file === found.file ? found.data : await readEntry(blob, file, found.key));
    urls.push(url);
    items.push({ path: file.path, url });
  }
  return { ...info, items, skipped, folder: await folderName(path, items, smartFolder) };
}

async function folderName(path, items, smartFolder) {
  const cut = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'));
  const dir = path.slice(0, cut + 1);
  const base = path.slice(cut + 1).replace(/\.zip$/i, '').replace(/[. ]+$/, '') || '압축';

  if (smartFolder && items.length === 1 && !items[0].path.includes('/')) return '';

  const top = items[0].path.split('/')[0];
  const singleFolder = items.every((item) => item.path.startsWith(top + '/'));
  if (singleFolder) {
    if (smartFolder) {
      items.forEach((item) => { item.path = item.path.slice(top.length + 1); });
      let name = top;
      for (let i = 2; i < 1000 && await exists(dir + name); i++) name = `${top} (${i})`;
      return name;
    }
    const same = [base, base.replace(/ \(\d+\)$/, '')].some((name) => name.toLowerCase() === top.toLowerCase());
    if (same) items.forEach((item) => { item.path = item.path.slice(top.length + 1); });
  }

  let name = base;
  for (let i = 2; i < 1000 && await exists(dir + name); i++) name = `${base} (${i})`;
  return name;
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || message.target !== 'offscreen') return;
  const port = chrome.runtime.connect({ name: 'zip-busy' });
  const timer = setInterval(() => port.postMessage(0), 15000);
  commands[message.cmd](message)
    .then((result) => ({ ok: true, ...result }), (error) => {
      commands.release();
      return { ok: false, message: error instanceof ZipError ? error.message : `압축을 풀지 못했습니다. (${error.name})` };
    })
    .then((reply) => { clearInterval(timer); port.disconnect(); respond(reply); });
  return true;
});
