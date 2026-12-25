import { EventEmitter } from 'events';

const emitter = new EventEmitter();
emitter.setMaxListeners(0);
const stream = (log) => ({ isTTY: false, write(text) { log(String(text).trimEnd()); return true; }, on() {}, once() {}, end() {} });

export const process = Object.assign(emitter, {
  platform: 'linux', arch: 'x64', pid: 1, ppid: 0, title: 'iljallab', exitCode: 0, browser: true,
  argv: ['electron', '/app'], execArgv: [], execPath: '/app/electron',
  env: { HOME: '/home', TMPDIR: '/tmp', LANG: 'ko_KR.UTF-8', GENOFFICE_LANG: 'ko' },
  version: 'v22.18.0', versions: { node: '22.18.0', electron: '43.8.10', chrome: '144' }, release: { name: 'node' }, config: {}, features: {},
  resourcesPath: '/app/resources',
  stdout: stream((text) => console.log(text)), stderr: stream((text) => console.warn(text)), stdin: stream(() => {}),
  cwd: () => '/', chdir() {}, umask: () => 0, uptime: () => performance.now() / 1000,
  getuid: () => 1000, geteuid: () => 1000, getgid: () => 1000,
  nextTick: (fn, ...args) => queueMicrotask(() => fn(...args)),
  hrtime: Object.assign((previous) => {
    const now = performance.now();
    const time = [Math.floor(now / 1000), Math.floor((now % 1000) * 1e6)];
    if (!previous) return time;
    const [s, n] = [time[0] - previous[0], time[1] - previous[1]];
    return n < 0 ? [s - 1, n + 1e9] : [s, n];
  }, { bigint: () => BigInt(Math.round(performance.now() * 1e6)) }),
  memoryUsage: Object.assign(() => ({ rss: 0, heapTotal: 0, heapUsed: 0, external: 0, arrayBuffers: 0 }), { rss: () => 0 }),
  cpuUsage: () => ({ user: 0, system: 0 }), emitWarning: (text) => console.warn(text), binding() { throw new Error('process.binding을 쓸 수 없습니다.'); },
  exit() {}, kill: () => true, abort() {},
});
export default process;
