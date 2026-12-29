import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { shot, sleep, startBrowser, until } from './helpers/browser.mjs';
import { makePdf } from './helpers/documents.mjs';
import { digest, patternedName, providerOf, sharedAccountsOf } from '../src/page/mail-settings.js';
import { normalizeStatus, normalizeTeam } from '../src/page/team.js';
import { allowedFile } from '../src/background/mail.js';

let a,b;
const account = 'office@example.org';
const ui = `<!doctype html><html lang="ko"><meta charset="utf-8">
<style>
body{font:15px system-ui;margin:42px auto;max-width:1000px;color:#263144;background:#f6f7fb}
main{background:white;padding:24px;border-radius:12px}h2{margin-top:0}
header{margin-bottom:10px}ul{padding:6px 20px;background:#f3f6fa;list-style:none}li{padding:9px 0}
a{color:#153050;text-decoration:none}textarea{width:600px;height:120px}
</style>
<header data-account-email="office@example.org">복지관 공용메일</header>
<main class="mail_view" data-mail-id="request-01">
<h2>사업계획서 제출 요청</h2>
<button id="reply">답장</button>
<ul class="list_attach">
<li><a href="/download/file-A" download="제출안내.pdf">제출안내.pdf</a></li>
<li><a href="/download/file-B" download="자료.pdf">자료.pdf</a></li>
<li><a href="/download/file-C" download="압축.zip">압축.zip</a></li>
</ul>
<div class="mail_body"><p>붙임자료를 참고해 주세요.</p>
<a download="가짜.pdf" href="/download/spam">가짜.pdf</a><span title="답장함"></span></div>
<div id="slot"></div>
</main>
<div role="status"></div>
<script>
document.querySelector('#reply').onclick=()=>{
 document.querySelector('#slot').innerHTML='<div class="compose" data-reply-to="request-01"><textarea></textarea><input type=file multiple><button id="send">보내기</button></div>';
 document.querySelector('#send').onclick=()=>{
   document.querySelector('#slot').replaceChildren();
   document.querySelector('[role=status]').innerHTML='메일을 보냈습니다. <button id="undo">실행 취소</button>';
   document.querySelector('#undo').onclick=()=>document.querySelector('[role=status]').textContent='발송이 취소되었습니다.';
 };
};
</script></html>`;
const bar = page => page.evaluate(()=>Array.from(document.querySelector('[data-office=bar]')?.shadowRoot.querySelectorAll('.wrap > :not(select)')||[],node=>node.innerText).join(' '));
async function click(page,label,type='bar',index=0) {
  await page.bringToFront();
  const el = await page.evaluateHandle((label,type,index)=>{
    const panel = document.querySelectorAll('[data-office="'+type+'"]')[index];
    return Array.from(panel.shadowRoot.querySelectorAll('button')).find(b=>b.textContent.startsWith(label));
  },label,type,index);
  await el.click();
}
async function mail(chrome,host='mail.daum.net') {
  const page = await chrome.browser.newPage();
  await page.setRequestInterception(true);
  page.on('request',request => request.resourceType()==='document' ?
    request.respond({body:ui,contentType:'text/html; charset=utf-8'}) : request.abort());
  page.on('console',message=>{if(message.type()==='warn') console.log(message.text());});
  await page.goto('https://'+host+'/read/INBOX/request-01');
  await until(()=>bar(page),'메일 도구');
  return page;
}
async function storage(chrome) { return chrome.worker.evaluate(()=>globalThis.chrome.storage.local.get(null)); }
const editorOf = async chrome => (await chrome.browser.pages()).find(p=>p.url().includes('view.html?doc=')&&!p.url().includes('preview=1'));
async function folder(chrome) {
  const page = await chrome.browser.newPage();
  await page.goto('chrome-extension://'+chrome.id+'/team.html');
  await page.evaluate(()=>{window.showDirectoryPicker=async()=>navigator.storage.getDirectory();});
  await page.type('#account',account);
  await page.click('#connect');
  await until(()=>page.evaluate(()=>document.querySelector('#connection').textContent.includes('연결됨')),'공유 폴더');
  return page;
}
before(async()=>{
  a=await startBrowser();
  b=await startBrowser();
});
after(async()=>{await Promise.all([a?.close(),b?.close()]);});

test('파일명 중복과 외부 첨부 주소, 잘못된 공유 상태를 거릅니다',async()=>{
  const date=new Date(2026,11,28);
  for(const pattern of ['org','date','modified']){
    const name=patternedName('신청서.hwpx',pattern,'복지관',date);
    assert.equal(patternedName(name,pattern,'복지관',date),name);
  }
  assert.equal(patternedName('신청서.hwpx','date','복지관',date),'20261228_복지관_신청서.hwpx');
  assert.equal(providerOf('https://evilmail.daum.net'),null);
  assert.equal(allowedFile('https://daum.net.evil.org/download','https://mail.daum.net/'),false);
  assert.equal(allowedFile('https://attach.mail.daum.net/download','https://mail.daum.net/'),true);
  assert.equal(normalizeStatus({kind:'manual',at:-1}),null);
  assert.equal(normalizeStatus({kind:'skip',at:Date.now()}),null);
  const hashA = await digest('office@example.org');
  const hashB = await digest('team2@example.org');
  const fakeDir = { name: 'Iljallab-Replies' };
  assert.deepEqual(normalizeTeam({ dir: fakeDir, account: hashA }), { dir: fakeDir, accounts: [{ hash: hashA, email: '' }] });
  assert.deepEqual(
    normalizeTeam({ dir: fakeDir, accounts: [{ hash: hashA, email: ' Office@Example.org ' }, { hash: hashA, email: 'dup' }, { hash: 'invalid', email: 'x@y.z' }, hashB] }),
    { dir: fakeDir, accounts: [{ hash: hashA, email: 'office@example.org' }, { hash: hashB, email: '' }] }
  );
  assert.deepEqual(sharedAccountsOf({ sharedAccount: hashA }), [hashA]);
  assert.deepEqual(sharedAccountsOf({ sharedAccount: hashA, sharedAccounts: [hashA, hashB, 'bad'] }), [hashA, hashB]);
});

test('같은 공용 원문은 두 크롬에서 완료로 보이고, 제목이 같은 새 메일과 본문 속 표시는 제외합니다',async()=>{
  const pages=await Promise.all([mail(a),mail(b)]);
  for(const page of pages){
    assert.doesNotMatch(await bar(page),/답변 완료/);
    await page.evaluate(()=>{
      const reply=document.createElement('article');
      reply.dataset.inReplyTo='request-01';
      reply.dataset.sent='true';
      reply.dataset.sentAt='2026-12-20T04:25:00Z';
      document.body.append(reply);
    });
    await until(async()=>/답변 완료/.test(await bar(page)),'공용 원문 답변');
    assert.match(await bar(page),/보낸 답장 확인/);
    await shot(page,'공용메일');
    await page.evaluate(()=>document.querySelector('main').dataset.mailId='request-02');
    await until(async()=>!/답변 완료/.test(await bar(page)),'다른 원문 분리');
    await page.evaluate(()=>document.querySelector('main').dataset.replied='true');
    await until(async()=>/답변 완료/.test(await bar(page)),'메일함 자체 답장 표시');
    await page.close();
  }
});

test('다음·네이버·Gmail·Outlook에서 동적으로 바뀌는 첨부와 설정을 반영합니다',async()=>{
  for(const host of ['mail.daum.net','mail.naver.com','mail.google.com','outlook.office.com']){
    const page=await mail(a,host);
    const count=()=>page.evaluate(()=>document.querySelectorAll('[data-office=file]').length);
    assert.equal(await count(),2);
    await page.evaluate(()=>document.querySelector('ul').insertAdjacentHTML('beforeend','<li><a download="신청서.hwpx" href="/download/d">신청서.hwpx</a></li>'));
    await until(async()=>await count()===3,'새 첨부 인식');
    await a.worker.evaluate(()=>chrome.storage.local.set({formats:['pdf']}));
    await until(async()=>await count()===2,'형식 적용');
    await a.worker.evaluate(()=>chrome.storage.local.set({providers:[]}));
    await until(async()=>await count()===0,'표시 끄기');
    await a.worker.evaluate(()=>chrome.storage.local.clear());
    await until(async()=>await count()===3,'표시 복구');
    await page.close();
  }
});

test('다운로드 주소가 가려진 파일과 목록의 문서 종류를 구별하고 본문은 무시합니다',async()=>{
  const page=await mail(a);
  await page.evaluate(()=>{
    document.querySelector('ul').outerHTML='<div class="file_attachments"><ul><li><span class="file_name">계획서.hwpx</span><button title="내려받기">저장</button></li></ul></div>'+
      '<div class="aQH"><span class="aQy" download_url="application/pdf:안내문.pdf:https://mail.daum.net/download/99"><span class="aV3">안내문.pdf</span></span></div>';
    const row=document.createElement('div');
    row.dataset.mailRow='';
    row.dataset.mailId='row-1';
    row.innerHTML='<span class="subject">요청서</span><span title="답장함">↩</span><span title="요청서.xlsx">문서</span>';
    document.body.prepend(row);
  });
  await until(()=>page.evaluate(()=>document.querySelector('[data-office=list]')?.shadowRoot.querySelector('.wrap')?.innerText.includes('XLSX')),'목록 문서 표시');
  const flags=await page.evaluate(()=>({
    names:[...document.querySelectorAll('[data-office=file]')].map(host=>host.shadowRoot.querySelector('button').ariaLabel),
    done:!!document.querySelector('[data-office=list]').shadowRoot.querySelector('.done'),
    body:document.querySelectorAll('.mail_body [data-office]').length,
  }));
  assert.deepEqual(flags,{names:['계획서.hwpx 일잘랩 열기','안내문.pdf 일잘랩 열기'],done:true,body:0});
  await page.close();
});

test('웹메일이 클릭 후 만드는 첨부는 내려받기 자동 열기를 꺼도 선택해서 열 수 있습니다',async()=>{
  await a.worker.evaluate(()=>chrome.storage.local.set({openDownloads:false}));
  const page=await mail(a);
  await page.evaluate(data=>{
    document.querySelector('ul').innerHTML='<li><span class="file_name">버튼.pdf</span><button title="내려받기" id="get">저장</button></li>';
    document.querySelector('#get').onclick=()=>{
      const blob=new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'application/pdf'});
      const link=Object.assign(document.createElement('a'),{href:URL.createObjectURL(blob),download:'버튼.pdf'});
      link.click();
    };
  },(await makePdf()).toString('base64'));
  await until(()=>page.evaluate(()=>document.querySelector('[data-office=file]')?.shadowRoot.querySelector('button').ariaLabel.startsWith('버튼.pdf')),'웹메일 자체 첨부');
  await click(page,'일잘랩 열기','file');
  const editor=await until(()=>editorOf(a),'버튼으로 열기');
  await editor.waitForSelector('.tab');
  assert.equal(await editor.$eval('.tab .title',el=>el.textContent),'버튼.pdf');
  await editor.close();
  await page.close();
  await a.worker.evaluate(()=>chrome.storage.local.clear());
});

test('나란히 열고 같은 파일을 다시 누르면 재사용하며 정확한 답장창으로만 첨부합니다', {timeout:60000},async()=>{
  const page=await mail(a);
  await a.worker.evaluate(base=>{
    globalThis.oldFetch=globalThis.fetch;
    globalThis.fetch=async url=>String(url).startsWith('https://mail.daum.net/download/') ?
      new Response(Uint8Array.from(atob(base),c=>c.charCodeAt(0))) : globalThis.oldFetch(url);
  },(await makePdf()).toString('base64'));
  await click(page,'미리보기','file');
  const preview=await until(async()=>(await a.browser.pages()).find(p=>p.url().includes('preview=1')),'미리보기 창');
  await preview.waitForSelector('body.preview .tab');
  assert.equal(await editorOf(a),undefined);
  await preview.close();
  await click(page,'나란히 열기');
  const editor=await until(()=>editorOf(a),'편집기');
  await until(()=>editor.evaluate(()=>document.querySelectorAll('.panes iframe.shown').length===2),'나란히 보기');
  await click(page,'일잘랩 열기','file');
  await until(async()=>editor.evaluate(()=>document.visibilityState==='visible'),'기존 탭으로 돌아가기');
  assert.equal(await editor.evaluate(()=>document.querySelectorAll('.tab').length),2);
  await a.worker.evaluate(()=>chrome.storage.local.set({organization:'복지관',attachPattern:'org'}));
  await editor.click('#reply-mail');
  await editor.waitForSelector('.attach-dialog button.primary:not(:disabled)');
  await page.evaluate(()=>document.querySelector('main').dataset.mailId='different');
  await editor.click('.attach-dialog button.primary');
  await editor.waitForSelector('.attach-notice[data-error="true"]');
  assert.equal(await page.$('.compose'),null);
  await page.evaluate(()=>document.querySelector('main').dataset.mailId='request-01');
  await sleep(600);
  await editor.bringToFront();
  await editor.click('.attach-dialog button.primary');
  await until(()=>page.evaluate(()=>document.querySelector('input[type=file]')?.files.length===1),'원래 답장 첨부');
  assert.equal(await page.evaluate(()=>document.querySelector('input[type=file]').files[0].name),'복지관_제출안내.pdf');
  assert.doesNotMatch(await bar(page),/답변 완료/);
  await page.click('#send');
  await page.click('#undo');
  await sleep(3100);
  assert.doesNotMatch(await bar(page),/답변 완료/);
  await page.click('#reply');
  await page.click('#send');
  await page.evaluate(()=>document.querySelector('#undo').remove());
  await until(async()=>/답변 완료/.test(await bar(page)),'발송 확인');
  await editor.close(); await page.close();
  await a.worker.evaluate(()=>{globalThis.fetch=globalThis.oldFetch;});
});

test('직접 완료 기록만 공유하고 계정·메일이 다르면 분리합니다',async()=>{
  await a.worker.evaluate(()=>chrome.storage.local.clear());
  const teamA=await folder(a), teamB=await folder(b);
  const mailA=await mail(a);
  await until(async()=>/공유 폴더 연결됨/.test(await bar(mailA)),'공용 주소 확인');
  const select=await mailA.evaluateHandle(()=>document.querySelector('[data-office=bar]').shadowRoot.querySelector('select'));
  await select.focus(); await mailA.keyboard.press('ArrowDown'); await mailA.keyboard.press('Enter');
  await until(async()=>/답변 완료/.test(await bar(mailA)),'직접 완료');
  const key=await digest(['daum',await digest(account),'request-01']);
  const name='reply-'+key+'.json';
  // 독립된 두 테스트 프로필의 가상 폴더 사이에서 공유 드라이브의 파일 전달만 모사합니다.
  const body=await teamA.evaluate(async name=>{
    const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('Iljallab-Replies');
    return (await (await dir.getFileHandle(name)).getFile()).text();
  },name);
  assert.deepEqual(Object.keys(JSON.parse(body)).sort(),['at','kind']);
  assert.doesNotMatch(JSON.stringify(await storage(a)),/office@|제출안내|request-01/);
  await teamB.evaluate(async(name,body)=>{
    const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('Iljallab-Replies');
    const writer=await (await dir.getFileHandle(name,{create:true})).createWritable();
    await writer.write(body); await writer.close();
  },name,body);
  const mailB=await mail(b);
  assert.match(await bar(mailB),/공유 기록/);
  await mailB.evaluate(()=>document.querySelector('header').dataset.accountEmail='second@example.org');
  await until(async()=>!/답변 완료/.test(await bar(mailB)),'계정 분리');
  await Promise.all([mailA,mailB,teamA,teamB].map(p=>p.close()));
});

test('다음 메일의 /top/INBOX 경로와 ico_reply·screen_out 구조를 정확히 인식합니다', async () => {
  const daumListHtml = `<!doctype html><html lang="ko"><meta charset="utf-8">
  <style>.screen_out{position:absolute;width:0;height:0;overflow:hidden}.ico_reply{display:inline-block;width:14px;height:14px}</style>
  <header><div class="util_mail"><span title="office@example.org">내 계정</span></div></header>
  <div id="kakaoContent">
    <h2 class="screen_out">받은메일함</h2>
    <div id="mailList" class="view_area">
      <ul class="list_mail">
        <li class="mail_item"><span class="img_mail_v1 ico_reply"></span><a class="tit_subject" href="/top/INBOX/000000000000aaa">답장한 공문</a></li>
        <li class="mail_item new_mail"><a class="tit_subject" href="/top/INBOX/000000000000bbb">새 공문</a><button class="btn_reply"><span class="img_mail_v1 ico_reply"></span>답장</button></li>
      </ul>
    </div>
  </div></html>`;
  const daumReadHtml = `<!doctype html><html lang="ko"><meta charset="utf-8">
  <style>.screen_out{position:absolute;width:0;height:0;overflow:hidden}.ico_reply{display:inline-block;width:14px;height:14px}</style>
  <aside><div class="profile_mail"><div>복지관</div><span>office@example.org</span></div></aside>
  <main id="mailContent">
    <h2 class="screen_out">메일 본문</h2>
    <div class="info_subject">공문 회신 요청</div>
    <button><span class="ico_reply"></span>답장</button>
    <ul class="list_attach">
      <li><button>내려받기 (서식 1)현황보고서.hwpx</button><span>241.8KB</span><a href="#">미리보기</a></li>
    </ul>
  </main></html>`;

  const page = await a.browser.newPage();
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    if (req.resourceType() !== 'document') return req.abort();
    const isRead = req.url().includes('/top/INBOX/000000000000');
    return req.respond({ body: isRead ? daumReadHtml : daumListHtml, contentType: 'text/html; charset=utf-8' });
  });

  await page.goto('https://mail.daum.net/top/INBOX');
  await until(() => page.evaluate(() => document.querySelectorAll('[data-office="list"]').length === 1), '다음 목록 답장 아이콘');
  const listCheck = await page.evaluate(() => ({
    barCount: document.querySelectorAll('[data-office="bar"]').length,
    listCount: document.querySelectorAll('[data-office="list"]').length,
    firstDone: !!document.querySelectorAll('.mail_item')[0].querySelector('[data-office="list"]')?.shadowRoot?.querySelector('.done'),
    secondDone: !!document.querySelectorAll('.mail_item')[1].querySelector('[data-office="list"]'),
  }));
  assert.deepEqual(listCheck, { barCount: 0, listCount: 1, firstDone: true, secondDone: false });

  await page.goto('https://mail.daum.net/top/INBOX/000000000000bbb');
  await until(() => bar(page), '다음 /top/INBOX/<id> 읽기 바');
  const readCheck = await page.evaluate(() => ({
    hasSelect: !!document.querySelector('[data-office="bar"]')?.shadowRoot?.querySelector('select'),
    barAfterSubject: document.querySelector('.info_subject')?.nextElementSibling?.dataset?.office === 'bar',
    doneFromButton: !!document.querySelector('[data-office="bar"]')?.shadowRoot?.querySelector('.done'),
    fileButtons: document.querySelectorAll('[data-office="file"]').length,
    fileLabel: document.querySelector('[data-office="file"]')?.shadowRoot?.querySelector('button')?.ariaLabel || '',
  }));
  assert.deepEqual(readCheck, { hasSelect: true, barAfterSubject: true, doneFromButton: false, fileButtons: 1, fileLabel: '(서식 1)현황보고서.hwpx 일잘랩 열기' });
  await page.close();
});

test('하나의 공유 폴더에 여러 공용메일 주소를 등록·삭제하고 계정별로 분리 공유합니다', async () => {
  await Promise.all([a, b].map(c => c.worker.evaluate(() => chrome.storage.local.clear())));
  const second = 'team2@example.org';
  const third = 'team3@example.org';
  const openTeam = async chrome => {
    const page = await chrome.browser.newPage();
    await page.goto('chrome-extension://' + chrome.id + '/team.html');
    await page.evaluate(() => { window.showDirectoryPicker = async () => navigator.storage.getDirectory(); });
    if (await page.evaluate(() => !document.querySelector('#disconnect').hidden)) {
      await page.click('#disconnect');
      await until(() => page.evaluate(() => document.querySelector('#connection').textContent.includes('연결 안 됨')), '기존 연결 초기화');
    }
    await page.type('#account', `${account}, ${second}`);
    await page.click('#add-account');
    await until(() => page.evaluate(() => document.querySelectorAll('.team-account-item').length === 2), '2개 추가');
    await page.click('#connect');
    await until(() => page.evaluate(() => document.querySelector('#connection').textContent.includes('연결됨 (공용메일 2개)')), '2개 연결');
    return page;
  };
  const [teamA, teamB] = await Promise.all([openTeam(a), openTeam(b)]);

  // 연결된 상태에서 폴더 재선택 없이 3번째 주소 즉시 추가 및 삭제 검증
  await teamA.type('#account', third);
  await teamA.click('#add-account');
  await until(() => teamA.evaluate(() => document.querySelector('#connection').textContent.includes('공용메일 3개')), '3번째 주소 즉시 추가');
  await teamA.evaluate(email => {
    const item = [...document.querySelectorAll('.team-account-item')].find(li => li.textContent.includes(email));
    item.querySelector('button').click();
  }, third);
  await until(() => teamA.evaluate(() => document.querySelector('#connection').textContent.includes('공용메일 2개')), '3번째 주소 삭제');

  // 브라우저 A: office@example.org는 multi-01 완료, team2@example.org는 multi-02 완료
  const mailA = await mail(a);
  await mailA.evaluate(() => { document.querySelector('main').dataset.mailId = 'multi-01'; });
  await until(async () => /공유 폴더 연결됨/.test(await bar(mailA)), '첫 번째 공용메일 연결');
  const markManual = async page => {
    const select = await page.evaluateHandle(() => document.querySelector('[data-office=bar]').shadowRoot.querySelector('select'));
    await select.focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
  };
  await markManual(mailA);
  await until(async () => /답변 완료/.test(await bar(mailA)), '첫 번째 공용메일 완료');

  await mailA.evaluate(email => {
    document.querySelector('header').dataset.accountEmail = email;
    document.querySelector('main').dataset.mailId = 'multi-02';
  }, second);
  await until(async () => /공유 폴더 연결됨/.test(await bar(mailA)), '두 번째 공용메일 연결');
  await markManual(mailA);
  await until(async () => /답변 완료/.test(await bar(mailA)), '두 번째 공용메일 완료');

  // chrome.storage.local에는 평문 이메일 주소가 저장되지 않음
  assert.doesNotMatch(JSON.stringify(await storage(a)), /office@|team2@|team3@/);

  // 두 계정의 해시 기록 파일을 브라우저 B의 가상 공유 폴더로 복사
  const key1 = await digest(['daum', await digest(account), 'multi-01']);
  const key2 = await digest(['daum', await digest(second), 'multi-02']);
  for (const name of ['reply-' + key1 + '.json', 'reply-' + key2 + '.json']) {
    const body = await teamA.evaluate(async fileName => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('Iljallab-Replies');
      return (await (await dir.getFileHandle(fileName)).getFile()).text();
    }, name);
    await teamB.evaluate(async (fileName, text) => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('Iljallab-Replies');
      const writer = await (await dir.getFileHandle(fileName, { create: true })).createWritable();
      await writer.write(text);
      await writer.close();
    }, name, body);
  }

  // 브라우저 B 검증: 계정별 격리 및 다중 공용메일 공유 확인
  const mailB = await mail(b);
  await mailB.evaluate(() => { document.querySelector('main').dataset.mailId = 'multi-01'; });
  await until(async () => /공유 기록/.test(await bar(mailB)), '브라우저 B 첫 번째 공용메일 공유');

  // 같은 메일 번호(multi-01)라도 두 번째 공용메일에서는 완료로 섞이지 않음
  await mailB.evaluate(email => {
    document.querySelector('header').dataset.accountEmail = email;
  }, second);
  await until(async () => /공유 폴더 연결됨/.test(await bar(mailB)) && !/답변 완료/.test(await bar(mailB)), '같은 메일 번호 계정 격리');

  // 두 번째 공용메일의 multi-02는 공유 기록으로 완료 표시
  await mailB.evaluate(() => {
    document.querySelector('main').dataset.mailId = 'multi-02';
  });
  await until(async () => /공유 기록/.test(await bar(mailB)), '브라우저 B 두 번째 공용메일 공유');

  // 미등록 계정은 공유 폴더 미연결
  await mailB.evaluate(() => {
    document.querySelector('header').dataset.accountEmail = 'other@example.org';
  });
  await until(async () => !/답변 완료|공유 폴더 연결됨/.test(await bar(mailB)), '미등록 계정 분리');

  await Promise.all([mailA, mailB, teamA, teamB].map(p => p.close()));
});

test('한글·영어 언어 설정 전환 시 팝업·공용메일 설정·메일 화면이 즉시 바뀝니다', async () => {
  await a.worker.evaluate(() => chrome.storage.local.set({ language: 'en' }));
  const popup = await a.browser.newPage();
  await popup.goto('chrome-extension://' + a.id + '/popup.html');
  await until(() => popup.evaluate(() => document.querySelector('#brand-title')?.textContent === 'Iljallab Office'), '팝업 영어');
  assert.equal(await popup.$eval('#nav-zip', el => el.textContent), 'Unzip');
  assert.equal(await popup.$eval('#lang-toggle', el => el.textContent), '한글');

  const team = await a.browser.newPage();
  await team.goto('chrome-extension://' + a.id + '/team.html');
  await until(() => team.evaluate(() => document.querySelector('#team-title')?.textContent === 'Share Reply Status Across Team'), '공용메일 설정 영어');

  const page = await mail(a);
  await until(async () => /Iljallab Office/.test(await bar(page)), '메일 바 영어');
  const openBtnText = await page.evaluate(() => document.querySelector('[data-office="file"]')?.shadowRoot?.querySelector('button')?.textContent);
  assert.equal(openBtnText, 'Open in Iljallab');

  // 다시 한국어로 전환
  await popup.bringToFront();
  await popup.click('#lang-toggle');
  await until(() => popup.evaluate(() => document.querySelector('#brand-title')?.textContent === '일잘랩오피스'), '팝업 한국어 복구');
  await until(async () => /일잘랩오피스/.test(await bar(page)), '메일 바 한국어 복구');

  await a.worker.evaluate(() => chrome.storage.local.set({ language: 'auto' }));
  await Promise.all([popup, team, page].map(p => p.close()));
});
