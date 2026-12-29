import { sharedAccountsOf } from '../page/mail-settings.js';
import { pick } from '../page/i18n.js';

const css = `
:host{all:initial;display:inline-block;vertical-align:middle;max-width:100%;--blue:#205db4;--text:#243854;--mute:#58687e;--paper:#f7f9fc;--line:#d9e3f0;--green:#11644a;--mint:#e2f5ed;--shade:#15356019;font:13px/1.45 system-ui,'Malgun Gothic',sans-serif;color:var(--text);letter-spacing:-.2px}
:host([data-office=bar]){display:block;margin:8px 0 10px;clear:both}
:host([data-office=file]),:host([data-office=zip]){margin:2px 6px}
:host([data-office=list]){margin-inline:5px}
*{box-sizing:border-box}
.wrap{display:flex;align-items:center;flex-wrap:wrap;gap:5px}
.bar{padding:8px 11px;background:var(--paper);border:1px solid var(--line);border-radius:12px;box-shadow:0 2px 4px var(--shade);gap:6px 9px}
button,select,a{font:inherit;color:inherit;letter-spacing:inherit;background:var(--paper);border:1px solid var(--line);border-radius:8px;box-shadow:0 1px 2px var(--shade);cursor:pointer;text-decoration:none;padding:4px 9px;font-weight:600;white-space:nowrap}
button:hover,select:hover,a:hover{border-color:var(--blue);color:var(--blue)}
button:disabled{opacity:.5;cursor:default}
.primary{background:var(--blue);color:white;border-color:transparent}
.primary:hover{color:white;filter:brightness(1.12)}
select{color:var(--mute);max-width:140px}
input{margin:0 4px 0 0;width:15px;height:15px;accent-color:var(--blue);cursor:pointer}
strong{font-weight:750;color:var(--blue);display:inline-flex;align-items:center;gap:6px;margin-right:3px}
strong::before{display:block;content:'';width:11px;height:14px;background:linear-gradient(var(--blue),var(--blue)) 2px 4px/7px 1px no-repeat,linear-gradient(var(--blue),var(--blue)) 2px 8px/5px 1px no-repeat;border:1.6px solid;border-radius:3px;transform:rotate(-7deg)}
small,time{font-size:12px;font-variant-numeric:tabular-nums;color:var(--mute);white-space:nowrap}
.status{font-weight:650;border-radius:6px;padding:3px 7px;background:var(--line);color:var(--text);white-space:nowrap;font-size:12px}
.done{background:var(--mint);color:var(--green)}
.error{color:#a73a35;width:100%}
.tools{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
.tools:not(:empty){width:100%;border-top:1px solid var(--line);padding-top:7px}
.tools small{margin-right:auto}
button:focus-visible,select:focus-visible,a:focus-visible{outline:2px solid var(--blue);outline-offset:2px}
.file button,.zip button{font-size:12px;padding:3px 8px}
@media(prefers-color-scheme:dark){:host{--blue:#8ab7ff;--text:#edf2ff;--paper:#252f40;--line:#384860;--mute:#b8c5d8;--mint:#1c473c;--green:#8be5c2}.primary,.primary:hover{background:#235cae}.error{color:#ffaba6}}
`;

export function part(tag, text = '', className = '') {
  return Object.assign(document.createElement(tag),{textContent:text,className});
}
export function button(text,action,primary=false) {
  const node = part('button',text,primary?'primary':'');
  node.type = 'button';
  node.onclick = event => { if (event.isTrusted && !node.disabled) void action(event); };
  return node;
}
export function panel(type) {
  const host = document.createElement('span');
  host.dataset.office = type;
  const root = host.attachShadow({mode:'open'});
  const box = part('span','','wrap ' + type);
  root.append(part('style',css),box);
  for (const name of ['pointerdown','mousedown','click','keydown']) host.addEventListener(name,e => e.stopPropagation());
  return {host,box};
}
function addBadge(box, state, options, list) {
  const {record, local, working, at, team, evidence, selected, lang} = state;
  const t = (ko, en) => pick(lang, ko, en);
  if (!options.replies) return;
  if (record) {
    const label = record.kind === 'manual' ? t('답변 완료 · 직접 표시', 'Replied · Manual') : t('답변 완료', 'Replied');
    box.append(part('span','✓ '+(list ? t('답변 완료', 'Replied') : label),'status done'));
    if (!list) {
      if (options.dates && at) {
        const time = part('time',new Date(at).toLocaleString(lang === 'en' ? 'en-US' : 'ko-KR',{dateStyle:'medium',timeStyle:'short'}));
        time.dateTime = new Date(at).toISOString();
        box.append(time);
      }
      box.append(part('small',record.kind==='native' ? t('메일함에서 확인', 'Detected in mailbox') : team ? t('공유 기록', 'Shared record') : local ? t('이 PC 기록', 'This PC') : ''));
      if (evidence?.link) box.append(Object.assign(part('a', t('보낸 답장 확인', 'View sent reply')),{href:evidence.link,rel:'noopener',target:'_blank'}));
      else if (evidence?.outgoing) box.append(button(t('보낸 답장 확인', 'View sent reply'),() => evidence.outgoing.scrollIntoView({block:'center'})));
    }
  } else if (working || selected) {
    box.append(part('span',working || (selected==='required' ? t('답변 필요', 'Needs reply') : t('답변 불필요', 'No reply needed')),'status'));
  } else if (!list) box.append(part('small', t('답변 여부 미확인', 'Reply status unknown')));
}
export function drawMail(info,options,state,actions) {
  const {list,files,zips = [],heading,root} = info;
  const t = (ko, en) => pick(state.lang, ko, en);
  const nodes = [];
  const {host,box} = panel(list?'list':'bar');
  if (!list) box.append(part('strong', t('일잘랩오피스', 'Iljallab Office')));
  addBadge(box,state,options,list);
  if (list) {
    if (state.kinds.length) box.append(part('small',state.kinds.join(' · ')));
    if (box.childElementCount) {
      const target = heading || root.querySelector('td:last-of-type') || root;
      if (target !== root && target.matches('a,button,[role="button"]')) target.after(host);
      else target.append(host);
      nodes.push(host);
    }
    return nodes;
  }
  if (options.replies && info.key) {
    const select = document.createElement('select');
    select.ariaLabel = t('답변 상태 변경', 'Change reply status');
    select.append(
      new Option(t('상태 변경', 'Status'), ''),
      new Option(state.connected ? t('답변 완료 · 공유', 'Replied · Shared') : t('답변 완료 · 내 PC', 'Replied · Local'), 'manual'),
      new Option(t('답변 필요 · 내 PC', 'Needs reply · Local'), 'required'),
      new Option(t('답변 불필요 · 내 PC', 'No reply needed · Local'), 'skip'),
      new Option(t('내 표시 해제', 'Clear local mark'), 'clear'),
    );
    if (state.connected) select.add(new Option(t('공유 완료 해제', 'Clear shared mark'), 'clearTeam'));
    select.onchange = e => {
      const value = select.value;
      select.value = '';
      if (e.isTrusted && value) void actions.mark(value);
    };
    box.append(select);
  }
  if (state.warning) box.append(part('small',state.warning));
  if (options.replies && sharedAccountsOf(options).length && !info.account && info.id) box.append(button(t('공용 주소 확인', 'Verify shared email'),actions.confirm));
  const controls = part('span','','tools');
  box.append(controls);
  const note = part('span','','error');
  note.role = 'status';
  const show = text => { note.textContent = text; if (text) box.append(note); else note.remove(); };
  let waiting = false;
  async function run(items,mode) {
    if (waiting) return;
    if (!items.length) return show(t('열 문서를 선택하세요.', 'Select documents to open.'));
    if (mode === 'pair' && items.length !== 2) return show(t('나란히 볼 문서 두 개를 선택하세요.', 'Select 2 documents for side-by-side view.'));
    waiting = true;
    show(t('문서를 준비하고 있습니다…', 'Preparing document…'));
    try { show(await actions.open(items,mode) || ''); }
    catch (err) { show(err.message || t('메일에서 다시 열어 주세요.', 'Please reopen from the email.')); }
    finally { waiting = false; }
  }
  const picked = () => files.filter(f => actions.checked.has(f.fileId));
  if (options.bulk && files.length>1) {
    const choose = button(t('선택 열기', 'Open selected'),() => run(picked(),'open'));
    const update = () => {
      choose.textContent = picked().length
        ? t('선택 열기 ('+picked().length+')', 'Open selected ('+picked().length+')')
        : t('선택 열기', 'Open selected');
    };
    update();
    controls.append(
      part('small', t('열 수 있는 붙임자료 '+files.length+'개', files.length+' supported attachments')),
      button(t('모두 열기', 'Open all'),() => run(files,'open')),
      choose,
      button(t('나란히 열기', 'Split view'),() => run(picked().length?picked():files,'pair')),
    );
    controls.addEventListener('selectionchange',update);
  }
  if (heading && heading !== root && !heading.closest('a,button')) heading.after(host);
  else root.prepend(host);
  nodes.push(host);
  for (const f of files) {
    const file = panel('file');
    if (options.bulk && files.length>1) {
      const check = Object.assign(part('input'),{type:'checkbox',checked:actions.checked.has(f.fileId),ariaLabel:f.name + t(' 선택', ' select')});
      check.onchange = () => {
        if(check.checked) actions.checked.add(f.fileId); else actions.checked.delete(f.fileId);
        controls.dispatchEvent(new Event('selectionchange'));
      };
      file.box.append(check);
    }
    const open = button(t('일잘랩 열기', 'Open in Iljallab'),() => run([f],'open'),true);
    open.ariaLabel = f.name + t(' 일잘랩 열기', ' Open in Iljallab');
    file.box.append(open);
    if (options.preview) file.box.append(button(t('미리보기', 'Preview'),() => run([f],'preview')));
    file.box.append(button(t('내려받기', 'Download'),() => run([f],'download')));
    if (f.status) file.box.append(part('small','✓ '+f.status));
    if (f.anchor.matches('li,tr,[role=listitem]')) (f.anchor.querySelector('td:last-child')||f.anchor).append(file.host);
    else f.anchor.after(file.host);
    nodes.push(file.host);
  }
  for (const z of zips) {
    const zipPanel = panel('zip');
    const openZip = button(t('압축 풀고 열기', 'Unzip & Open'), () => run([z], 'zip-open'), true);
    openZip.ariaLabel = z.name + t(' 압축 풀고 열기', ' Unzip & Open');
    zipPanel.box.append(openZip, button(t('내려받기', 'Download'), () => run([z], 'download')));
    if (z.anchor.matches('li,tr,[role=listitem]')) (z.anchor.querySelector('td:last-child') || z.anchor).append(zipPanel.host);
    else z.anchor.after(zipPanel.host);
    nodes.push(zipPanel.host);
  }
  return nodes;
}
