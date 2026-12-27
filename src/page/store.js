/** 연 문서를 탭이 떠 있는 동안만 보관합니다. 첨부에는 개인정보가 많아 탭을 닫거나 크롬을 다시 켜면 지웁니다. */
const open = () => new Promise((resolve, reject) => {
  const request = indexedDB.open('iljallab-office', 2);
  request.onupgradeneeded = () => {
    const db = request.result;
    if (!db.objectStoreNames.contains('docs')) db.createObjectStore('docs', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('pending')) db.createObjectStore('pending', { keyPath: 'id' });
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
async function run(storeName, mode, use) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, mode);
      const request = use(transaction.objectStore(storeName));
      transaction.oncomplete = () => resolve(request?.result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
  } finally { db.close(); }
}
/** doc: { name, bytes, origin, sourceTabId?, sourceTitle?, sourceUrl?, handle? } */
export async function putDoc(doc) {
  const id = doc.id ?? crypto.randomUUID();
  await run('docs', 'readwrite', (store) => store.put({ createdAt: Date.now(), ...doc, id }));
  return id;
}
export const getDoc = (id) => run('docs', 'readonly', (store) => store.get(id));
export const dropDoc = (id) => run('docs', 'readwrite', (store) => store.delete(id));
export const clearDocs = () => run('docs', 'readwrite', (store) => store.clear());
export async function dropDocsOfTab(tabId) {
  for (const doc of await run('docs', 'readonly', (store) => store.getAll())) {
    if (doc.tabId === tabId) await run('docs', 'readwrite', (store) => store.delete(doc.id));
  }
}

/** 메일 첨부 대기 목록입니다. 첨부가 끝나거나 취소·탭 닫기·재시작 시 즉시 지웁니다. */
export async function putPending(item) {
  const id = item.id ?? crypto.randomUUID();
  await run('pending', 'readwrite', (store) => store.put({ createdAt: Date.now(), ...item, id }));
  return id;
}
export const getPending = (id) => run('pending', 'readonly', (store) => store.get(id));
export const allPending = () => run('pending', 'readonly', (store) => store.getAll());
export const dropPending = (id) => run('pending', 'readwrite', (store) => store.delete(id));
export const clearPending = () => run('pending', 'readwrite', (store) => store.clear());
