/**
 * 편집기 main 모듈이 쓰는 파일시스템입니다. 메모리에만 있고 두 곳이 바깥과 이어집니다.
 *  - 확장프로그램에 들어 있는 파일(WASM, 글꼴)은 처음 읽을 때 가져옵니다.
 *  - 사용자의 문서(mounts)에 쓰면 실제 파일에도 씁니다. 실제 저장이 끝나야 성공으로 처리합니다.
 */
const { Volume, createFsFromVolume } = require('memfs');

const volume = new Volume();
const raw = createFsFromVolume(volume);
for (const dir of ['/tmp', '/data', '/docs', '/home', '/app/resources', '/usr/share/fonts']) raw.mkdirSync(dir, { recursive: true });

const bundled = new Map();
const mounts = new Set();
let writeOutside = async () => {};

function addBundled(path, url) {
  raw.mkdirSync(path.slice(0, path.lastIndexOf('/')), { recursive: true });
  raw.writeFileSync(path, '');
  bundled.set(path, url);
}
function hydrate(path) {
  const url = typeof path === 'string' ? bundled.get(path) : undefined;
  if (!url) return;
  bundled.delete(path);
  const request = new XMLHttpRequest();
  request.open('GET', url, false);
  request.responseType = 'arraybuffer';
  request.send();
  raw.writeFileSync(path, new Uint8Array(request.response));
}

const fs = { ...raw };
const promises = {};
for (const [from, to] of [[raw, fs], [raw.promises, promises]]) {
  const names = new Set([...Object.keys(from), ...Object.getOwnPropertyNames(Object.getPrototypeOf(from) ?? {})]);
  for (const name of names) {
    if (name === 'constructor' || name === 'promises') continue;
    const value = from[name];
    if (typeof value !== 'function' || /^[A-Z_]/.test(name)) { to[name] = value; continue; }
    to[name] = (...args) => { hydrate(args[0]); return value.apply(from, args); };
  }
}
fs.realpathSync = Object.assign((path) => raw.realpathSync(path), { native: (path) => raw.realpathSync(path) });

const asBytes = (data, encoding) => {
  if (typeof data === 'string') return Buffer.from(data, typeof encoding === 'string' ? encoding : encoding?.encoding);
  return data;
};
promises.writeFile = async (path, data, options) => {
  if (mounts.has(path)) await writeOutside(path, asBytes(data, options));
  return raw.promises.writeFile(path, data, options);
};
promises.rename = async (from, to) => {
  if (mounts.has(to)) await writeOutside(to, raw.readFileSync(from));
  return raw.promises.rename(from, to);
};
for (const name of ['copyFile', 'link']) {
  promises[name] = async (from, to, ...rest) => {
    hydrate(from);
    if (mounts.has(to)) await writeOutside(to, raw.readFileSync(from));
    return raw.promises[name](from, to, ...rest);
  };
}
fs.promises = promises;
fs.constants = raw.constants;
fs.watch = fs.watchFile = () => ({ close() {}, on() { return this; }, unref() { return this; } });
fs.unwatchFile = () => {};

module.exports = Object.assign(fs, { __host: { raw, mounts, addBundled, setWriter: (fn) => { writeOutside = fn; } } });
