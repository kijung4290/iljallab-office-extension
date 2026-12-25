const legacy = require('url/');
module.exports = {
  ...legacy, URL, URLSearchParams,
  pathToFileURL: (path) => new URL(`file://${String(path).split('/').map(encodeURIComponent).join('/')}`),
  fileURLToPath: (url) => decodeURIComponent(new URL(url).pathname),
};
