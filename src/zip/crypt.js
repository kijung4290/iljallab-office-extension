// 암호가 걸린 ZIP 풀기. 옛 방식(ZipCrypto)과 AES(WinZip AE-1·AE-2)를 지원합니다.
export class WrongPassword extends Error {}

export const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let k = 0; k < 8; k++) i = i & 1 ? 0xedb88320 ^ (i >>> 1) : i >>> 1;
  return i;
});

let cp949;
function encodeCp949(text) {
  if (!cp949) {
    cp949 = new Map();
    const decoder = new TextDecoder('euc-kr');
    for (let a = 0x81; a <= 0xfe; a++) for (let b = 0x41; b <= 0xfe; b++) {
      const char = decoder.decode(Uint8Array.of(a, b));
      if (char.length === 1 && char !== '\ufffd' && !cp949.has(char)) cp949.set(char, [a, b]);
    }
  }
  const bytes = [];
  for (const char of text) {
    if (char <= '\x7f') bytes.push(char.charCodeAt(0));
    else if (cp949.has(char)) bytes.push(...cp949.get(char));
    else return null;
  }
  return Uint8Array.from(bytes);
}

/** 한글 암호는 압축 프로그램마다 UTF-8이나 CP949로 다르게 넣으므로 둘 다 돌려줍니다. */
export function passwordKeys(password) {
  const keys = [new TextEncoder().encode(password)];
  const old = /[^\x00-\x7f]/.test(password) && encodeCp949(password);
  return old ? [...keys, old] : keys;
}

function zipCrypto(password) {
  let a = 0x12345678, b = 0x23456789, c = 0x34567890;
  const update = (byte) => {
    a = CRC_TABLE[(a ^ byte) & 255] ^ (a >>> 8);
    b = (Math.imul(b + (a & 255), 134775813) + 1) | 0;
    c = CRC_TABLE[(c ^ (b >>> 24)) & 255] ^ (c >>> 8);
  };
  password.forEach(update);
  return (data) => {
    const out = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) {
      const t = (c | 2) & 0xffff;
      update(out[i] = data[i] ^ ((Math.imul(t, t ^ 1) >>> 8) & 255));
    }
    return out;
  };
}

const SBOX = new Uint8Array(256), T = new Uint32Array(256);
for (let p = 1, q = 1, first = true; first || p !== 1; first = false) {
  p = (p ^ (p << 1) ^ (p & 0x80 ? 0x11b : 0)) & 255;
  q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 255; if (q & 0x80) q ^= 9;
  SBOX[p] = q ^ (q << 1 | q >> 7) ^ (q << 2 | q >> 6) ^ (q << 3 | q >> 5) ^ (q << 4 | q >> 4) ^ 0x63;
}
SBOX[0] = 0x63;
for (let i = 0; i < 256; i++) {
  const s = SBOX[i], s2 = (s << 1) ^ (s & 0x80 ? 0x11b : 0);
  T[i] = (s2 << 24) | (s << 16) | (s << 8) | (s2 ^ s);
}
const ror = (x, n) => (x >>> n) | (x << (32 - n));
const subWord = (w) => (SBOX[w >>> 24] << 24) | (SBOX[(w >>> 16) & 255] << 16) | (SBOX[(w >>> 8) & 255] << 8) | SBOX[w & 255];

function expandKey(key) {
  const n = key.length / 4, view = new DataView(key.buffer, key.byteOffset, key.length);
  const w = new Int32Array(4 * (n + 7));
  for (let i = 0, rcon = 1; i < w.length; i++) {
    if (i < n) { w[i] = view.getInt32(i * 4); continue; }
    let t = w[i - 1];
    if (i % n === 0) { t = subWord(ror(t, 24)) ^ (rcon << 24); rcon = (rcon << 1) ^ (rcon & 0x80 ? 0x11b : 0); }
    else if (n > 6 && i % n === 4) t = subWord(t);
    w[i] = w[i - n] ^ t;
  }
  return w;
}

function aesCtr(key) {
  const w = expandKey(key), last = w.length - 4;
  const block = new Uint8Array(16), out32 = new DataView(block.buffer);
  let counter = 0, used = 16;
  const nextBlock = () => {
    counter++;
    const c = counter;
    let a = ((c << 24) | ((c & 0xff00) << 8) | ((c >>> 8) & 0xff00) | (c >>> 24)) ^ w[0], b = w[1], d = w[2], e = w[3];
    for (let r = 4; r < last; r += 4) {
      const a2 = T[a >>> 24] ^ ror(T[(b >>> 16) & 255], 8) ^ ror(T[(d >>> 8) & 255], 16) ^ ror(T[e & 255], 24) ^ w[r];
      const b2 = T[b >>> 24] ^ ror(T[(d >>> 16) & 255], 8) ^ ror(T[(e >>> 8) & 255], 16) ^ ror(T[a & 255], 24) ^ w[r + 1];
      const d2 = T[d >>> 24] ^ ror(T[(e >>> 16) & 255], 8) ^ ror(T[(a >>> 8) & 255], 16) ^ ror(T[b & 255], 24) ^ w[r + 2];
      e = T[e >>> 24] ^ ror(T[(a >>> 16) & 255], 8) ^ ror(T[(b >>> 8) & 255], 16) ^ ror(T[d & 255], 24) ^ w[r + 3];
      a = a2; b = b2; d = d2;
    }
    const final = (p, q, r, s, k) => ((SBOX[p >>> 24] << 24) | (SBOX[(q >>> 16) & 255] << 16) | (SBOX[(r >>> 8) & 255] << 8) | SBOX[s & 255]) ^ k;
    out32.setInt32(0, final(a, b, d, e, w[last])); out32.setInt32(4, final(b, d, e, a, w[last + 1]));
    out32.setInt32(8, final(d, e, a, b, w[last + 2])); out32.setInt32(12, final(e, a, b, d, w[last + 3]));
    used = 0;
  };
  return (data) => {
    const out = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) {
      if (used === 16) nextBlock();
      out[i] = data[i] ^ block[used++];
    }
    return out;
  };
}

const bytes = async (blob) => new Uint8Array(await blob.arrayBuffer());
const through = (blob, decryptFn) => blob.stream().pipeThrough(new TransformStream({
  transform(chunk, controller) { controller.enqueue(decryptFn(chunk)); },
}));

/** 암호를 푼(아직 압축된) 내용을 돌려줍니다. 암호가 다르면 WrongPassword. */
export async function decrypt(packed, entry, password) {
  if (!entry.aes) {
    const decode = zipCrypto(password);
    const check = decode(await bytes(packed.slice(0, 12)))[11];
    if (packed.size < 12 || (check !== entry.crc >>> 24 && check !== entry.timeHigh)) throw new WrongPassword();
    return through(packed.slice(12), decode);
  }
  const keySize = 8 + entry.aes.strength * 8, saltSize = keySize / 2;
  if (packed.size < saltSize + 12) throw new WrongPassword();
  const head = await bytes(packed.slice(0, saltSize + 2));
  const base = await crypto.subtle.importKey('raw', password, 'PBKDF2', false, ['deriveBits']);
  const derived = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-1', salt: head.slice(0, saltSize), iterations: 1000 }, base, (keySize * 2 + 2) * 8));
  if (derived[keySize * 2] !== head[saltSize] || derived[keySize * 2 + 1] !== head[saltSize + 1]) throw new WrongPassword();
  const body = packed.slice(saltSize + 2, packed.size - 10);
  const hmac = await crypto.subtle.importKey('raw', derived.slice(keySize, keySize * 2), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const actual = new Uint8Array(await crypto.subtle.sign('HMAC', hmac, await body.arrayBuffer()));
  const expected = await bytes(packed.slice(packed.size - 10));
  if (expected.some((value, i) => value !== actual[i])) throw new WrongPassword();
  return through(body, aesCtr(derived.slice(0, keySize)));
}
