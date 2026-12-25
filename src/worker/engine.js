/** 엑셀 엔진(WASM)을 가상 파일시스템 위에서 돌립니다. 필요한 WASI 함수만 구현했습니다. */
import fsModule from './shims/fs.js';

const { raw } = fsModule.__host;
const OK = 0, BADF = 8, EXIST = 20, INVAL = 28, IO = 29, ISDIR = 31, NOENT = 44, NOSYS = 52, NOTDIR = 54, NOTEMPTY = 55;
const CODES = { ENOENT: NOENT, EEXIST: EXIST, EISDIR: ISDIR, ENOTDIR: NOTDIR, ENOTEMPTY: NOTEMPTY, EBADF: BADF, EINVAL: INVAL };
const ROOT = 3;

export function wasi(onLine) {
  let memory;
  const files = new Map([[ROOT, { path: '/', dir: true }]]);
  let nextFd = 4;
  let pending = '';
  const decoder = new TextDecoder();
  const outDecoder = new TextDecoder();
  const encoder = new TextEncoder();
  const view = () => new DataView(memory.buffer);
  const bytes = (ptr, len) => new Uint8Array(memory.buffer, ptr, len);
  const pathAt = (fd, ptr, len) => {
    const base = files.get(fd).path;
    const text = decoder.decode(bytes(ptr, len));
    return `${base === '/' ? '' : base}/${text}`.replace(/\/\.?(?=\/|$)/g, '') || '/';
  };
  const guard = (fn) => (...args) => {
    try { return fn(...args) ?? OK; } catch (error) {
      if (error instanceof Exit) throw error;
      return CODES[error?.code] ?? IO;
    }
  };
  class Exit extends Error {}
  const iovecs = (ptr, count) => Array.from({ length: count }, (_, i) => bytes(view().getUint32(ptr + i * 8, true), view().getUint32(ptr + i * 8 + 4, true)));
  const writeStat = (ptr, stat) => {
    const v = view();
    bytes(ptr, 64).fill(0);
    v.setBigUint64(ptr + 8, BigInt(stat.ino ?? 0), true);
    v.setUint8(ptr + 16, stat.isDirectory() ? 3 : 4);
    v.setBigUint64(ptr + 24, 1n, true);
    v.setBigUint64(ptr + 32, BigInt(stat.size), true);
    for (const [offset, ms] of [[40, stat.atimeMs], [48, stat.mtimeMs], [56, stat.ctimeMs]]) v.setBigUint64(ptr + offset, BigInt(Math.round(ms * 1e6)), true);
  };
  const need = (fd) => { const file = files.get(fd); if (!file) throw Object.assign(new Error('EBADF'), { code: 'EBADF' }); return file; };
  const read = (fd, iovs, count, out, at) => {
    const file = need(fd);
    let total = 0;
    for (const chunk of iovecs(iovs, count)) {
      const got = raw.readSync(file.fd, chunk, 0, chunk.length, at + total);
      total += got;
      if (got < chunk.length) break;
    }
    view().setUint32(out, total, true);
    return total;
  };
  const write = (fd, iovs, count, out, at) => {
    const file = need(fd);
    let total = 0;
    for (const chunk of iovecs(iovs, count)) total += raw.writeSync(file.fd, chunk, 0, chunk.length, at + total);
    view().setUint32(out, total, true);
    return total;
  };
  const imports = {
    args_get: () => OK, environ_get: () => OK,
    args_sizes_get: (a, b) => { view().setUint32(a, 0, true); view().setUint32(b, 0, true); },
    environ_sizes_get: (a, b) => { view().setUint32(a, 0, true); view().setUint32(b, 0, true); },
    clock_res_get: (_id, out) => { view().setBigUint64(out, 1000n, true); },
    clock_time_get: (id, _p, out) => { view().setBigUint64(out, BigInt(Math.round((id === 0 ? Date.now() : performance.now()) * 1e6)), true); },
    random_get: (ptr, len) => { for (let i = 0; i < len; i += 65536) crypto.getRandomValues(bytes(ptr + i, Math.min(65536, len - i))); },
    sched_yield: () => OK, poll_oneoff: () => NOSYS,
    proc_exit: (code) => { throw new Exit(`엔진이 종료했습니다. (${code})`); },
    fd_prestat_get: (fd, out) => { if (fd !== ROOT) return BADF; view().setUint8(out, 0); view().setUint32(out + 4, 1, true); },
    fd_prestat_dir_name: (_fd, ptr) => { bytes(ptr, 1)[0] = 47; },
    fd_fdstat_get: (fd, out) => {
      if (fd > 2) need(fd);
      bytes(out, 24).fill(0);
      view().setUint8(out, fd <= 2 ? 2 : files.get(fd).dir ? 3 : 4);
      view().setBigUint64(out + 8, 0x1fffffffn, true);
      view().setBigUint64(out + 16, 0x1fffffffn, true);
    },
    fd_fdstat_set_flags: () => OK, fd_sync: () => OK, fd_datasync: () => OK, fd_advise: () => OK, fd_allocate: () => NOSYS,
    fd_close: (fd) => { const file = need(fd); if (file.fd !== undefined) raw.closeSync(file.fd); files.delete(fd); },
    fd_filestat_get: (fd, out) => { const file = need(fd); writeStat(out, file.dir ? raw.statSync(file.path) : raw.fstatSync(file.fd)); },
    fd_filestat_set_size: (fd, size) => { raw.ftruncateSync(need(fd).fd, Number(size)); },
    fd_filestat_set_times: () => OK, path_filestat_set_times: () => OK,
    fd_read: (fd, iovs, count, out) => { const file = need(fd); file.at += read(fd, iovs, count, out, file.at); },
    fd_pread: (fd, iovs, count, at, out) => { read(fd, iovs, count, out, Number(at)); },
    fd_pwrite: (fd, iovs, count, at, out) => { write(fd, iovs, count, out, Number(at)); },
    fd_write: (fd, iovs, count, out) => {
      if (fd === 1 || fd === 2) {
        let total = 0;
        for (const chunk of iovecs(iovs, count)) {
          total += chunk.length;
          if (fd === 1) pending += outDecoder.decode(chunk, { stream: true });
          else console.warn('[xlsx]', decoder.decode(chunk));
        }
        view().setUint32(out, total, true);
        const lines = pending.split('\n');
        pending = lines.pop();
        lines.forEach(onLine);
        return OK;
      }
      const file = need(fd);
      if (file.append) file.at = raw.fstatSync(file.fd).size;
      file.at += write(fd, iovs, count, out, file.at);
    },
    fd_seek: (fd, offset, whence, out) => {
      const file = need(fd);
      const base = whence === 0 ? 0 : whence === 1 ? file.at : raw.fstatSync(file.fd).size;
      const next = base + Number(offset);
      if (next < 0) return INVAL;
      file.at = next;
      view().setBigUint64(out, BigInt(next), true);
    },
    fd_tell: (fd, out) => { view().setBigUint64(out, BigInt(need(fd).at), true); },
    fd_readdir: (fd, buf, len, cookie, out) => {
      const file = need(fd);
      const entries = raw.readdirSync(file.path, { withFileTypes: true });
      let used = 0;
      for (let i = Number(cookie); i < entries.length && used < len; i += 1) {
        const name = encoder.encode(String(entries[i].name));
        const record = new Uint8Array(24 + name.length);
        const v = new DataView(record.buffer);
        v.setBigUint64(0, BigInt(i + 1), true);
        v.setUint32(16, name.length, true);
        v.setUint8(20, entries[i].isDirectory() ? 3 : 4);
        record.set(name, 24);
        const part = record.subarray(0, len - used);
        bytes(buf + used, part.length).set(part);
        used += part.length;
      }
      view().setUint32(out, used, true);
    },
    path_open: (dirfd, _follow, ptr, len, oflags, rights, _inherit, fdflags, out) => {
      const path = pathAt(dirfd, ptr, len);
      const [create, directory, exclusive, truncate] = [1, 2, 4, 8].map((bit) => (oflags & bit) !== 0);
      const stat = raw.existsSync(path) ? raw.statSync(path) : null;
      if (!stat && !create) return NOENT;
      if (stat && create && exclusive) return EXIST;
      const fd = nextFd++;
      if (directory || stat?.isDirectory()) {
        if (!stat?.isDirectory()) return NOTDIR;
        files.set(fd, { path, dir: true });
      } else {
        const writable = (rights & 64n) !== 0n;
        const flags = truncate || !stat ? 'w+' : writable ? 'r+' : 'r';
        files.set(fd, { path, fd: raw.openSync(path, flags), at: 0, append: (fdflags & 1) !== 0 });
      }
      view().setUint32(out, fd, true);
    },
    path_filestat_get: (fd, _flags, ptr, len, out) => { writeStat(out, raw.statSync(pathAt(fd, ptr, len))); },
    path_create_directory: (fd, ptr, len) => { raw.mkdirSync(pathAt(fd, ptr, len)); },
    path_remove_directory: (fd, ptr, len) => { raw.rmdirSync(pathAt(fd, ptr, len)); },
    path_unlink_file: (fd, ptr, len) => { raw.unlinkSync(pathAt(fd, ptr, len)); },
    path_rename: (fd, ptr, len, toFd, toPtr, toLen) => { raw.renameSync(pathAt(fd, ptr, len), pathAt(toFd, toPtr, toLen)); },
    path_readlink: () => INVAL, path_symlink: () => NOSYS, path_link: () => NOSYS, fd_renumber: () => NOSYS,
  };
  return {
    imports: { wasi_snapshot_preview1: Object.fromEntries(Object.entries(imports).map(([name, fn]) => [name, guard(fn)])) },
    attach(exported) { memory = exported; },
    bytes,
  };
}

/** WASM 인스턴스 하나입니다. 멈추면(trap) 다시 쓸 수 없어 새로 만들어야 합니다. */
async function createInstance(compiled, onLine) {
  const system = wasi(onLine);
  const instance = await WebAssembly.instantiate(await compiled, system.imports);
  system.attach(instance.exports.memory);
  instance.exports._initialize?.();
  const encoder = new TextEncoder();
  return (line) => {
    const data = encoder.encode(line);
    const ptr = instance.exports.sidecar_alloc(data.length);
    system.bytes(ptr, data.length).set(data);
    instance.exports.sidecar_request(ptr, data.length);
  };
}

/**
 * 엔진을 띄우고 요청 한 줄을 넘기는 함수를 돌려줍니다. 요청은 온 순서대로 하나씩 처리합니다.
 * 수식 재계산은 다른 인스턴스에서 합니다. 일부 파일은 재계산 중에 엔진이 멈추는데, 그때도 문서를 읽고 저장할 수 있어야 합니다.
 */
export function startEngine({ onLine, onCrash, load = () => fetch(new URL('/xlsx-engine.wasm', self.location.href)) }) {
  const compiled = Promise.resolve(load()).then(async (response) => WebAssembly.compile(await response.arrayBuffer()));
  const reader = createInstance(compiled, onLine);
  let calculator = null;
  const queue = [];
  let running = false;
  const run = async () => {
    running = true;
    try {
      const read = await reader;
      while (queue.length) {
        const line = queue.shift();
        const { command, requestId } = JSON.parse(line);
        if (command === 'recalc_cells') {
          try {
            calculator ??= createInstance(compiled, onLine);
            (await calculator)(line);
          } catch (error) {
            calculator = null;
            onLine(JSON.stringify({ version: 1, requestId, ok: false, error: { code: 'recalc_failed', message: `수식을 다시 계산하지 못했습니다. ${error.message}` } }));
          }
        } else {
          read(line);
          // 문서를 닫거나 저장 뒤 다시 열면 재계산용 사본도 필요 없습니다.
          if (command === 'close') calculator = null;
        }
        // 요청 사이마다 이벤트 루프에 돌려줘야 취소와 다른 메시지가 끼어들 수 있습니다.
        await new Promise((resolve) => { setTimeout(resolve, 0); });
      }
      running = false;
    } catch (error) { onCrash(error); }
  };
  return (text, done) => {
    const line = text.trimEnd();
    if (/"command":"cancel"/.test(line)) queue.unshift(line); else queue.push(line);
    if (!running) void run();
    done?.();
    return true;
  };
}
