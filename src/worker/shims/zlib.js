const zlib = require('browserify-zlib');
const table = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k += 1) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
module.exports = {
  ...zlib, constants: zlib,
  crc32(data, value = 0) {
    let crc = ~value;
    for (const byte of typeof data === 'string' ? Buffer.from(data) : data) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
    return ~crc >>> 0;
  },
};
