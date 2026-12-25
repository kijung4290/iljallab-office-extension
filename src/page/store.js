/** 연 문서를 탭이 떠 있는 동안만 보관합니다. 첨부에는 개인정보가 많아 탭을 닫거나 크롬을 다시 켜면 지웁니다. */
const open = () => new Promise((resolve, reject) => {
  const request = indexedDB.open('iljallab-office', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('docs', { keyPath: 'id' });
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
async function run(mode, use) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('docs', mode);
      const request = use(transaction.objectStore('docs'));
      transaction.oncomplete = () => resolve(request?.result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
  } finally { db.close(); }
}
/** doc: { name, bytes, origin, handle? } */
export async function putDoc(doc) {
  const id = doc.id ?? crypto.randomUUID();
  await run('readwrite', (store) => store.put({ createdAt: Date.now(), ...doc, id }));
  return id;
}
export const getDoc = (id) => run('readonly', (store) => store.get(id));
export const dropDoc = (id) => run('readwrite', (store) => store.delete(id));
export const clearDocs = () => run('readwrite', (store) => store.clear());
export async function dropDocsOfTab(tabId) {
  for (const doc of await run('readonly', (store) => store.getAll())) {
    if (doc.tabId === tabId) await run('readwrite', (store) => store.delete(doc.id));
  }
}
