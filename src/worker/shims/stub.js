// 브라우저에 없는 모듈(소켓, HTTP 서버 등)의 빈자리입니다. 불러오는 것은 되고, 실제로 쓰면 이유를 알려 줍니다.
function stub(path) {
  const target = function unavailable() {};
  return new Proxy(target, {
    get(_t, key) {
      if (key === '__esModule') return false;
      if (key === 'prototype') return target.prototype;
      if (key === 'then' || typeof key === 'symbol') return undefined;
      return stub(`${path}.${key}`);
    },
    apply() { throw new Error(`확장프로그램에서는 쓸 수 없는 기능입니다. (${path})`); },
    construct() { throw new Error(`확장프로그램에서는 쓸 수 없는 기능입니다. (${path})`); },
  });
}
module.exports = stub('node');
