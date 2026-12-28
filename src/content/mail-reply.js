import { accountEmail, all, composers, controlLabel, controlSelector, messageID, replyButton, replyLabel, trustedUI, visible } from './mail-dom.js';

// 답장을 시작한 원문과 작성창 하나를 연결합니다. 다른 탭이나 새 작성창에는 넘기지 않습니다.
const send = /^(보내기|메일 보내기|전송|send)$/i;
const cancel = /^(보내기 취소|발송 취소|실행취소|실행 취소|전송 취소|취소|undo|discard|삭제|닫기|임시저장)$/i;
const success = /^(?:메일(?:을|이)?\s*(?:정상적으로\s*|성공적으로\s*)?(?:보냈습니다|발송되었습니다|전송되었습니다|보내기 완료|발송 완료|전송 완료)|보냈습니다|메시지를 보냈습니다|메일을 보냈어요|message sent|email sent|your message has been sent)[.!]?(?:\s|$)/i;
const failed = /발송.{0,8}(실패|취소)|보내기.{0,4}(실패|취소됨)|전송.{0,8}(실패|취소)|실행 취소됨|sending (?:failed|undone)|message (?:not sent|undone)/i;
const ALERT = '[role="alert"],[role="status"],[role="alertdialog"],[aria-live="polite"],[aria-live="assertive"],.toast,.toast_message,.layer_alert,.message_notice,.mail_success,.send_complete,.info_complete,.bAq';
const notices = () => all(document,ALERT).filter(visible).map(n => n.innerText.trim()).filter(t => t.length < 320);
export function watchReply({getReads, enabled, schedule, save}) {
  let job;
  let expiry;
  const reset = () => { clearTimeout(expiry); clearTimeout(job?.timer); job = null; schedule(); };
  const valid = () => job && enabled() && job.email === accountEmail() && Date.now() < job.until;
  const same = info => info.root.isConnected && messageID(info.root) === info.id && info.email === accountEmail();
  function begin(info) {
    if (!info?.key || !same(info)) return false;
    const before = new Set(composers());
    if (before.size) return false;
    reset();
    job = {info, before, email:accountEmail(), until:Date.now()+15*60*1000, href:location.href};
    expiry = setTimeout(reset,15*60*1000);
    return true;
  }
  function target(key) {
    if (!valid() || key !== job.info.key || job.sending) return null;
    const choices = composers().filter(el => !job.before.has(el));
    if (choices.length !== 1) return null;
    const [box] = choices;
    if (job.box && job.box !== box) return null;
    const replyTo = box.dataset.replyTo || box.dataset.inReplyTo ||
      box.querySelector('input[type="hidden"]:is([name="originalMailId"],[name="replyMailId"],[name="inReplyTo"])')?.value;
    if (replyTo ? replyTo !== job.info.id : (!same(job.info) || location.href !== job.href)) return null;
    job.box = box;
    return box;
  }
  window.__iljallabReplyTarget = target;
  window.__iljallabReplyFiles = (key,input,files,meta) => {
    if (target(key)?.contains(input)) job.files = {input,files,meta};
  };
  chrome.runtime.onMessage.addListener((message,sender,reply) => {
    if (sender.id !== chrome.runtime.id || message.type !== 'mail-reply') return;
    const info = getReads().find(r => r.key === message.key);
    if (!enabled() || !info || !same(info) || !info.key) {
      reply({ok:false,error:'처음 문서를 연 메일로 돌아가서 다시 시도하세요.'}); return;
    }
    if (target(info.key)) { reply({ok:true}); return; }
    const button = replyButton(info.root);
    if (!button || !begin(info)) {
      reply({ok:false,error:'원문 답장 버튼을 확인할 수 없습니다. 다른 작성창을 닫거나 메일에 첨부를 이용하세요.'}); return;
    }
    button.click();
    reply({ok:true});
  });
  function onSend(el) {
    if (!valid() || job.sending) return;
    const box = target(job.info.key);
    if (!box || (!box.contains(el) && (composers().length !== 1 || !el.closest('.toolbar,.mail_toolbar,.write_toolbar,[role="toolbar"]')))) return;
    job.sending = Date.now();
    // 보낼 때 원래 답장창의 첨부 입력칸에 그대로 남아 있는 파일만 답변 기록과 연결합니다.
    if (job.files && box.contains(job.files.input)) {
      const {input,files,meta} = job.files;
      const remaining = Array.from(input.files);
      job.confirmed = meta.filter((f,i)=>f.fileId && remaining.includes(files[i])).map(f=>f.fileId);
    }
    job.old = new Set(notices());
    clearTimeout(expiry);
    expiry = setTimeout(reset,60000);
    schedule();
  }
  document.addEventListener('click',e => {
    if (!e.isTrusted || !enabled()) return;
    const el = e.target.closest?.(controlSelector);
    if (!trustedUI(el)) return;
    const label = controlLabel(el);
    if (replyLabel.test(label)) {
      const reads = getReads();
      const info = reads.find(r => r.root.contains(el)) || (reads.length === 1 && replyButton(reads[0].root) === el && reads[0]);
      if (!begin(info)) reset();
    } else if (job && cancel.test(label)) reset();
    else if (send.test(label)) onSend(el);
    else if (job && /^(새 메일|메일쓰기|쓰기|전달|forward|compose)$/i.test(label)) reset();
  },true);
  document.addEventListener('keydown',e => {
    if (e.isTrusted && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) onSend(e.target);
  },true);
  function check() {
    if (!job) return;
    if (!valid()) { reset(); return; }
    if (!job.sending) {
      if (target(job.info.key)) return;
      if (job.box && (!visible(job.box) || !same(job.info))) reset();
      return;
    }
    const alerts = notices().filter(t => !job.old.has(t));
    if (alerts.some(t => failed.test(t))) { reset(); return; }
    if (job.timer || !alerts.some(t => success.test(t))) return;
    const pending = job;
    // 보내기 취소가 가능한 동안에는 완료 기록을 만들지 않습니다.
    function settle() {
      if (job !== pending || !valid()) return;
      if (notices().some(text => failed.test(text) && !job.old.has(text))) { reset(); return; }
      if (all(document,ALERT).some(alert => visible(alert) && /실행\s*취소|보내기 취소|전송 취소|\bundo\b/i.test(alert.innerText))) {
        job.timer = setTimeout(settle,1000);
        return;
      }
      if (job.box?.isConnected && visible(job.box)) { reset(); return; }
      const info = job.info;
      const at = job.sending;
      reset();
      void save(info,'sent',at,pending.confirmed);
    }
    job.timer = setTimeout(settle,2500);
  }
  return {
    check, reset,
    status: info => job && job.info.key === info.key && valid() ?
      (job.sending ? '발송 확인 중' : job.box ? '답변 작성 중' : '') : '',
  };
}
