// 주소 검사 함수만 있습니다. 확장프로그램에서 편집기는 인터넷에 연결하지 않으므로 모든 주소를 막힌 것으로 봅니다.
class BlockList { addAddress() {} addRange() {} addSubnet() {} check() { return true; } }
class Unavailable { constructor() { throw new Error('확장프로그램에서는 소켓을 쓸 수 없습니다.'); } }
const isIPv4 = (text) => /^(\d{1,3}\.){3}\d{1,3}$/.test(text);
const isIPv6 = (text) => /^[0-9a-f:.]+$/i.test(text) && text.includes(':');
module.exports = { BlockList, Socket: Unavailable, Server: Unavailable, isIPv4, isIPv6, isIP: (text) => (isIPv4(text) ? 4 : isIPv6(text) ? 6 : 0) };
