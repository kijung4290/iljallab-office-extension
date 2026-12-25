// 엑셀 엔진의 응답은 이미 한 줄씩 옵니다.
const { EventEmitter } = require('events');
module.exports = {
  createInterface({ input }) {
    const lines = new EventEmitter();
    const forward = (line) => lines.emit('line', line);
    input.on('data', forward);
    lines.close = () => input.removeListener('data', forward);
    return lines;
  },
};
