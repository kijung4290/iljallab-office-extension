/** 편집기 preload가 쓰는 Electron API입니다. 바깥 페이지(view.js)의 다리를 거쳐 Worker와 이야기합니다. */
const bridge = window.parent.officeBridge;
const wrapped = new WeakMap();
const paths = new WeakMap();
export const ipcRenderer = {
  invoke: (channel, ...args) => bridge.invoke(channel, args),
  send: (channel, ...args) => bridge.send(channel, args),
  on(channel, listener) { bridge.listen(channel, listener); return ipcRenderer; },
  once(channel, listener) {
    const once = (...args) => { bridge.unlisten(channel, once); listener(...args); };
    wrapped.set(listener, once);
    bridge.listen(channel, once);
    return ipcRenderer;
  },
  removeListener(channel, listener) { bridge.unlisten(channel, wrapped.get(listener) ?? listener); return ipcRenderer; },
  removeAllListeners() { return ipcRenderer; },
};
export const contextBridge = { exposeInMainWorld(name, api) { window[name] = api; } };
export const webUtils = {
  getPathForFile(file) {
    if (!paths.has(file)) paths.set(file, bridge.addFile(file));
    return paths.get(file);
  },
};
export const webFrame = { isWordMisspelled: () => false, getWordSuggestions: () => [] };
