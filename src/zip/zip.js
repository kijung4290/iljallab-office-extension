// ZIP 읽기. 압축 해제는 크롬 내장 DecompressionStream을 사용합니다.
import { CRC_TABLE, decrypt, passwordKeys, WrongPassword } from './crypt.js';
import { extensionOf, isSupported, matchesFormat, safeName } from '../page/formats.js';

export { WrongPassword };

export class ZipError extends Error {
  constructor(message) { super(message); this.name = 'ZipError'; }
}

const MAX_FILES = 1000;
const MAX_ENTRIES = 10000;
const MAX_BYTES = 2 * 1024 ** 3;
const MAX_OPEN_DOCS = 20;
const MAX_DOC_BYTES = 100 * 1024 * 1024;
const RUNNABLE = new Set(('exe scr com pif cpl dll sys ocx bat cmd ps1 psm1 vbs vbe js jse wsf wsh sct hta msi msp mst msix msixbundle '
  + 'appx appxbundle appinstaller application jar lnk url scf reg inf msc chm hlp gadget settingcontent-ms library-ms search-ms '
  + 'searchconnector-ms iso img vhd vhdx xll wll').split(' '));
const RESERVED = /^(CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³]|CONIN\$|CONOUT\$)\s*(\.|$)/i;
const JUNK = /^__MACOSX\/|(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/i;
const DIRECTION = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

const damaged = () => new ZipError('파일이 손상되었거나 ZIP 형식이 아닙니다.');
const unsafe = () => new ZipError('폴더 밖에 파일을 쓰려는 위험한 압축 파일이라 풀지 않았습니다.');

/** 압축 안의 경로를 안전한 상대 경로로 바꿉니다. 밖으로 나가려는 경로는 거절합니다. */
export function safePath(raw) {
  const parts = [];
  for (const part of raw.split(/[\\/]/)) {
    if (!part || part === '.') continue;
    if (part.trim() === '..' || (!parts.length && /^[A-Za-z]:$/.test(part))) throw unsafe();
    let name = part.normalize('NFC').replace(DIRECTION, '_').replace(/[<>:"|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '') || '_';
    if (RESERVED.test(name)) name = '_' + name;
    parts.push(name);
  }
  return parts.join('/');
}

export function isRisky(raw, path) {
  return raw.search(DIRECTION) >= 0 || RUNNABLE.has(path.split('/').pop().split('.').slice(1).pop()?.toLowerCase());
}

export function isSupportedDocPath(path, allowedFormats = null) {
  const base = String(path || '').split('/').pop();
  if (!isSupported(base)) return false;
  return !allowedFormats || allowedFormats.includes(extensionOf(base));
}

function decodeName(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('euc-kr').decode(bytes); }
}

async function view(blob, start, length) {
  if (start < 0 || length < 0 || start + length > blob.size) throw damaged();
  return new DataView(await blob.slice(start, start + length).arrayBuffer());
}

async function findDirectory(blob) {
  const size = Math.min(blob.size, 65557);
  const base = blob.size - size;
  const tail = await view(blob, base, size);
  for (let i = size - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) !== 0x06054b50) continue;
    const found = { count: tail.getUint16(i + 10, true), size: tail.getUint32(i + 12, true), offset: tail.getUint32(i + 16, true) };
    if (i >= 20 && tail.getUint32(i - 20, true) === 0x07064b50) {
      const end = await view(blob, Number(tail.getBigUint64(i - 12, true)), 56);
      if (end.getUint32(0, true) !== 0x06064b50) throw damaged();
      return { count: Number(end.getBigUint64(32, true)), size: Number(end.getBigUint64(40, true)), offset: Number(end.getBigUint64(48, true)) };
    }
    return found;
  }
  throw damaged();
}

/** 풀지 않고 들어 있는 파일 목록만 읽습니다. */
export async function listZip(blob) {
  const directory = await findDirectory(blob);
  if (directory.count > MAX_ENTRIES || directory.size > 64 * 1024 * 1024) throw new ZipError('파일 수가 너무 많아 풀 수 없습니다.');
  const data = await view(blob, directory.offset, directory.size);
  const files = [];
  let skipped = 0, bytes = 0;
  for (let p = 0, n = 0; n < directory.count; n++) {
    if (p + 46 > data.byteLength || data.getUint32(p, true) !== 0x02014b50) throw damaged();
    const flags = data.getUint16(p + 8, true), method = data.getUint16(p + 10, true);
    const nameLength = data.getUint16(p + 28, true), extraLength = data.getUint16(p + 30, true), commentLength = data.getUint16(p + 32, true);
    const extra = p + 46 + nameLength, next = extra + extraLength + commentLength;
    if (next > data.byteLength) throw damaged();
    const entry = {
      method, encrypted: !!(flags & 1), timeHigh: data.getUint8(p + 13), crc: data.getUint32(p + 16, true), packed: data.getUint32(p + 20, true), size: data.getUint32(p + 24, true),
      offset: data.getUint32(p + 42, true), raw: decodeName(new Uint8Array(data.buffer, p + 46, nameLength)),
    };
    for (let e = extra; e + 4 <= extra + extraLength;) {
      const id = data.getUint16(e, true), end = Math.min(e + 4 + data.getUint16(e + 2, true), extra + extraLength);
      if (id === 1) {
        let q = e + 4;
        for (const key of ['size', 'packed', 'offset']) {
          if (entry[key] !== 0xffffffff) continue;
          if (q + 8 > end) throw damaged();
          entry[key] = Number(data.getBigUint64(q, true)); q += 8;
        }
      }
      if (id === 0x9901 && end - e >= 11) {
        entry.aes = { version: data.getUint16(e + 4, true), strength: data.getUint8(e + 8) };
        entry.method = data.getUint16(e + 9, true);
      }
      e = end;
    }
    const mode = data.getUint16(p + 4, true) >> 8 === 3 ? data.getUint16(p + 40, true) & 0xf000 : 0;
    p = next;
    entry.path = safePath(entry.raw);
    if (!entry.path || /[\\/]$/.test(entry.raw)) continue;
    if (JUNK.test(entry.path)) continue;
    if (mode === 0xa000) { skipped++; continue; }
    if (flags & 0x40 || (entry.aes && ![1, 2, 3].includes(entry.aes.strength))) throw new ZipError('지원하지 않는 방식으로 암호를 건 파일입니다.');
    if (entry.method !== 0 && entry.method !== 8) throw new ZipError('지원하지 않는 방식으로 압축한 파일입니다.');
    entry.risky = isRisky(entry.raw, entry.path);
    files.push(entry);
    bytes += entry.size;
    if (files.length > MAX_FILES) throw new ZipError(`파일이 ${MAX_FILES}개를 넘어 풀 수 없습니다.`);
    if (bytes > MAX_BYTES) throw new ZipError('풀린 크기가 2GB를 넘어 풀 수 없습니다.');
  }
  if (!files.length) throw new ZipError('압축 파일이 비어 있습니다.');
  return { files, bytes, skipped };
}

/** 맞는 암호를 찾습니다. 가장 작은 파일 하나를 끝까지 풀어 확인하고 결과도 돌려줍니다. */
export async function findKey(blob, files, password) {
  const locked = files.filter((file) => file.encrypted).sort((a, b) => !a.size - !b.size || a.size - b.size);
  for (const key of passwordKeys(password)) {
    try { return { key, file: locked[0], data: await readEntry(blob, locked[0], key) }; } catch (error) { if (!(error instanceof WrongPassword)) throw error; }
  }
  throw new WrongPassword();
}

/** 파일 하나를 풀어 Blob으로 돌려줍니다. 크기와 CRC가 다르면 실패합니다. */
export async function readEntry(blob, entry, key) {
  const head = await view(blob, entry.offset, 30);
  if (head.getUint32(0, true) !== 0x04034b50) throw damaged();
  const start = entry.offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
  if (start + entry.packed > blob.size) throw damaged();
  let crc = 0xffffffff, size = 0;
  const check = new TransformStream({
    transform(chunk, controller) {
      size += chunk.length;
      if (size > entry.size) throw damaged();
      for (let i = 0; i < chunk.length; i++) crc = CRC_TABLE[(crc ^ chunk[i]) & 255] ^ (crc >>> 8);
      controller.enqueue(chunk);
    },
  });
  const packed = blob.slice(start, start + entry.packed);
  const broken = () => (entry.encrypted ? new WrongPassword() : damaged());
  let stream = entry.encrypted ? await decrypt(packed, entry, key) : packed.stream();
  if (entry.method === 8) stream = stream.pipeThrough(new DecompressionStream('deflate-raw'));
  let result;
  const headers = { 'content-type': 'application/octet-stream' };
  try { result = await new Response(stream.pipeThrough(check), { headers }).blob(); } catch { throw broken(); }
  if (size !== entry.size || (entry.aes?.version !== 2 && (~crc >>> 0) !== entry.crc)) throw broken();
  return result;
}

/**
 * 메모리 ZIP(Blob/File)에서 일잘랩오피스가 열 수 있는 문서(PDF·HWP·HWPX·XLSX)만 안전하게 꺼냅니다.
 * 실행 파일이나 지원하지 않는 파일은 건드리지 않습니다.
 */
export async function extractOfficeDocs(blob, { allowedFormats = null, password = '', only = null } = {}) {
  const listing = await listZip(blob);
  const onlySet = Array.isArray(only) && only.length ? new Set(only.map((p) => p.replaceAll('\\', '/'))) : null;
  const candidates = listing.files.filter((file) =>
    !file.risky && isSupportedDocPath(file.path, allowedFormats) && (!onlySet || onlySet.has(file.path)));
  const locked = candidates.some((file) => file.encrypted);
  if (!candidates.length) {
    return { docs: [], locked: false, totalFiles: listing.files.length, risky: listing.files.filter((f) => f.risky).map((f) => f.path.split('/').pop()) };
  }
  if (locked && !password) {
    return { needPassword: true, locked: true, docs: [], totalFiles: listing.files.length, docCount: candidates.length, risky: listing.files.filter((f) => f.risky).map((f) => f.path.split('/').pop()) };
  }
  const found = locked ? await findKey(blob, candidates, password) : {};
  const docs = [];
  const skipped = [];
  let totalDocBytes = 0;
  for (const file of candidates.slice(0, MAX_OPEN_DOCS)) {
    if (totalDocBytes + file.size > MAX_DOC_BYTES) { skipped.push(file.path); continue; }
    const dataBlob = file === found.file ? found.data : await readEntry(blob, file, found.key);
    const bytes = new Uint8Array(await dataBlob.arrayBuffer());
    const name = safeName(file.path.split('/').pop());
    const ext = extensionOf(name);
    if (!matchesFormat(bytes, ext)) { skipped.push(file.path); continue; }
    totalDocBytes += bytes.byteLength;
    docs.push({ name, path: file.path, bytes });
  }
  return { docs, skipped, truncated: Math.max(0, candidates.length - MAX_OPEN_DOCS), totalFiles: listing.files.length };
}
