const util = require('util/');
module.exports = {
  ...util, TextEncoder, TextDecoder,
  stripVTControlCharacters: (text) => String(text).replace(/\u001b\[[0-9;]*[a-zA-Z]/g, ''),
  isDeepStrictEqual: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  parseArgs: () => ({ values: {}, positionals: [] }), styleText: (_style, text) => text,
  debuglog: () => Object.assign(() => {}, { enabled: false }),
  toUSVString: (text) => String(text).toWellFormed(),
};
module.exports.types ??= {};
