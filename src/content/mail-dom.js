import { extensionOf, safeName, isSupported } from '../page/formats.js';
import { digest } from '../page/mail-settings.js';
import { pick } from '../page/i18n.js';

// 본문, 인용문, 작성창 안의 요소는 메일 서비스가 제공하는 도구로 취급하지 않습니다.
const BODY = '.mail_body, .mailBody, .mail_view_body, .mail_view_contents, .read_body, .message-body, .tx-content-container, .a3s, .gmail_quote, [data-message-body], [data-testid="message-body"], [aria-label="Message body"], blockquote, [contenteditable="true"]';
const COMPOSE = '[data-compose], .M9, .compose, .mail_write, .write_mail, .write_area, [role="dialog"]';
const HIDDEN_TEXT = '.screen_out, .blind, .sr-only, .a11y, .ir_pm';
export const visible = el => {
  if (!el || !el.getClientRects().length || el.closest('[hidden],[aria-hidden="true"]')) return false;
  if (el.matches(HIDDEN_TEXT)) return false;
  const style = getComputedStyle(el);
  if (style.visibility === 'hidden' || style.display === 'none') return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 1 || rect.height > 1;
};
export const trustedUI = el => el && !el.closest(BODY);
export const all = (root, selector) => Array.from(root.querySelectorAll(selector)).filter(trustedUI);
const first = (root, selector) => all(root, selector).find(visible);
const READ = '[data-mail-read], .mail_view_wrap, .mail_view, .mail_read, .read_mail, .wrap_read, .view_mail, .mail_viewer, .area_read, .read_area, .mailView, .mail-read, .message-view, #readArea, #mailRead, .wrap_view, .mail_viewer_wrap, #mailView, #mailContent, .mail_cont, .content_mail, .contents_mail, .box_mail_view, .wrap_mail_view, .mail_read_wrap, .view_content, .read_content, [data-app-section="ReadingPane"], [data-testid="reading-pane"], .adn[data-message-id], .adn:has([data-legacy-message-id])';
const LIST = '[data-mail-row], .list_mail > li, .mail_list > li, .mail_list_item, .mail_item, .mailList > li, tr.zA, [role="option"][data-convid], [role="row"][data-message-id]';
const HEAD = '[data-mail-subject], .mail_view_header, .mail_header, .read_header, .head_read, .head_mail, .info_subject, .tit_subject, .tit_mail, .mail_title, .view_subject, .subject, .hP, [data-testid="message-subject"], h2:not(.screen_out):not(.blind), h3:not(.screen_out):not(.blind), h4:not(.screen_out):not(.blind)';
const FILES = '[data-attachment], [data-attachment-id], [download_url], .aQH, .aQy, .file_attachments, .list_attach, .list_file, .attach_file, .attach_list, .file_list, .area_attach, .mail_attach, .attachment, .attachments, [class*="attach" i], [data-testid*="attachment" i], [aria-label*="첨부파일"], [aria-label*="Attachment" i]';
const ROW = '[data-attachment], [data-attachment-id], [download_url], .aQy, li, tr, .file_item, .item_file, .item_attach, .attachment, [role="listitem"], [data-testid="attachment"]';
const NAME = '[download], [data-filename], [data-file-name], [download_url], .aV3, .file_name, .filename, .name_file, .txt_name, .tit_file, .link_file, [title], [aria-label], a, button, [role="button"], span, strong';
const sentFlag = /^(답장함|답장했음|답장한 메일|답장 완료|답장한 메일입니다|답장을 보낸 메일입니다|회신함|회신 완료|회신한 메일|회신한 메일입니다|replied|answered|you replied to this message)[.!]?$/i;
let confirmed = '';
export async function confirmAddress(accounts, lang = 'ko') {
  const list = Array.isArray(accounts) ? accounts : (accounts ? [accounts] : []);
  const value = prompt(pick(
    lang,
    '이 탭에 로그인한 공용메일 주소를 입력하세요. 등록한 공용메일 주소 중 하나와 일치할 때만 이 탭에서 공유합니다. 비밀번호는 입력하지 마세요.',
    'Enter the shared mailbox address signed in on this tab. Sync runs only when it matches one of your registered addresses. Do not enter a password.',
  ))?.trim().toLowerCase();
  if (!value) return;
  if (!value.includes('@') || !list.includes(await digest(value))) {
    alert(pick(
      lang,
      '공유 폴더에 등록한 공용메일 주소와 일치하지 않습니다.',
      'This email does not match any shared mailbox address registered for your shared folder.',
    ));
    return;
  }
  confirmed = value;
}
export function clearAddress() { confirmed = ''; }
export function accountEmail() {
  const hints = all(document, '[data-account-email], [data-user-email], #kakaoAccount, #kakaoHead .txt_email, .gnb_my_mail, .gnb_mail_address, .my_account .email, .account_email, [aria-label*="Google 계정"], [aria-label*="Google Account"], #O365_MeFlexPane_ButtonID, header [aria-label*="계정"], #kakaoGnb [title*="@"], .util_mail [title*="@"], .profile_mail, .info_profile .txt_mail, .info_user .txt_email, .gnb_login_info .mail_address, .user_info .email, .profile_info .email, .account_info .email, .my_info .txt_email');
  const addresses = new Set();
  const profiles = all(document,'header, aside, nav, #kakaoHead, #daumHead, #kakaoGnb, #gnb, .gnb_area, .account_area, .profile_area, .util_mail, .profile_mail, [class*="profile" i], #gb, .info_my, .my_info, .user_profile, .profile_menu, .info_account, .gnb_my, [role="banner"]');
  for (const section of profiles) {
    if (section.closest(READ + ',' + LIST) || section.querySelector(READ + ',' + LIST)) continue;
    hints.push(...all(section,'[title*="@"],[aria-label*="@"],[data-email],[class*="email" i],[class*="mail" i],[class*="addr" i]'));
    for (const leaf of all(section,'span,p,div,a,strong')) {
      if (!leaf.children.length && leaf.textContent.length < 80 && leaf.textContent.includes('@')) hints.push(leaf);
    }
  }
  for (const el of hints) {
    if (el.closest(READ + ',' + LIST) || el.querySelector(READ + ',' + LIST)) continue;
    const raw = el.dataset.accountEmail || el.dataset.userEmail || el.dataset.email || [el.ariaLabel,el.title,el.textContent].join(' ');
    const email = raw.match(/[\w.+%-]+@[\w.-]+\.[a-z]{2,}/i)?.[0]?.toLowerCase();
    if (email) addresses.add(email);
  }
  if (addresses.size || /(?:logout|login|signout)/i.test(location.pathname)) clearAddress();
  return addresses.size === 1 ? [...addresses][0] : addresses.size ? '' : confirmed;
}
function routeID(href) {
  if (!href) return '';
  try {
    const url = new URL(href, location.href);
    if (url.origin !== location.origin) return '';
    const path = url.pathname + url.search + url.hash;
    const queryId = /[?&#](?:mailId|mailNo|mailUid|messageId|mid|uid)=([^&?#]+)/i.exec(path)?.[1];
    if (queryId) return queryId;
    const match = /(?:^|[\/#])(?:read|view|item|mailview)\/([^#?]+)/i.exec(path);
    if (match) return match[1].replace(/\/+$/, '');
    const daum = /^\/(?:top|v2\/folders)\/(?!write|compose|setting|config)[^/?#]+\/([^/?#]+)/i.exec(url.pathname)?.[1] ||
      /^\/v2\/mails\/(?!write|compose|list)([^/?#]+)/i.exec(url.pathname)?.[1];
    if (daum) return daum;
    return /#(?:inbox|all|sent|starred|archive|trash|spam|important)\/([^/?#]+)/i.exec(path)?.[1] || '';
  } catch { return ''; }
}
export function messageID(root, list = false) {
  const idNode = root.matches('[data-mail-id],[data-message-id],[data-mail-uid],[data-mail-no],[data-legacy-message-id]') ? root :
    first(root,'[data-mail-id],[data-message-id],[data-mail-uid],[data-mail-no],[data-legacy-message-id]');
  const data = idNode?.dataset;
  const link = all(root, 'a[href]').find(el => routeID(el.href));
  return data?.mailId || data?.mailUid || data?.mailNo || data?.legacyMessageId || data?.messageId ||
    (list ? routeID(link?.href) : routeID(location.href));
}
export async function identify(root, provider, account, list = false) {
  const id = messageID(root, list);
  // 스레드 제목, 발신자, 로그인 순서(u/0)를 식별자로 저장하지 않습니다.
  const key = id && account ? await digest([provider, account, id]) : '';
  return { root, id, key, account, email:list?'':accountEmail(), list, heading: first(root, HEAD) };
}
export function mailRoots() {
  const rows = all(document, LIST).filter(el => visible(el) && !el.parentElement.closest(LIST));
  let reads = all(document, READ).filter(el => visible(el) && !el.closest(LIST + ',' + COMPOSE) && !el.querySelector(LIST));
  reads = reads.filter(el => !reads.some(other => other !== el && el.contains(other)));
  if (!reads.length) {
    const main = first(document,'main,[role="main"], #kakaoContent, #content, #contents') || document.body;
    if ((routeID(location.href) || main.hasAttribute('data-mail-id') || (!rows.length && first(main, FILES))) && !/\/(write|compose)(?:[/?#]|$)/i.test(location.href) &&
        (first(main, HEAD) || first(main, FILES))) reads.push(main);
  }
  return { reads, rows: rows.slice(0, 100) };
}

function readName(raw, allowZip = false) {
  const pattern = allowZip
    ? /^(.{1,220}?\.(?:pdf|hwpx?|xlsx|zip))(?=$|[\s(,·]|\d+(?:\.\d+)?\s*[KMG]?B)/i
    : /^(.{1,220}?\.(?:pdf|hwpx?|xlsx))(?=$|[\s(,·]|\d+(?:\.\d+)?\s*[KMG]?B)/i;
  const value = String(raw || '').replace(/[\u200b\u200e\u200f]/g, '').trim()
    .replace(/^(?:(?:첨부파일명|첨부파일|첨부|attachment|내려받기|다운로드|download|PC에\s*저장)\s*[:：]?\s*)+/i, '')
    .match(pattern)?.[1];
  return value ? safeName(value) : '';
}
function downloadInfo(el, allowZip = false) {
  const parts = el.getAttribute('download_url')?.match(/^[^:]*:(.*?):(https?:\/\/.*)$/);
  const raw = parts?.[2] || el.dataset.downloadUrl || el.getAttribute('href');
  const name = [el.download, parts?.[1], el.dataset.fileName, el.dataset.filename, el.title, el.ariaLabel, el.textContent].map((v) => readName(v, allowZip)).find(Boolean);
  return { name, raw };
}
export function attachments(root, formats, includeZip = false) {
  const entries = [];
  const seen = new Set();
  const candidates = new Set();
  for (const box of all(root, FILES + ', a[download], a[href*="download" i], [data-filename], .file_name, .name_file')) {
    if (box.closest(COMPOSE + ',' + LIST)) continue;
    candidates.add(box);
    for (const part of all(box, NAME)) candidates.add(part);
  }
  for (const el of candidates) {
    if (!visible(el)) continue;
    const { name } = downloadInfo(el, includeZip);
    if (!name) continue;
    const ext = extensionOf(name);
    const isZip = ext === 'zip';
    if (isZip ? !includeZip : (!isSupported(name) || !formats.includes(ext))) continue;
    if (!el.matches(NAME + ',' + ROW) && el.querySelector(NAME)) continue;
    const item = el.closest(ROW) || el.closest('a,button') || el.parentElement;
    if (!root.contains(item) || item === root) continue;
    if (seen.has(item) || entries.some(f => f.item.contains(item) || item.contains(f.item))) continue;
    const controls = [item, ...all(item, 'a,button,[role=button],[download_url],[data-download-url]')];
    const trigger = controls.find(c => c.hasAttribute('download') || c.hasAttribute('download_url') || c.dataset.downloadUrl ||
      (c.matches('a,button,[role=button]') && /download|내려받기|다운로드|PC에 저장/i.test([c.title,c.ariaLabel,c.className,c.getAttribute('href'),c.textContent.trim().slice(0,24)].join(' ')))) ||
      controls.find(c => c.matches('a,button') && downloadInfo(c, includeZip).name);
    const raw = trigger && downloadInfo(trigger, includeZip).raw;
    let url = '';
    if (raw && !/^(#|javascript:)/i.test(raw)) {
      try { url = new URL(raw,location.href).href; } catch { /* 사이트 자체 내려받기 사용 */ }
    }
    if (!trigger && !url) continue;
    const anchor = item.closest('a,button,[role="button"]') || item;
    const order = entries.filter(other=>other.name===name).length;
    entries.push({ name, item, anchor, url, trigger, isZip, part: item.dataset.attachmentId || order });
    seen.add(item);
  }
  return entries;
}
export function replyEvidence({ root, id }) {
  const notAction = el => !el.closest(COMPOSE + ', button, a, [role="button"], [role="menuitem"], .btn_reply, .toolbar, .mail_toolbar');
  const marker = [root, ...all(root,'[data-replied],[data-answered],.ico_replied,.ico_answered,.ico_reply,.ico_mail_reply,.is_replied,.is_answered,[title],[aria-label],.screen_out,.blind')]
    .find(el => {
      if (el.closest(COMPOSE)) return false;
      if (el.matches('[data-replied="true"],[data-answered="true"],.ico_replied,.ico_answered,.is_replied,.is_answered')) return true;
      if (el.matches('.ico_reply,.ico_mail_reply') && visible(el) && notAction(el)) return true;
      if (el.matches('.screen_out,.blind') && notAction(el) && sentFlag.test((el.textContent || '').trim())) return true;
      return visible(el) && sentFlag.test((el.title || el.ariaLabel || '').trim());
    });
  const outgoing = id ? all(document, '[data-in-reply-to]').find(el =>
    el.dataset.inReplyTo === id && el.matches('[data-sent="true"],[data-folder="sent"],[data-direction="outgoing"]') && !el.closest(COMPOSE)) : null;
  if (!marker && !outgoing) return null;
  const raw = marker?.dataset.repliedAt || outgoing?.dataset.sentAt || outgoing?.querySelector('time')?.dateTime;
  const at = raw ? Date.parse(raw) : 0;
  const link = outgoing?.closest('a[href]') || (outgoing || root).querySelector('a[data-reply-link], a[data-sent-link]');
  return { kind: 'native', at: at > 0 ? at : 0, link: link && trustedUI(link) && link.origin === location.origin ? link.href : '', outgoing };
}
export const composeSelector = '[data-compose],.M9,.compose,.mail_write,.write_mail,.write_area,[data-reply-to],form:has(textarea),[role="dialog"]:has([contenteditable="true"])';
export const composers = () => all(document, composeSelector).filter(el => visible(el) &&
  !el.parentElement.closest(composeSelector) && el.querySelector('textarea,[contenteditable="true"],input[type="file"],iframe'));
export const controlLabel = el => (el?.ariaLabel || el?.title || el?.textContent || '').trim().replace(/\s*\([^)]*\)$/, '');
export const replyLabel = /^(답장|전체답장|전체 답장|회신|모두 회신|reply|reply all)$/i;
export const controlSelector = 'button,[role=button],a,[role=menuitem]';
export function replyButton(root) {
  const find = box => all(box, controlSelector).find(el => visible(el) && !el.closest(COMPOSE) && /^(답장|회신|reply)$/i.test(controlLabel(el)));
  return find(root) || (mailRoots().reads.length === 1 && find(document));
}
