const { EventEmitter } = require('events');
const { startEngine } = require('../engine.js');

const unavailable = () => { throw Object.assign(new Error('확장프로그램에서는 다른 프로그램을 실행할 수 없습니다.'), { code: 'ENOENT' }); };

/** 엑셀 엔진(xlsx-sidecar)만 WASM으로 대신합니다. 다른 실행 파일은 없는 것으로 알립니다. */
function spawn(command) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = Object.assign(new EventEmitter(), { setEncoding() {} });
  child.stdin = new EventEmitter();
  child.pid = 2;
  child.killed = false;
  child.kill = () => { child.killed = true; return true; };
  child.unref = child.ref = () => {};
  if (!/xlsx-sidecar/.test(command)) {
    child.stdin.write = child.stdin.end = () => {};
    setTimeout(() => child.emit('error', Object.assign(new Error(`spawn ${command} ENOENT`), { code: 'ENOENT' })), 0);
    return child;
  }
  child.stdin.write = startEngine({
    onLine: (line) => { if (!child.killed) child.stdout.emit('data', line); },
    onCrash: (error) => { child.stderr.emit('data', String(error?.stack ?? error)); child.emit('exit', 1, null); },
  });
  return child;
}
const execFile = (...args) => {
  const callback = args.at(-1);
  if (typeof callback === 'function') setTimeout(() => callback(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }), '', ''), 0);
  return new EventEmitter();
};
module.exports = { spawn, execFile, exec: execFile, fork: unavailable, execFileSync: unavailable, execSync: unavailable, spawnSync: () => ({ status: 1, error: new Error('ENOENT'), stdout: '', stderr: '' }) };
