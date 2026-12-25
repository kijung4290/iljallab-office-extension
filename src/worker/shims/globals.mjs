// 편집기 main 모듈이 기대하는 Node 전역입니다. esbuild의 inject로 모든 파일에 들어갑니다.
import { Buffer as BufferPolyfill } from 'buffer';
import { process as processShim } from './process.mjs';

export const Buffer = BufferPolyfill;
export const process = processShim;
export const global = globalThis;
export const setImmediate = (fn, ...args) => setTimeout(fn, 0, ...args);
export const clearImmediate = (id) => clearTimeout(id);
globalThis.Buffer ??= BufferPolyfill;
globalThis.process ??= processShim;

// Node의 타이머는 객체를 돌려주고 .unref()를 부릅니다. 브라우저의 숫자에도 같은 메서드를 둡니다.
for (const name of ['unref', 'ref']) {
  if (!Number.prototype[name]) {
    Object.defineProperty(Number.prototype, name, { value() { return this; }, configurable: true, writable: true });
  }
}
