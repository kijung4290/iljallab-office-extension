import { sharedAccountsOf } from '../page/mail-settings.js';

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
  const {record, local, working, at, team, evidence, selected} = state;
  if (!options.replies) return;
  if (record) {
    const label = record.kind === 'manual' ? '답변 완료 · 직접 표시' : '답변 완료';
    box.append(part('span','✓ '+(list?'답변 완료':label),'status done'));
    if (!list) {
      if (options.dates && at) {
        const time = part('time',new Date(at).toLocaleString('ko-KR',{dateStyle:'medium',timeStyle:'short'}));
        time.dateTime = new Date(at).toISOString();
        box.append(time);
      }
      box.append(part('small',record.kind==='native'?'메일함에서 확인':team?'공유 기록':local?'이 PC 기록':''));
      if (evidence?.link) box.append(Object.assign(part('a','보낸 답장 확인'),{href:evidence.link,rel:'noopener',target:'_blank'}));
      else if (evidence?.outgoing) box.append(button('보낸 답장 확인',() => evidence.outgoing.scrollIntoView({block:'center'})));
    }
  } else if (working || selected) {
    box.append(part('span',working || (selected==='required'?'답변 필요':'답변 불필요'),'status'));
  } else if (!list) box.append(part('small','답변 여부 미확인'));
}
export function drawMail(info,options,state,actions) {
  const {list,files,zips = [],heading,root} = info;
  const nodes = [];
  const {host,box} = panel(list?'list':'bar');
  if (!list) box.append(part('strong','일잘랩오피스'));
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
    select.ariaLabel = '답변 상태 변경';
    select.append(new Option('상태 변경',''),new Option(state.connected?'답변 완료 · 공유':'답변 완료 · 내 PC','manual'),new Option('답변 필요 · 내 PC','required'),
      new Option('답변 불필요 · 내 PC','skip'),new Option('내 표시 해제','clear'));
    if (state.connected) select.add(new Option('공유 완료 해제','clearTeam'));
    select.onchange = e => {
      const value = select.value;
      select.value = '';
      if (e.isTrusted && value) void actions.mark(value);
    };
    box.append(select);
  }
  if (state.warning) box.append(part('small',state.warning));
  if (options.replies && sharedAccountsOf(options).length && !info.account && info.id) box.append(button('공용 주소 확인',actions.confirm));
  const controls = part('span','','tools');
  box.append(controls);
  const note = part('span','','error');
  note.role = 'status';
  const show = text => { note.textContent = text; if (text) box.append(note); else note.remove(); };
  let waiting = false;
  async function run(items,mode) {
    if (waiting) return;
    if (!items.length) return show('열 문서를 선택하세요.');
    if (mode === 'pair' && items.length !== 2) return show('나란히 볼 문서 두 개를 선택하세요.');
    waiting = true;
    show('문서를 준비하고 있습니다…');
    try { show(await actions.open(items,mode) || ''); }
    catch (err) { show(err.message || '메일에서 다시 열어 주세요.'); }
    finally { waiting = false; }
  }
  const picked = () => files.filter(f => actions.checked.has(f.fileId));
  if (options.bulk && files.length>1) {
    const choose = button('선택 열기',() => run(picked(),'open'));
    const update = () => { choose.textContent = picked().length ? '선택 열기 ('+picked().length+')' : '선택 열기'; };
    update();
    controls.append(part('small','열 수 있는 붙임자료 '+files.length+'개'),button('모두 열기',() => run(files,'open')),choose,
      button('나란히 열기',() => run(picked().length?picked():files,'pair')));
    controls.addEventListener('selectionchange',update);
  }
  if (heading && heading !== root && !heading.closest('a,button')) heading.after(host);
  else root.prepend(host);
  nodes.push(host);
  for (const f of files) {
    const file = panel('file');
    if (options.bulk && files.length>1) {
      const check = Object.assign(part('input'),{type:'checkbox',checked:actions.checked.has(f.fileId),ariaLabel:f.name+' 선택'});
      check.onchange = () => {
        if(check.checked) actions.checked.add(f.fileId); else actions.checked.delete(f.fileId);
        controls.dispatchEvent(new Event('selectionchange'));
      };
      file.box.append(check);
    }
    const open = button('일잘랩 열기',() => run([f],'open'),true);
    open.ariaLabel = f.name + ' 일잘랩 열기';
    file.box.append(open);
    if (options.preview) file.box.append(button('미리보기',() => run([f],'preview')));
    file.box.append(button('내려받기',() => run([f],'download')));
    if (f.status) file.box.append(part('small','✓ '+f.status));
    if (f.anchor.matches('li,tr,[role=listitem]')) (f.anchor.querySelector('td:last-child')||f.anchor).append(file.host);
    else f.anchor.after(file.host);
    nodes.push(file.host);
  }
  for (const z of zips) {
    const zipPanel = panel('zip');
    const openZip = button('압축 풀고 열기', () => run([z], 'zip-open'), true);
    openZip.ariaLabel = z.name + ' 압축 풀고 열기';
    zipPanel.box.append(openZip, button('내려받기', () => run([z], 'download')));
    if (z.anchor.matches('li,tr,[role=listitem]')) (z.anchor.querySelector('td:last-child') || z.anchor).append(zipPanel.host);
    else z.anchor.after(zipPanel.host);
    nodes.push(zipPanel.host);
  }
  return nodes;
}
