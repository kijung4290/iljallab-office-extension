export const EXTENSIONS = ['pdf', 'hwp', 'hwpx', 'xlsx'];
export const EDITOR_OF = { pdf: 'pdf', hwp: 'hwp', hwpx: 'hwp', xlsx: 'sheets' };
export const MIME = {
  pdf: 'application/pdf', hwp: 'application/x-hwp', hwpx: 'application/hwp+zip',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
export const extensionOf = (name) => /\.([a-z0-9]+)$/i.exec(String(name ?? '').trim())?.[1].toLowerCase() ?? '';
export const isSupported = (name) => EXTENSIONS.includes(extensionOf(name));

const starts = (bytes, ...codes) => codes.every((code, i) => bytes[i] === code);
const latin = (bytes) => new TextDecoder('latin1').decode(bytes);
/**
 * 내용의 첫 부분이 확장자와 맞는지 봅니다. 로그인 화면 같은 HTML을 문서로 여는 일을 막습니다.
 * 암호를 건 XLSX는 ZIP이 아니라 OLE 파일입니다.
 */
export function matchesFormat(bytes, extension) {
  const zip = starts(bytes, 0x50, 0x4b);
  const ole = starts(bytes, 0xd0, 0xcf, 0x11, 0xe0);
  if (extension === 'pdf') return latin(bytes.subarray(0, 1024)).includes('%PDF-');
  if (extension === 'hwpx') return zip;
  if (extension === 'hwp') return ole || zip || latin(bytes.subarray(0, 17)) === 'HWP Document File';
  return extension === 'xlsx' && (zip || ole);
}
/** 파일 이름에 쓸 수 없는 글자와 경로를 지웁니다. */
export function safeName(name) {
  const cleaned = String(name ?? '').split(/[\\/]/).pop().replace(/[\u0000-\u001f:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.replace(/^\.+/, '') || '문서';
}
function decodeKorean(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('euc-kr').decode(bytes); }
}
function decodePercent(text) {
  const bytes = [];
  for (let i = 0; i < text.length; i += 1) {
    const hex = /^%([0-9a-f]{2})/i.exec(text.slice(i, i + 3));
    if (hex) { bytes.push(parseInt(hex[1], 16)); i += 2; } else bytes.push(...new TextEncoder().encode(text[i]));
  }
  return decodeKorean(new Uint8Array(bytes));
}
/** 응답 헤더와 주소에서 파일 이름을 찾습니다. 국내 사이트가 흔히 쓰는 EUC-KR 이름도 읽습니다. */
export function nameFromResponse(disposition, url) {
  const extended = /filename\*\s*=\s*[^']*'[^']*'([^;]+)/i.exec(disposition ?? '');
  if (extended) return safeName(decodePercent(extended[1].trim()));
  const plain = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/i.exec(disposition ?? '');
  if (plain) {
    const text = (plain[1] ?? plain[2]).trim();
    if (/%[0-9a-f]{2}/i.test(text)) return safeName(decodePercent(text));
    // fetch는 한글 헤더를 바이트 하나당 한 글자로 돌려줍니다.
    if (/[\u0080-\u00ff]/.test(text) && !/[\u0100-\uffff]/.test(text)) return safeName(decodeKorean(Uint8Array.from(text, (c) => c.charCodeAt(0))));
    return safeName(text);
  }
  try { return safeName(decodePercent(new URL(url).pathname.split('/').pop())); } catch { return ''; }
}
