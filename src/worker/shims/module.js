// 설치된 앱처럼 묶음 밖의 패키지는 없습니다. 편집기는 이때 resources 폴더에서 파일을 찾습니다.
// WASM을 읽는 코드는 노드 기본 모듈을 이 방법으로도 부릅니다.
const builtins = { fs: () => require('./fs.js'), path: () => require('./path.js'), url: () => require('./url.js'), crypto: () => require('./crypto.js') };
const missing = (name) => { throw Object.assign(new Error(`Cannot find module '${name}'`), { code: 'MODULE_NOT_FOUND' }); };
const load = (name) => (builtins[name.replace(/^node:/, '')] ?? (() => missing(name)))();
const createRequire = () => Object.assign(load, { resolve: missing });
module.exports = { createRequire, builtinModules: [], isBuiltin: () => false };
