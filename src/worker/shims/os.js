module.exports = {
  EOL: '\n', platform: () => 'linux', type: () => 'Linux', release: () => '6.0.0', arch: () => 'x64', endianness: () => 'LE',
  homedir: () => '/home', tmpdir: () => '/tmp', hostname: () => 'browser', version: () => '',
  cpus: () => Array.from({ length: navigator.hardwareConcurrency || 4 }, () => ({ model: '', speed: 0, times: {} })),
  availableParallelism: () => navigator.hardwareConcurrency || 4,
  totalmem: () => 8 * 2 ** 30, freemem: () => 4 * 2 ** 30, loadavg: () => [0, 0, 0], uptime: () => 0, networkInterfaces: () => ({}),
  userInfo: () => ({ username: '사용자', uid: 1000, gid: 1000, homedir: '/home', shell: null }),
  setPriority() {}, getPriority: () => 0, constants: { priority: {}, signals: {}, errno: {} },
};
