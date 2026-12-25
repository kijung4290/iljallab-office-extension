const base = require('crypto-browserify');
module.exports = {
  ...base,
  webcrypto: crypto, subtle: crypto.subtle,
  randomUUID: () => crypto.randomUUID(),
  getRandomValues: (array) => crypto.getRandomValues(array),
  randomInt: (min, max) => { if (max === undefined) [min, max] = [0, min]; return min + Math.floor(Math.random() * (max - min)); },
  timingSafeEqual: (a, b) => a.length === b.length && a.every((byte, i) => byte === b[i]),
  hash: (name, data, encoding = 'hex') => base.createHash(name).update(data).digest(encoding),
};
