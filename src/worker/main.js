/** 편집기의 Electron main 모듈을 Worker에서 돌립니다. EDITOR_MAIN은 빌드할 때 형식별 모듈로 바뀝니다. */
import electron from './shims/electron.js';
import fs from './shims/fs.js';
import { process } from './shims/process.mjs';

const { mounts, addBundled, setWriter } = fs.__host;
const { __link: link, __handlers: handlers, ipcMain, webContents } = electron;

let nextAsk = 1;
const asks = new Map();
link.post = (message) => self.postMessage(message);
link.ask = (op, args) => new Promise((resolve, reject) => {
  const id = nextAsk++;
  asks.set(id, { resolve, reject });
  self.postMessage({ type: 'ask', id, op, args });
});

// 저장 위치를 고르다 취소하면 편집기가 같은 저장을 다른 방법으로 다시 시도합니다. 또 묻지 않도록 잠시 기억합니다.
const canceled = new Map();
setWriter(async (path, bytes) => {
  if (Date.now() - (canceled.get(path) ?? 0) < 1500) throw new Error('저장을 취소했습니다.');
  const saved = await link.ask('write', { path, bytes: new Uint8Array(bytes) });
  if (!saved) {
    canceled.set(path, Date.now());
    throw new Error('저장을 취소했습니다.');
  }
});

// 일잘랩오피스에서는 시작 화면(shell)이 대답하던 설정입니다.
const settings = {
  'app:get-theme': () => 'system',
  'app:get-language': () => 'ko',
  'app:get-document-theme': () => 'light',
  'app:get-auto-save-default': () => ({ on: false, updatedAt: 0 }),
  'app:get-ai-panel-prefs': () => ({ side: 'right', fontSize: 'medium', customFontSize: 14, spellcheck: false, openInNewDocs: false, showAiSidebar: false }),
};

const event = () => { const sender = webContents.fromId(1); return { sender, senderFrame: sender?.mainFrame, reply: (...args) => sender.send(...args), preventDefault() {} }; };

async function invoke({ id, channel, args }) {
  const handler = handlers.get(channel) ?? settings[channel];
  try {
    if (!handler) throw new Error(`No handler registered for '${channel}'`);
    const result = await handler(event(), ...args);
    if (result?.ok === false) console.warn(`${channel}:`, result.error ?? result.reason ?? JSON.stringify(result));
    self.postMessage({ type: 'result', id, ok: true, result });
  } catch (error) {
    // AI와 계정 기능은 확장프로그램에 없습니다. 그 밖의 실패만 남깁니다.
    if (handler) console.warn(`${channel}:`, error);
    self.postMessage({ type: 'result', id, ok: false, error: error instanceof Error ? error.message : String(error) });
  }
}

function start({ name, bytes, local, bundledFiles, base }) {
  for (const [path, url] of bundledFiles) addBundled(path, new URL(url, base).href);
  const path = `/docs/${name}`;
  fs.writeFileSync(path, bytes);
  mounts.add(path);
  // 컴퓨터에 있던 파일만 덮어쓰기 전에 원본을 남깁니다. 메일 첨부는 원본이 메일에 있습니다.
  if (local) mounts.add(path.replace(/(\.[^.]+)$/, ' (원본)$1'));
  self.__document = { path, local };
  process.argv.push(path);
  require('EDITOR_MAIN');
}

let ready;
const starting = new Promise((resolve) => { ready = resolve; });
self.onmessage = async ({ data }) => {
  if (data.type === 'answer') {
    const waiting = asks.get(data.id);
    asks.delete(data.id);
    if (data.error) waiting?.reject(new Error(data.error)); else waiting?.resolve(data.result);
    return;
  }
  if (data.type === 'start') {
    try { start(data); ready(); } catch (error) { console.error(error); self.postMessage({ type: 'failed', error: String(error?.stack ?? error) }); }
    return;
  }
  await starting;
  if (data.type === 'invoke') void invoke(data);
  else if (data.type === 'send') ipcMain.emit(data.channel, event(), ...data.args);
  else if (data.type === 'file') {
    const dir = data.path.slice(0, data.path.lastIndexOf('/'));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(data.path, new Uint8Array(new FileReaderSync().readAsArrayBuffer(data.bytes)));
  } else if (data.type === 'menu') self.__menu?.(data.action);
};
