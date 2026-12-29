import { providerOf, DEFAULTS, digest, entryKey, fileKey, HISTORY, sharedAccountsOf } from '../page/mail-settings.js';
import { extensionOf, EXTENSIONS } from '../page/formats.js';
import { accountEmail, attachments, identify, mailRoots, messageID, replyEvidence, all, confirmAddress, clearAddress } from './mail-dom.js';
import { drawMail } from './mail-ui.js';
import { watchReply } from './mail-reply.js';

const provider = providerOf(location.href);
const ephemeral = crypto.randomUUID();
const rendered = new Map();
const checked = new Set();
const triggers = new Map();
const statuses = {opened:'열어봄',saved:'저장 완료',attached:'첨부함',sent:'답변 완료'};
let options, reads = [], timer, busy = false, again = false, account, lastPage, cache;
let warning = '';
const enabled = () => options?.providers.includes(provider);
const isShared = acc => Boolean(acc) && sharedAccountsOf(options).includes(acc);
const send = message => chrome.runtime.sendMessage(message);
const tracker = watchReply({getReads:() => reads,enabled,schedule,save:mark});

function schedule() {
  if (!chrome.runtime?.id) return;
  if (!timer) timer = setTimeout(() => { timer = null; void scan(); },110);
}

async function mark(info,kind,at = Date.now(),confirmed = []) {
  if (!options?.replies || !info.key || info.account !== await digest(accountEmail()) ||
      (kind !== 'sent' && (!info.root.isConnected || info.id !== messageID(info.root)))) return;
  const key = entryKey(info.key);
  const value = {kind:kind==='clearTeam'?'clear':kind,at};
  const shared = isShared(info.account) && ['manual','sent','clearTeam'].includes(kind);
  if (kind === 'clearTeam' && !confirm('직원들이 함께 보는 이 메일의 완료 기록을 해제할까요?')) return;
  warning = '';
  if (shared) {
    const reply = await send({type:'mail-team',account:info.account,keys:[info.key],value}).catch(() => null);
    if (!reply?.ok) warning = '공유 폴더 쓰기 실패 · 연결을 확인하세요.';
    cache = null;
  }
  if (value.kind === 'clear') await chrome.storage.local.remove(key);
  else {
    const updates = {[key]:value};
    if (options?.fileHistory && kind === 'sent') for (const fileId of confirmed) updates[fileKey(fileId)] = value;
    await chrome.storage.local.set(updates);
  }
  schedule();
}
async function sharedRecords(infos) {
  if (!options.replies || !isShared(account)) return {};
  const keys = [...new Set(infos.map(info => info.key).filter(Boolean))].slice(0,100);
  if (!keys.length) return {};
  const signature = keys.join(',');
  if (cache?.account === account && cache?.signature === signature && Date.now() - cache.at < 10000) return cache.records;
  const reply = await send({type:'mail-team',account,keys}).catch(() => null);
  if (!reply?.ok) {
    warning = reply?.error || '공유 폴더에 연결할 수 없습니다.';
    return {};
  }
  if (!warning.startsWith('공유 폴더 쓰기')) warning = '';
  cache = {account,signature,at:Date.now(),records:reply.records};
  return reply.records;
}

async function openFiles(info,files,mode) {
  if (!enabled() || !info.root.isConnected || messageID(info.root) !== info.id ||
      (info.account && info.account !== await digest(accountEmail()))) throw new Error('메일이 바뀌었습니다. 다시 선택하세요.');
  if (mode==='preview') {
    const native = all(files[0].item,'a,button,[role=button]').find(el => /^(미리보기|preview)$/i.test((el.title||el.ariaLabel||el.textContent).trim()));
    if (native) { native.click(); return ''; }
  }
  const data = files.map(({name,url,fileId}) => ({name,url,fileId,mailKey:info.key}));
  for (const file of files) if (!file.url) triggers.set(file.fileId,{info,trigger:file.trigger});
  try {
    const reply = await send({type:'mail-files',files:data,mode});
    if (!reply?.ok) throw new Error(reply?.error || '문서를 열지 못했습니다.');
    if (reply.message) return reply.message;
    return reply.failed?.length ? reply.failed.join(', ')+' 열기 실패 · 원래 내려받기를 이용하세요.' : '';
  } finally {
    for (const file of files) triggers.delete(file.fileId);
  }
}
chrome.runtime.onMessage.addListener((message,sender,reply) => {
  if (sender.id !== chrome.runtime.id || message.type!=='mail-trigger') return;
  const entry = triggers.get(message.fileId);
  triggers.delete(message.fileId);
  if (!entry?.trigger.isConnected || !enabled() || messageID(entry.info.root)!==entry.info.id || entry.info.account!==account) {
    reply(false);
    return;
  }
  entry.trigger.click();
  reply(true);
});
function dispose(root) {
  for (const node of rendered.get(root)?.nodes || []) node.remove();
  rendered.delete(root);
}
function draw(info,local,team,editing) {
  const {root,files,zips = [],key,list} = info;
  const evidence = options.replies && replyEvidence(info);
  const mine = key && local[entryKey(key)];
  const shared = key && team[key];
  const done = r => ['sent','manual'].includes(r?.kind);
  const latest = shared && (!done(mine) || shared.at >= mine.at) ? shared : mine;
  const record = evidence || (done(latest) ? latest : null);
  const selected = ['skip','required'].includes(mine?.kind)?mine.kind:'';
  const kinds = list && options.mailButtons && options.fileHistory ? local[entryKey(key)+'.kinds'] || [] : [];
  const state = {record,evidence,selected,at:record?.at,local:latest===mine,team:!!shared && latest===shared,
    working:tracker.status(info),connected:isShared(account),warning:'',kinds};
  if (list && options.mailButtons) {
    const hints = all(root,'[title],[data-filename],[aria-label]').map(el => el.dataset.filename||el.title||el.ariaLabel).join(' ');
    state.kinds = [...new Set([...kinds,...EXTENSIONS.filter(ext=>new RegExp('\\.'+ext+'\\b','i').test(hints))])].filter(ext => options.formats.includes(ext)).map(ext=>ext.toUpperCase());
  }
  if (!list && options.replies) {
    if (!key) state.warning = '계정 또는 원문 확인 필요 · 메일함 표시만 사용';
    else if (state.connected) state.warning = warning || (!record?'공유 폴더 연결됨':'');
  }
  for (const file of files) {
    const saved = local[fileKey(file.fileId)];
    file.status = options.fileHistory && key ? (editing.includes(file.fileId)?'수정 중':
      saved?.kind === 'sent' && !record ? '첨부함' : statuses[saved?.kind]) : '';
  }
  if (!list && tracker.status(info) === '답변 작성 중' && files.some(f=>f.status==='첨부함')) state.working='답변 작성 중 · 첨부 기록 있음';
  const previous = rendered.get(root);
  const signature = JSON.stringify([key,info.id,list,record?.kind,record?.at,evidence?.link,state.working,selected,state.warning,state.kinds,state.team,files.map(f=>[f.fileId,f.status,f.url]),zips.map(z=>[z.fileId,z.url])]);
  if (previous && previous.signature === signature && previous.heading === info.heading &&
      previous.nodes.every(node=>node.isConnected) && files.every((file,i)=>file.anchor===previous.files[i]?.anchor && file.trigger===previous.files[i]?.trigger) &&
      zips.every((zip,i)=>zip.anchor===previous.zips?.[i]?.anchor && zip.trigger===previous.zips?.[i]?.trigger)) return;
  dispose(root);
  const nodes = drawMail(info,options,state,{checked,open:(items,mode)=>openFiles(info,items,mode),mark:kind=>mark(info,kind),
    confirm:async()=>{await confirmAddress(sharedAccountsOf(options));schedule();}});
  rendered.set(root,{signature,heading:info.heading,files,zips,nodes});
}

async function scan() {
  if (busy) { again=true; return; }
  busy=true;
  try {
    options ??= await chrome.storage.local.get({...DEFAULTS, sharedAccount:'', sharedAccounts:[], zipMailButton:true});
    if (!enabled()) {
      for (const root of rendered.keys()) dispose(root);
      reads=[];
      return;
    }
    tracker.check();
    const email = accountEmail();
    const nextAccount = email ? await digest(email) : '';
    if (account !== nextAccount || lastPage !== location.href) {
      checked.clear();
      cache = null;
      warning = '';
      lastPage = location.href;
      account = nextAccount;
    }
    const roots = mailRoots();
    reads = await Promise.all(roots.reads.map(root=>identify(root,provider,account)));
    const list = options.list ? await Promise.all(roots.rows.map(root=>identify(root,provider,account,true))) : [];
    const infos = [...reads,...list];
    const keys = new Set();
    for (const info of infos) {
      const found = options.mailButtons && !info.list ? attachments(info.root,options.formats,options.zipMailButton !== false) : [];
      const files = found.filter((f) => !f.isZip);
      const zips = found.filter((f) => f.isZip);
      info.files = files;
      info.zips = zips;
      if (info.key) {
        keys.add(entryKey(info.key));
        keys.add(entryKey(info.key)+'.kinds');
      }
      for (const file of found) {
        file.fileId = await digest([info.key || [ephemeral,lastPage,info.id], file.part, file.name]);
        if (info.key && !file.isZip) keys.add(fileKey(file.fileId));
      }
    }
    const [local,team,live] = await Promise.all([
      chrome.storage.local.get([...keys]),sharedRecords(infos),
      options.fileHistory && reads.some(info=>info.files.length) ? send({type:'mail-live'}).catch(()=>null) : null,
    ]);
    if (!options || lastPage !== location.href || email !== accountEmail()) { schedule(); return; }
    const keep = new Set();
    const updates = {};
    for (const info of infos) {
      if (!info.root.isConnected || (!info.list && !options.replies && !info.files.length && !info.zips.length)) continue;
      if (info.key && options.fileHistory && info.files.length) {
        const key = entryKey(info.key)+'.kinds';
        const kinds = [...new Set(info.files.map(f=>extensionOf(f.name)))];
        if (kinds.join() !== local[key]?.join()) updates[key] = kinds;
      }
      keep.add(info.root);
      draw(info,local,team,live?.editing || []);
    }
    for (const root of rendered.keys()) if (!keep.has(root)) dispose(root);
    if (Object.keys(updates).length) await chrome.storage.local.set(updates);
  } catch (error) {
    if (chrome.runtime?.id) console.warn('일잘랩오피스 메일 화면을 확인하지 못했습니다.',error.name);
  } finally {
    busy=false;
    if (again) { again=false; schedule(); }
  }
}
chrome.storage.onChanged.addListener((changes,area) => {
  if (area !== 'local') return;
  if (Object.keys(changes).some(key=>!key.startsWith(HISTORY))) {
    if (changes.sharedAccount || changes.sharedAccounts) clearAddress();
    options=null;
    cache=null;
    tracker.reset();
    for(const root of rendered.keys()) dispose(root);
  }
  schedule();
});
const observer = new MutationObserver(records => {
  if (records.some(m=>m.type!=='childList' || [...m.addedNodes,...m.removedNodes].some(n=>!n.dataset?.office))) schedule();
});
observer.observe(document.documentElement,{childList:true,subtree:true,characterData:true,attributes:true,
  attributeFilter:['data-replied','data-answered','data-mail-id','data-message-id','data-account-email','title','aria-label','class','hidden','href']});
for (const change of ['hashchange','popstate','pageshow','focus']) addEventListener(change,()=>{cache=null;schedule();});
setInterval(()=>{if(!document.hidden && enabled() && isShared(account)) schedule();},12000);
schedule();
