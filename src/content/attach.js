/**
 * 웹메일 탭에 주입되어 수정된 파일을 작성·답장 창의 첨부 입력칸(또는 드롭존)에 바로 올립니다.
 * 작성 창이 아직 안 열려 있으면 우상단에 대기 배너를 띄우고, 답장·메일 쓰기가 열리는 순간 자동 첨부합니다.
 */
(() => {
  if (window.__iljallabAttachInstalled) return;
  window.__iljallabAttachInstalled = true;

  const HOST_ID = 'iljallab-attach-host';
  const POLL_MS = 1000;
  const MAX_WAIT_MS = 15 * 60 * 1000;

  let activeJob = null; // { pendingId, filesMeta, cachedFiles, observer, pollTimer, debounceTimer, startedAt, attaching }
  let hostEl = null;
  let shadow = null;
  let autoHideTimer = null;
  /** 이미 첨부한 묶음입니다. 메일 화면이 바뀌며 같은 요청이 다시 와도 두 번 붙이지 않습니다. */
  const finished = new Set();

  // ── 유틸리티 ──────────────────────────────────────────────
  function base64ToBytes(base64) {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  async function loadFiles(job) {
    if (job.cachedFiles) return job.cachedFiles;
    const files = [];
    for (const meta of job.filesMeta) {
      const chunks = [];
      let offset = 0;
      let mime = meta.mime || 'application/octet-stream';
      let name = meta.name;
      while (true) {
        const res = await chrome.runtime.sendMessage({
          type: 'get-pending-file-chunk',
          pendingId: job.pendingId,
          index: meta.index,
          offset,
        });
        if (!res?.ok) throw new Error(res?.error || '첨부할 파일 데이터를 읽지 못했습니다.');
        mime = res.mime || mime;
        name = res.name || name;
        if (res.base64) chunks.push(base64ToBytes(res.base64));
        if (res.done) break;
        offset = res.nextOffset;
      }
      files.push(new File(chunks, name, { type: mime, lastModified: Date.now() }));
    }
    job.cachedFiles = files;
    return files;
  }

  function collectDocuments(doc = document, depth = 0, out = []) {
    if (!doc || depth > 3 || out.includes(doc)) return out;
    out.push(doc);
    for (const frame of doc.querySelectorAll('iframe')) {
      if (frame.id === HOST_ID) continue;
      try {
        if (frame.contentDocument) collectDocuments(frame.contentDocument, depth + 1, out);
      } catch {
        // cross-origin iframe은 백그라운드 allFrames 경로로 처리합니다.
      }
    }
    return out;
  }

  function queryAllDeep(root, selector, out = []) {
    if (!root) return out;
    if (root === hostEl) return out;
    try {
      for (const el of root.querySelectorAll(selector)) {
        if (!el.closest?.(`#${HOST_ID}`)) out.push(el);
      }
      const walker = (root.ownerDocument ?? root).createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      let node = walker.nextNode();
      while (node) {
        if (node.id !== HOST_ID && node.shadowRoot) queryAllDeep(node.shadowRoot, selector, out);
        node = walker.nextNode();
      }
    } catch {
      // ignore inaccessible nodes
    }
    return out;
  }

  function isVisible(el) {
    if (!el || el.nodeType !== 1) return false;
    const win = el.ownerDocument?.defaultView ?? window;
    const style = win.getComputedStyle(el);
    if (!style || style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function isHiddenByAncestor(el) {
    let cur = el?.parentElement;
    let depth = 0;
    while (cur && depth < 12) {
      if (cur.hidden || cur.getAttribute('aria-hidden') === 'true') return true;
      const win = cur.ownerDocument?.defaultView ?? window;
      const style = win.getComputedStyle(cur);
      if (style.display === 'none' || style.visibility === 'hidden') {
        // input 바로 위의 숨김 래퍼 1단계는 커스텀 버튼으로 감쌀 때 흔하므로 제외합니다.
        if (depth >= 1) return true;
      }
      cur = cur.parentElement;
      depth += 1;
    }
    return false;
  }

  function textHintsOf(el) {
    if (!el) return '';
    const parts = [
      el.id,
      el.name,
      typeof el.className === 'string' ? el.className : '',
      el.getAttribute?.('aria-label'),
      el.getAttribute?.('title'),
      el.getAttribute?.('placeholder'),
      el.getAttribute?.('data-testid'),
    ];
    if (el.id && el.ownerDocument) {
      try {
        const label = el.ownerDocument.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (label) parts.push(label.textContent);
      } catch { /* ignore */ }
    }
    const wrapLabel = el.closest?.('label');
    if (wrapLabel) parts.push(wrapLabel.textContent);
    if (el.parentElement) parts.push(el.parentElement.getAttribute('aria-label'), typeof el.parentElement.className === 'string' ? el.parentElement.className : '');
    return parts.filter(Boolean).join(' ').toLowerCase();
  }

  function acceptsFiles(accept, filesMeta) {
    const clean = (accept ?? '').trim().toLowerCase();
    if (!clean || clean === '*/*') return true;
    const tokens = clean.split(',').map((t) => t.trim()).filter(Boolean);
    return filesMeta.every((file) => {
      const ext = `.${file.name.split('.').pop()?.toLowerCase() ?? ''}`;
      const mime = (file.mime ?? '').toLowerCase();
      return tokens.some((token) => (
        token === '*/*'
        || token === ext
        || (mime && token === mime)
        || (mime && token.endsWith('/*') && mime.startsWith(token.slice(0, -1)))
      ));
    });
  }

  const NON_ATTACH_RE = /avatar|profile|photo|thumbnail|wallpaper|background|emoji|sticker|signature|서명|프로필|사진\s*삽입|이미지\s*삽입|동영상/;
  const ATTACH_HINT_RE = /attach|첨부|내\s*pc|filedata|upload|파일\s*첨부|파일첨부|file[-_]?input|file[-_]?upload/;
  const SEARCH_HINT_RE = /search|검색|찾기|filter|필터/;
  const SUBJECT_HINT_RE = /subject|제목|받는\s*사람|받는사람|recipient|메일\s*제목/;
  const COMPOSE_CONTAINER_SELECTOR = 'form, [role="dialog"], [class*="compose" i], [class*="write" i], [class*="reply" i], [class*="editor" i], [class*="mail_write" i], .M9';

  function hasVisibleComposeUI(docs) {
    for (const doc of docs) {
      // 1) iframe 내부의 디자인 모드 본문 에디터
      if (doc !== document && (doc.designMode === 'on' || doc.body?.isContentEditable)) {
        const frame = doc.defaultView?.frameElement;
        if (frame && isVisible(frame)) return true;
      }
      // 2) 보이는 본문 contenteditable / textbox (검색창 제외)
      for (const el of queryAllDeep(doc, '[contenteditable="true"], [role="textbox"], textarea')) {
        if (!isVisible(el)) continue;
        const hint = textHintsOf(el);
        if (SEARCH_HINT_RE.test(hint) && !/본문|내용|메시지|message|body|compose|write|reply/.test(hint)) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width >= 120 && rect.height >= 40) return true;
      }
      // 3) 보이는 제목/받는사람 입력칸
      for (const input of queryAllDeep(doc, 'input[type="text"], input:not([type])')) {
        if (!isVisible(input)) continue;
        const hint = textHintsOf(input);
        if (SUBJECT_HINT_RE.test(hint) && !SEARCH_HINT_RE.test(hint)) return true;
      }
    }
    return false;
  }

  function findBestFileInput(docs, filesMeta, composeOpen) {
    let best = null;
    for (const doc of docs) {
      for (const input of queryAllDeep(doc, 'input[type="file"]')) {
        if (input.disabled) continue;
        if (!acceptsFiles(input.accept, filesMeta)) continue;

        const hint = textHintsOf(input);
        if (NON_ATTACH_RE.test(hint) && !ATTACH_HINT_RE.test(hint)) continue;

        const label = input.id ? doc.querySelector(`label[for="${CSS.escape(input.id)}"]`) : null;
        const wrapLabel = input.closest?.('label');
        const visibleTrigger = isVisible(input) || isVisible(label) || isVisible(wrapLabel);
        const visibleParent = [input.parentElement, input.parentElement?.parentElement, input.parentElement?.parentElement?.parentElement]
          .some((el) => isVisible(el));
        if (!visibleTrigger && (!visibleParent || isHiddenByAncestor(input))) continue;

        const inCompose = Boolean(input.closest?.(COMPOSE_CONTAINER_SELECTOR));
        // 작성 화면이 보이지 않으면 직접 보이는 첨부 입력칸(또는 연결된 라벨)만 허용합니다.
        if (!composeOpen && !visibleTrigger) continue;

        let score = 0;
        if (input.name === 'Filedata') score += 70;
        if (ATTACH_HINT_RE.test(hint)) score += 45;
        if (inCompose) score += 40;
        if (input.multiple) score += 30;
        if (!input.accept || input.accept.trim() === '*/*') score += 25;
        if (visibleTrigger) score += 20;
        if (composeOpen) score += 15;

        if (!best || score > best.score) best = { input, score };
      }
    }
    return best?.input ?? null;
  }

  function findDropTargets(docs) {
    const targets = [];
    const seen = new Set();
    const push = (el, priority) => {
      if (!el || seen.has(el) || !isVisible(el)) return;
      const rect = el.getBoundingClientRect();
      if (rect.width < 80 || rect.height < 24) return;
      seen.add(el);
      targets.push({ el, priority });
    };

    for (const doc of docs) {
      // 1) 명시적 첨부/드롭 영역
      for (const el of queryAllDeep(doc, '[class*="drop" i], [class*="attach" i], [class*="upload" i], [data-testid*="drop" i], [aria-label*="첨부"], [aria-label*="드래그"], [aria-label*="Attach" i]')) {
        const hint = textHintsOf(el);
        if (NON_ATTACH_RE.test(hint) && !ATTACH_HINT_RE.test(hint)) continue;
        push(el, 90);
      }
      // 2) Gmail / 웹메일 작성 다이얼로그 및 본문 영역
      for (const el of queryAllDeep(doc, '.M9, [role="dialog"] [role="textbox"][contenteditable="true"], [role="textbox"][contenteditable="true"], [contenteditable="true"], textarea')) {
        const hint = textHintsOf(el);
        if (SEARCH_HINT_RE.test(hint) && !/본문|내용|메시지|message|body/.test(hint)) continue;
        push(el, 60);
        const dialog = el.closest?.('[role="dialog"], .M9, form');
        if (dialog) push(dialog, 55);
      }
    }
    targets.sort((a, b) => b.priority - a.priority);
    return targets.map((t) => t.el);
  }

  async function injectIntoInput(input, files) {
    const win = input.ownerDocument?.defaultView ?? window;
    const setter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'files')?.set;
    const fire = (batch) => {
      const dt = new win.DataTransfer();
      for (const file of batch) dt.items.add(file);
      if (setter) setter.call(input, dt.files);
      else input.files = dt.files;
      input.dispatchEvent(new win.Event('input', { bubbles: true, composed: true }));
      input.dispatchEvent(new win.Event('change', { bubbles: true, composed: true }));
    };

    if (input.multiple || files.length === 1) {
      fire(files);
    } else {
      for (const file of files) {
        fire([file]);
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
    }
  }

  function tryDropOnTarget(el, files) {
    const win = el.ownerDocument?.defaultView ?? window;
    const dt = new win.DataTransfer();
    for (const file of files) dt.items.add(file);
    const init = { bubbles: true, cancelable: true, dataTransfer: dt };

    const enter = new win.DragEvent('dragenter', init);
    const over = new win.DragEvent('dragover', init);
    el.dispatchEvent(enter);
    el.dispatchEvent(over);
    if (!enter.defaultPrevented && !over.defaultPrevented) {
      el.dispatchEvent(new win.DragEvent('dragleave', init));
      return false;
    }
    const drop = new win.DragEvent('drop', init);
    el.dispatchEvent(drop);
    return drop.defaultPrevented || over.defaultPrevented;
  }

  async function tryAttachNow(job) {
    if (!job || job.attaching) return { attached: false };
    job.attaching = true;
    try {
      const scope = job.replyKey ? window.__iljallabReplyTarget?.(job.replyKey) : null;
      if (job.replyKey && !scope) return { attached:false };
      const docs = scope ? [scope] : collectDocuments();
      const composeOpen = Boolean(scope) || hasVisibleComposeUI(docs);
      const changed = () => activeJob !== job || (scope && window.__iljallabReplyTarget?.(job.replyKey) !== scope);

      const input = findBestFileInput(docs, job.filesMeta, composeOpen);
      if (input) {
        const files = await loadFiles(job);
        if (changed() || !input.isConnected) return { attached: false };
        if (scope) window.__iljallabReplyFiles?.(job.replyKey, input, files, job.filesMeta);
        finished.add(job.pendingId);
        await injectIntoInput(input, files);
        return { attached: true, via: 'file-input' };
      }

      if (composeOpen) {
        const dropTargets = findDropTargets(docs);
        if (dropTargets.length) {
          const files = await loadFiles(job);
          if (changed()) return { attached: false };
          for (const target of dropTargets) {
            if (tryDropOnTarget(target, files)) { finished.add(job.pendingId); return { attached: true, via: 'drop' }; }
          }
        }
      }

      // cross-origin iframe 내부도 확인합니다.
      if (!job.replyKey && document.querySelector('iframe')) {
        const sub = await chrome.runtime.sendMessage({ type: 'attach-in-subframes', pendingId: job.pendingId }).catch(() => null);
        if (sub?.attached) finished.add(job.pendingId);
        if (sub?.attached) return { attached: true, via: sub.via || 'subframe' };
      }
      return { attached: false };
    } finally {
      job.attaching = false;
    }
  }

  // ── 우상단 안내 배너 (Shadow DOM으로 사이트 CSS와 격리) ──────
  function ensureBannerHost() {
    if (hostEl && document.documentElement.contains(hostEl)) return shadow;
    hostEl = document.createElement('div');
    hostEl.id = HOST_ID;
    hostEl.style.cssText = 'position:fixed;top:16px;right:16px;z-index:2147483647;font-family:"Pretendard","Malgun Gothic",system-ui,sans-serif;';
    shadow = hostEl.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<style>
      :host { all: initial; }
      .card {
        width: min(360px, calc(100vw - 32px));
        padding: 14px 16px;
        border-radius: 16px;
        background: #f8f9fb;
        color: #191f28;
        font: 13.5px/1.48 "Pretendard", "Malgun Gothic", system-ui, sans-serif;
        box-shadow: 0 10px 30px rgba(25, 35, 52, .22), inset 1px 1px 2px rgba(255, 255, 255, .85), inset -1px -2px 3px rgba(140, 152, 172, .22);
        border: 1px solid #dde1e8;
      }
      .card[data-done="true"] { border-color: #13865a; }
      .head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px; }
      .title { font-size: 14px; font-weight: 700; display: flex; align-items: center; gap: 7px; }
      .dot { width: 9px; height: 9px; border-radius: 999px; background: #2568cf; flex: none; }
      .card[data-done="true"] .dot { background: #13865a; }
      .close { border: 0; background: none; color: #4e5968; font-size: 18px; line-height: 1; padding: 2px 6px; border-radius: 6px; cursor: pointer; }
      .close:hover { background: #e5e8ee; color: #191f28; }
      .files { display: flex; flex-wrap: wrap; gap: 5px; margin: 6px 0 8px; }
      .chip { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 2px 8px; border-radius: 999px; background: #e5e8ee; color: #191f28; font-size: 12px; font-weight: 600; }
      .msg { margin: 0; color: #4e5968; font-size: 12.5px; }
      .msg.warn { color: #c63b47; font-weight: 600; }
      .actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 11px; }
      .btn {
        min-height: 30px; padding: 4px 11px; border: 0; border-radius: 9px;
        background: #eceef2; color: #191f28; font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer;
        box-shadow: 0 1px 3px rgba(25, 35, 52, .12), inset 1px 1px 1px rgba(255, 255, 255, .8);
      }
      .btn:hover { filter: brightness(.96); }
      .btn.primary { background: #2568cf; color: #fff; box-shadow: 0 2px 6px rgba(37, 104, 207, .32); }
      @media (prefers-color-scheme: dark) {
        .card { background: #262b36; color: #f2f4f8; border-color: #323846; box-shadow: 0 12px 32px rgba(0, 0, 0, .5); }
        .close { color: #b4bdcb; } .close:hover { background: #323846; color: #fff; }
        .chip { background: #1f242e; color: #f2f4f8; }
        .msg { color: #b4bdcb; }
        .btn { background: #1f242e; color: #f2f4f8; box-shadow: none; }
        .btn.primary { background: #2862ba; color: #fff; }
      }
    </style><div class="slot"></div>`;
    document.documentElement.append(hostEl);
    return shadow;
  }

  function removeBanner() {
    clearTimeout(autoHideTimer);
    autoHideTimer = null;
    hostEl?.remove();
    hostEl = null;
    shadow = null;
  }

  function renderFileChips(filesMeta) {
    const shown = filesMeta.slice(0, 3);
    const chips = shown.map((file) => `<span class="chip"></span>`).join('');
    const extra = filesMeta.length > 3 ? `<span class="chip">외 ${filesMeta.length - 3}건</span>` : '';
    return { html: chips + extra, names: shown.map((f) => f.name) };
  }

  function showWaitingBanner(job, note = '', warn = false) {
    clearTimeout(autoHideTimer);
    const root = ensureBannerHost();
    const { html, names } = renderFileChips(job.filesMeta);
    const count = job.filesMeta.length;
    root.querySelector('.slot').innerHTML = `
      <div class="card" role="status" data-state="waiting">
        <div class="head">
          <span class="title"><span class="dot"></span>일잘랩오피스 · 파일 ${count}개 첨부 대기</span>
          <button class="close" type="button" aria-label="취소">×</button>
        </div>
        <div class="files">${html}</div>
        <p class="msg${warn ? ' warn' : ''}"></p>
        <div class="actions">
          <button class="btn primary" type="button" data-act="retry">지금 첨부</button>
          <button class="btn" type="button" data-act="download">PC에 저장</button>
          <button class="btn" type="button" data-act="cancel">취소</button>
        </div>
      </div>`;
    const chipEls = root.querySelectorAll('.chip');
    names.forEach((name, i) => { if (chipEls[i]) chipEls[i].textContent = name; });
    root.querySelector('.msg').textContent = note || (job.replyKey ? '원래 메일의 답장창을 확인하고 있습니다. 확인할 수 없으면 취소하고 직접 첨부하세요.' : '답장이나 메일 쓰기 창을 열면 수정한 파일을 바로 첨부합니다.');
    root.querySelector('.close').onclick = () => void cancelActiveJob();
    root.querySelector('[data-act="cancel"]').onclick = () => void cancelActiveJob();
    root.querySelector('[data-act="retry"]').onclick = async () => {
      if (!activeJob) return;
      const res = await tryAttachNow(activeJob).catch((error) => ({ attached: false, error: error.message }));
      if (res.attached) {
        await completeActiveJob();
      } else {
        showWaitingBanner(
          activeJob,
          res.error || '아직 첨부 입력칸을 찾지 못했습니다. 답장·메일 쓰기를 연 뒤 다시 눌러 보거나 PC에 저장을 이용해 주세요.',
          true,
        );
      }
    };
    root.querySelector('[data-act="download"]').onclick = async () => {
      if (!activeJob) return;
      const res = await chrome.runtime.sendMessage({ type: 'download-pending-files', pendingId: activeJob.pendingId }).catch(() => null);
      if (res?.ok) {
        const countNow = activeJob.filesMeta.length;
        const metaCopy = activeJob.filesMeta;
        await stopWatcherAndFinish(activeJob.pendingId);
        showDoneBanner(metaCopy, `파일 ${countNow}개를 내려받기 폴더에 저장했습니다. 메일에 직접 첨부해 주세요.`);
      } else {
        showWaitingBanner(activeJob, res?.error || '파일을 저장하지 못했습니다.', true);
      }
    };
  }

  function showDoneBanner(filesMeta, customMsg = '') {
    clearTimeout(autoHideTimer);
    const root = ensureBannerHost();
    const { html, names } = renderFileChips(filesMeta);
    const count = filesMeta.length;
    root.querySelector('.slot').innerHTML = `
      <div class="card" role="status" data-state="done" data-done="true">
        <div class="head">
          <span class="title"><span class="dot"></span>일잘랩오피스 · ${count}개 파일 첨부 완료</span>
          <button class="close" type="button" aria-label="닫기">×</button>
        </div>
        <div class="files">${html}</div>
        <p class="msg"></p>
      </div>`;
    const chipEls = root.querySelectorAll('.chip');
    names.forEach((name, i) => { if (chipEls[i]) chipEls[i].textContent = name; });
    root.querySelector('.msg').textContent = customMsg || '첨부 목록과 내용을 확인한 뒤 보내기를 눌러 주세요.';
    root.querySelector('.close').onclick = removeBanner;
    autoHideTimer = setTimeout(removeBanner, 6500);
  }

  // ── 대기 감시 생명주기 ────────────────────────────────────
  function stopWatchers() {
    if (!activeJob) return;
    activeJob.observer?.disconnect();
    clearInterval(activeJob.pollTimer);
    clearTimeout(activeJob.debounceTimer);
    activeJob.cachedFiles = null;
    activeJob = null;
  }

  async function stopWatcherAndFinish(pendingId, attached = false) {
    stopWatchers();
    await chrome.runtime.sendMessage({ type: 'finish-pending-attach', pendingId, attached }).catch(() => {});
  }

  async function completeActiveJob() {
    if (!activeJob) return;
    const { pendingId, filesMeta } = activeJob;
    await stopWatcherAndFinish(pendingId,true);
    showDoneBanner(filesMeta);
  }

  async function cancelActiveJob() {
    if (!activeJob) { removeBanner(); return; }
    const { pendingId } = activeJob;
    await stopWatcherAndFinish(pendingId);
    removeBanner();
  }

  function scheduleCheck() {
    if (!activeJob || activeJob.attaching) return;
    clearTimeout(activeJob.debounceTimer);
    activeJob.debounceTimer = setTimeout(async () => {
      const job = activeJob;
      if (!job) return;
      if (Date.now() - job.startedAt > MAX_WAIT_MS) {
        await cancelActiveJob();
        return;
      }
      const res = await tryAttachNow(job).catch(() => ({ attached: false }));
      if (res.attached && activeJob === job) await completeActiveJob();
    }, 250);
  }

  function startWatching(job) {
    job.observer = new MutationObserver(() => scheduleCheck());
    job.observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'class', 'hidden', 'aria-hidden'],
    });
    job.pollTimer = setInterval(() => scheduleCheck(), POLL_MS);
  }

  window.addEventListener('hashchange', () => scheduleCheck());
  window.addEventListener('popstate', () => scheduleCheck());

  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    if (message.type === 'iljallab-attach-clear') {
      if (!message.pendingId || activeJob?.pendingId === message.pendingId) {
        stopWatchers();
        removeBanner();
      }
      reply({ ok: true });
      return undefined;
    }
    if (message.type !== 'iljallab-attach-start') return undefined;

    if (finished.has(message.pendingId)) { reply({ status: 'attached' }); return undefined; }
    if (activeJob?.pendingId === message.pendingId) { scheduleCheck(); reply({ status: 'waiting' }); return undefined; }

    (async () => {
      stopWatchers();
      const job = {
        pendingId: message.pendingId,
        replyKey: message.replyKey,
        filesMeta: message.files ?? [],
        cachedFiles: null,
        observer: null,
        pollTimer: null,
        debounceTimer: null,
        startedAt: Date.now(),
        attaching: false,
      };
      activeJob = job;

      const res = await tryAttachNow(job);
      if (res.attached) {
        const filesMeta = job.filesMeta;
        stopWatchers();
        showDoneBanner(filesMeta);
        return { status: 'attached', via: res.via };
      }

      if (activeJob !== job) return { status: 'waiting' };
      showWaitingBanner(job);
      startWatching(job);
      return { status: 'waiting' };
    })().then(reply, (error) => {
      stopWatchers();
      reply({ status: 'error', error: error instanceof Error ? error.message : String(error) });
    });
    return true;
  });
})();
