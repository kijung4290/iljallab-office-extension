/** 편집기 main 모듈이 부르는 Electron API입니다. 화면이 필요한 일은 바깥 페이지(view.js)에 부탁합니다. */
const { EventEmitter } = require('events');
const fs = require('./fs.js');
const path = require('./path.js');
const stub = require('./stub.js');

const link = { post() {}, ask: async () => undefined };
const PATHS = { userData: '/data', appData: '/data', sessionData: '/data', logs: '/data/logs', temp: '/tmp', home: '/home', documents: '/docs', downloads: '/docs', desktop: '/docs', exe: '/app/electron' };

const app = Object.assign(new EventEmitter(), {
  isPackaged: true, name: '일잘랩오피스',
  whenReady: async () => {}, isReady: () => true, quit() {}, exit() {}, relaunch() {}, focus() {},
  getPath: (name) => PATHS[name] ?? '/tmp', setPath(name, value) { PATHS[name] = value; }, getAppPath: () => '/app',
  getVersion: () => '0.13.4', getName: () => '일잘랩오피스', getLocale: () => 'ko', getSystemLocale: () => 'ko-KR', getPreferredSystemLanguages: () => ['ko-KR'],
  setAccessibilitySupportEnabled() {}, commandLine: { appendSwitch() {}, hasSwitch: () => false, getSwitchValue: () => '' },
  requestSingleInstanceLock: () => true, addRecentDocument() {}, getAppMetrics: () => [], getFileIcon: async () => null,
});
app.setMaxListeners(0);

const handlers = new Map();
const ipcMain = Object.assign(new EventEmitter(), {
  handle(channel, fn) { handlers.set(channel, fn); },
  handleOnce(channel, fn) { handlers.set(channel, (...args) => { handlers.delete(channel); return fn(...args); }); },
  removeHandler(channel) { handlers.delete(channel); },
});
ipcMain.setMaxListeners(0);

const contentsById = new Map();
class WebContents extends EventEmitter {
  constructor(window) {
    super();
    this.setMaxListeners(0);
    this.id = contentsById.size + 1;
    this.window = window;
    contentsById.set(this.id, this);
    this.mainFrame = { framesInSubtree: [], url: '' };
    this.session = stub;
  }
  send(channel, ...args) { if (this.id === 1) link.post({ type: 'event', channel, args }); }
  isDestroyed() { return this.window.destroyed; }
  getURL() { return ''; }
  isFocused() { return true; }
  getOSProcessId() { return 1; }
  getPrintersAsync() { return Promise.resolve([]); }
  setWindowOpenHandler() {}
  isLoading() { return false; }
  focus() {} undo() {} copy() {} cut() {} paste() {} sendInputEvent() {} isDevToolsOpened() { return false; }
  executeJavaScript() { return Promise.resolve(undefined); }
  /** 만들어 둔 인쇄용 HTML과 그 옆의 그림을 바깥 페이지로 보내 크롬 인쇄 창을 엽니다. */
  print(_options, done) {
    const file = this.window.file;
    const dir = path.dirname(file);
    const html = fs.readFileSync(file, 'utf8');
    const files = Object.fromEntries(fs.readdirSync(dir).filter((name) => html.includes(name)).map((name) => [name, new Uint8Array(fs.readFileSync(path.join(dir, name)))]));
    link.ask('print', { html, files }).then(() => done?.(true, ''), (error) => done?.(false, error.message));
  }
  printToPDF() { return Promise.reject(new Error("인쇄를 누르고 대상에서 'PDF로 저장'을 골라 주세요.")); }
}
class BrowserWindow extends EventEmitter {
  static all = [];
  static fromWebContents(contents) { return contents?.window ?? null; }
  static getFocusedWindow() { return BrowserWindow.all[0] ?? null; }
  static getAllWindows() { return BrowserWindow.all.filter((window) => !window.destroyed); }
  static fromId(id) { return BrowserWindow.all[id - 1] ?? null; }
  constructor() {
    super();
    this.destroyed = false;
    BrowserWindow.all.push(this);
    this.id = BrowserWindow.all.length;
    this.webContents = new WebContents(this);
    app.emit('web-contents-created', {}, this.webContents);
  }
  async loadURL() {}
  async loadFile(file) { this.file = file; }
  isDestroyed() { return this.destroyed; }
  destroy() { this.destroyed = true; this.webContents.emit('destroyed'); this.emit('closed'); }
  close() { this.destroy(); }
  getMediaSourceId() { return ''; }
  getBounds() { return { x: 0, y: 0, width: 1280, height: 800 }; }
  isVisible() { return true; } isFocused() { return true; } isMinimized() { return false; }
  show() {} hide() {} focus() {} restore() {} setTitle() {} setMenu() {} setProgressBar() {} setDocumentEdited() {} setRepresentedFilename() {}
}

// 대화상자는 (부모 창, 옵션) 또는 (옵션)으로 부릅니다.
const optionsOf = (args) => args.at(-1) ?? {};
const dialog = {
  async showSaveDialog(...args) {
    const { defaultPath = '문서', filters = [] } = optionsOf(args);
    const name = await link.ask('pickSave', { name: path.basename(defaultPath), filters });
    if (!name) return { canceled: true, filePath: '' };
    // 이름이 같은 파일이 다른 폴더에 있을 수 있어 고를 때마다 자리를 따로 둡니다.
    const dir = `/docs/${crypto.randomUUID()}`;
    fs.mkdirSync(dir, { recursive: true });
    const filePath = `${dir}/${name}`;
    fs.__host.mounts.add(filePath);
    await link.ask('bindSave', { path: filePath });
    return { canceled: false, filePath };
  },
  async showOpenDialog(...args) {
    const { filters = [], properties = [] } = optionsOf(args);
    if (properties.includes('openDirectory')) throw new Error('확장프로그램에서는 폴더를 고를 수 없습니다.');
    const files = await link.ask('pickOpen', { filters, multiple: properties.includes('multiSelections') });
    const filePaths = [];
    for (const { name, bytes } of files ?? []) {
      const dir = `/docs/${crypto.randomUUID()}`;
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(`${dir}/${name}`, bytes);
      filePaths.push(`${dir}/${name}`);
    }
    return { canceled: filePaths.length === 0, filePaths };
  },
  async showMessageBox(...args) {
    const { message = '', detail = '', buttons = ['확인'], defaultId = 0, cancelId = 0, type } = optionsOf(args);
    return { response: await link.ask('message', { message, detail, buttons, defaultId, cancelId, type }), checkboxChecked: false };
  },
  showErrorBox(message, detail) { void link.ask('message', { message, detail, buttons: ['확인'], type: 'error' }); },
  showMessageBoxSync: () => 0,
};

module.exports = {
  app, ipcMain, BrowserWindow, dialog,
  webContents: { fromId: (id) => contentsById.get(id), getAllWebContents: () => [...contentsById.values()], getFocusedWebContents: () => contentsById.get(1) },
  shell: { openExternal: (url) => link.ask('openUrl', { url }), showItemInFolder() {}, openPath: async () => '', trashItem: async () => {} },
  protocol: { registerSchemesAsPrivileged() {}, handle() {}, unhandle() {} },
  net: { fetch: () => Promise.reject(new Error('문서 편집 중에는 인터넷에 연결하지 않습니다.')), isOnline: () => false },
  Menu: { buildFromTemplate: () => ({ popup() {} }), setApplicationMenu() {}, getApplicationMenu: () => null },
  clipboard: { writeText: (text) => link.ask('copyText', { text }), readText: () => '' },
  nativeTheme: Object.assign(new EventEmitter(), { shouldUseDarkColors: false, themeSource: 'system' }),
  nativeImage: { createFromPath: () => ({ isEmpty: () => true }), createFromBuffer: () => ({ isEmpty: () => true }), createEmpty: () => ({ isEmpty: () => true }) },
  screen: { getAllDisplays: () => [], getPrimaryDisplay: () => ({ workAreaSize: { width: 1280, height: 800 }, scaleFactor: 1 }) },
  desktopCapturer: { getSources: async () => [] },
  systemPreferences: { getMediaAccessStatus: () => 'denied' },
  safeStorage: { isEncryptionAvailable: () => false },
  session: new Proxy(stub, {
    get: (target, key) => key === 'defaultSession'
      ? new Proxy(target.defaultSession, { get: (t, k) => k === 'resolveProxy' ? (async () => 'DIRECT') : t[k] })
      : target[key],
  }),
  utilityProcess: stub,
  __link: link, __handlers: handlers,
};
