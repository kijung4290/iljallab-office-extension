const posix = require('path-browserify');
posix.posix = posix;
posix.win32 = posix;
module.exports = posix;
