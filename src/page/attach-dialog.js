/** 수정한 문서를 골라 열려 있는 웹메일 탭에 바로 첨부하는 대화상자입니다. */
import { MIME, extensionOf, safeName } from './formats.js';
import { dropPending, getDoc, putPending } from './store.js';
import { settings, patternedName } from './mail-settings.js';
import { pick, resolveLang } from './i18n.js';

const QUICK_MAILS = [
  ['다음 메일', 'https://mail.daum.net/'],
  ['네이버 메일', 'https://mail.naver.com/'],
  ['Gmail', 'https://mail.google.com/'],
];

function applySuffix(name, addSuffix) {
  const ext = extensionOf(name);
  const stem = ext ? name.slice(0, -(ext.length + 1)) : name;
  const cleanStem = stem.replace(/_수정$/, '');
  const nextStem = addSuffix ? `${cleanStem}_수정` : cleanStem;
  return ext ? `${nextStem}.${ext}` : nextStem;
}

function finalizeName(raw, originalName) {
  const originalExt = extensionOf(originalName);
  const cleaned = safeName(raw || originalName);
  if (!originalExt) return cleaned;
  return extensionOf(cleaned) === originalExt ? cleaned : `${cleaned}.${originalExt}`;
}

function formatTabOption(tab, lang) {
  const badges = [];
  if (tab.isSource) badges.push(pick(lang, '원래 메일', 'Original mail'));
  if (tab.service) badges.push(tab.service);
  const prefix = badges.length ? `[${badges.join(' · ')}] ` : '';
  const title = tab.title.length > 52 ? `${tab.title.slice(0, 51)}…` : tab.title;
  return `${prefix}${title}`;
}

export async function openAttachDialog({ docs, active, preselectIds = null, replyTo = null }) {
  const options = await settings();
  const lang = resolveLang(options.language);
  const t = (ko, en) => pick(lang, ko, en);
  const list = [...docs.values()];
  if (!list.length) return;

  const dialog = document.createElement('dialog');
  dialog.className = 'attach-dialog';

  const heading = Object.assign(document.createElement('h2'), { textContent: t('메일에 첨부하기', 'Attach to Mail') });
  const lead = Object.assign(document.createElement('p'), {
    className: 'attach-lead',
    textContent: t(
      '첨부할 문서를 고르면 수정한 최신 내용을 열려 있는 메일 작성·답장 창에 바로 올립니다.',
      'Select documents to attach their latest edits directly into an open webmail compose or reply window.',
    ),
  });

  // ── 1. 파일 선택 영역 ─────────────────────────────────────
  const filesHead = document.createElement('div');
  filesHead.className = 'attach-section-head';
  filesHead.append(Object.assign(document.createElement('span'), { className: 'attach-label', textContent: t('첨부할 문서', 'Documents to attach') }));

  const quickButtons = document.createElement('div');
  quickButtons.className = 'attach-quick';
  const selectAllBtn = Object.assign(document.createElement('button'), { type: 'button', className: 'link-button', textContent: t('전체 선택', 'Select all') });
  const selectEditedBtn = Object.assign(document.createElement('button'), { type: 'button', className: 'link-button', textContent: t('수정된 문서만', 'Edited only') });
  if (list.length > 1) {
    quickButtons.append(selectAllBtn);
    if (list.some((d) => d.dirty || d.modified)) quickButtons.append(selectEditedBtn);
    filesHead.append(quickButtons);
  }

  const fileList = document.createElement('div');
  fileList.className = 'attach-files';

  const hasModified = list.some((d) => d.dirty || d.modified);
  const preselect = preselectIds ? new Set(preselectIds) : null;
  const rows = [];

  for (const doc of list) {
    const checked = preselect ? preselect.has(doc.id) : (hasModified ? Boolean(doc.dirty || doc.modified) : doc.id === active);
    const row = document.createElement('label');
    row.className = 'attach-file-row';
    row.dataset.editor = doc.editor;

    const checkbox = Object.assign(document.createElement('input'), { type: 'checkbox', checked });
    const kind = Object.assign(document.createElement('span'), { className: 'kind' });
    const nameInput = Object.assign(document.createElement('input'), {
      type: 'text',
      className: 'attach-name',
      value: patternedName(doc.name, options.attachPattern, options.organization),
      ariaLabel: `${doc.name} 첨부 파일 이름`,
    });
    nameInput.onclick = (event) => event.stopPropagation();

    const badge = document.createElement('span');
    badge.className = 'attach-badge';
    if (doc.dirty) { badge.textContent = t('수정됨', 'Edited'); badge.dataset.state = 'dirty'; }
    else if (doc.modified) { badge.textContent = t('수정·저장됨', 'Saved'); badge.dataset.state = 'modified'; }
    else { badge.textContent = t('원본', 'Original'); badge.dataset.state = 'original'; }

    row.append(checkbox, kind, nameInput, badge);
    fileList.append(row);
    rows.push({ doc, checkbox, nameInput });
  }

  const suffixWrap = document.createElement('label');
  suffixWrap.className = 'attach-option';
  const suffixCheck = Object.assign(document.createElement('input'), { type: 'checkbox', checked: options.attachPattern === 'modified' });
  suffixWrap.append(suffixCheck, Object.assign(document.createElement('span'), { textContent: t("파일 이름 뒤에 '_수정' 붙이기", "Append '_수정' suffix to filename") }));
  suffixCheck.onchange = () => {
    for (const { doc, nameInput } of rows) {
      nameInput.value = applySuffix(nameInput.value || doc.name, suffixCheck.checked);
    }
  };

  // ── 2. 대상 메일 탭 선택 영역 ─────────────────────────────
  const tabHead = document.createElement('div');
  tabHead.className = 'attach-section-head';
  tabHead.append(Object.assign(document.createElement('span'), { className: 'attach-label', textContent: t('첨부할 메일 탭', 'Target webmail tab') }));
  const refreshBtn = Object.assign(document.createElement('button'), { type: 'button', className: 'link-button', textContent: t('목록 새로고침', 'Refresh tabs') });
  tabHead.append(refreshBtn);

  const tabSelect = document.createElement('select');
  tabSelect.className = 'attach-select';
  tabSelect.ariaLabel = t('첨부할 메일 탭', 'Target webmail tab');

  const emptyBox = document.createElement('div');
  emptyBox.className = 'attach-empty';
  emptyBox.hidden = true;
  const emptyText = Object.assign(document.createElement('p'), { textContent: t('열려 있는 웹메일 탭이 없습니다. 메일을 먼저 연 뒤 목록을 새로고침해 주세요.', 'No open webmail tabs found. Open your webmail first, then refresh the list.') });
  const quickLinks = document.createElement('div');
  quickLinks.className = 'attach-quick-mails';
  for (const [label, url] of QUICK_MAILS) {
    const btn = Object.assign(document.createElement('button'), { type: 'button', className: 'button', textContent: label });
    btn.onclick = async () => {
      await chrome.tabs.create({ url, active: false });
      setTimeout(() => void loadTabs(), 600);
    };
    quickLinks.append(btn);
  }
  emptyBox.append(emptyText, quickLinks);

  const notice = Object.assign(document.createElement('p'), {
    className: 'attach-notice',
    role: 'status',
    textContent: t(
      '답장·메일 쓰기 창이 이미 열려 있으면 바로 첨부되고, 메일 읽기 화면이면 답장 창을 여는 순간 자동으로 첨부됩니다.',
      'Attaches immediately if a compose/reply window is open, or automatically as soon as you open Reply.',
    ),
  });

  // ── 3. 하단 버튼 ──────────────────────────────────────────
  const actions = document.createElement('div');
  actions.className = 'ask-buttons';
  const cancelBtn = Object.assign(document.createElement('button'), { type: 'button', className: 'button', textContent: t('취소', 'Cancel') });
  const submitBtn = Object.assign(document.createElement('button'), { type: 'button', className: 'button primary' });
  actions.append(cancelBtn, submitBtn);

  dialog.append(heading, lead, filesHead, fileList, suffixWrap, tabHead, tabSelect, emptyBox, notice, actions);
  if (replyTo) {
    heading.textContent = t('원래 메일에 답장하기', 'Reply to Original Mail');
    lead.textContent = t('같은 메일에서 연 문서만 표시합니다. 답장 내용을 확인한 뒤 직접 보내세요.', 'Shows documents opened from this email only. Review and send the reply yourself.');
    notice.textContent = t('원래 메일이 열려 있는지 확인하고 해당 답장창에 파일을 넣습니다.', 'Verifies the original email is open and attaches files to its reply window.');
    emptyText.textContent = t('원래 메일 탭을 찾지 못했습니다. 메일을 다시 열고 붙임자료 옆 열기를 누르세요.', 'Original email tab not found. Reopen the email and click Open next to the attachment.');
    quickLinks.hidden = true;
  }
  document.body.append(dialog);

  let busy = false;
  let availableTabs = [];

  function syncSubmit() {
    const count = rows.filter((r) => r.checkbox.checked).length;
    submitBtn.textContent = busy
      ? t('첨부 준비 중…', 'Preparing…')
      : (count ? t(`선택한 파일 첨부 (${count}개)`, `Attach selected (${count})`) : t('문서를 선택해 주세요', 'Select documents'));
    submitBtn.disabled = busy || count === 0 || !tabSelect.value;
  }

  async function loadTabs() {
    const selectedRows = rows.filter((r) => r.checkbox.checked);
    const base = selectedRows.length ? selectedRows : rows;
    const sourceTabIds = [...new Set(base.map((r) => r.doc.sourceTabId).filter(Boolean))];
    const sourceOrigins = [...new Set(base.map((r) => r.doc.origin).filter(Boolean))];
    const prevValue = tabSelect.value;
    const response = await chrome.runtime.sendMessage({ type: 'list-attach-tabs', sourceTabIds, sourceOrigins }).catch(() => null);
    availableTabs = response?.ok ? response.tabs : [];
    if (replyTo) availableTabs = availableTabs.filter(tab => tab.id === replyTo.sourceTabId && tab.origin === replyTo.origin);
    tabSelect.innerHTML = '';
    // 메일로 보이는 탭이 없으면 엉뚱한 사이트에 올리지 않도록 직접 고르게 합니다.
    const hasMail = availableTabs.some((tab) => tab.score > 0);
    if (availableTabs.length && !hasMail) tabSelect.append(Object.assign(document.createElement('option'), { value: '', textContent: t('첨부할 탭을 골라 주세요', 'Select a tab to attach to') }));
    for (const tab of availableTabs) {
      tabSelect.append(Object.assign(document.createElement('option'), { value: String(tab.id), textContent: formatTabOption(tab, lang) }));
    }
    if (prevValue && availableTabs.some((t) => String(t.id) === prevValue)) tabSelect.value = prevValue;
    const hasTabs = availableTabs.length > 0;
    tabSelect.hidden = !hasTabs;
    emptyBox.hidden = hasMail;
    syncSubmit();
  }

  for (const row of rows) {
    row.checkbox.onchange = () => syncSubmit();
  }
  selectAllBtn.onclick = () => {
    const allChecked = rows.every((r) => r.checkbox.checked);
    rows.forEach((r) => { r.checkbox.checked = !allChecked; });
    syncSubmit();
  };
  selectEditedBtn.onclick = () => {
    rows.forEach((r) => { r.checkbox.checked = Boolean(r.doc.dirty || r.doc.modified); });
    syncSubmit();
  };
  tabSelect.onchange = () => syncSubmit();
  refreshBtn.onclick = () => void loadTabs();

  const close = () => {
    if (busy) return;
    dialog.close();
    dialog.remove();
  };
  cancelBtn.onclick = close;
  // 닫자마자 누른 Ctrl+S가 문서로 가도록 보던 문서에 포커스를 돌려줍니다.
  dialog.onclose = () => docs.get(active)?.frame?.contentWindow?.focus();
  dialog.oncancel = (event) => {
    if (busy) { event.preventDefault(); return; }
    dialog.remove();
  };

  submitBtn.onclick = async () => {
    const picked = rows.filter((r) => r.checkbox.checked);
    const targetTabId = Number(tabSelect.value);
    if (!picked.length || !targetTabId) return;

    busy = true;
    cancelBtn.disabled = true;
    notice.dataset.error = '';
    notice.textContent = '선택한 문서의 최신 수정본을 준비하는 중입니다…';
    syncSubmit();

    let pendingId = null;
    try {
      const prepared = [];
      for (const { doc, nameInput } of picked) {
        let bytes;
        if (doc.frame?.contentWindow?.docApi) {
          bytes = await doc.frame.contentWindow.docApi.exportBytes();
        } else {
          const stored = await getDoc(doc.id);
          if (!stored?.bytes) throw new Error(`'${doc.name}' 문서를 읽지 못했습니다.`);
          bytes = stored.bytes instanceof Uint8Array ? stored.bytes : new Uint8Array(stored.bytes);
        }
        const finalName = finalizeName(nameInput.value, doc.name);
        const mime = MIME[extensionOf(finalName)] ?? 'application/octet-stream';
        prepared.push({ name: finalName, mime, bytes, fileId:doc.fileId });
      }

      notice.textContent = '메일 탭으로 파일을 보내는 중입니다…';
      pendingId = await putPending({ files: prepared, tabIds: [targetTabId], replyKey:replyTo?.mailKey });
      const result = await chrome.runtime.sendMessage({ type: 'start-mail-attach', pendingId, tabId: targetTabId });
      if (!result?.ok) throw new Error(result?.error || '메일 탭에 첨부하지 못했습니다.');

      const statusLabel = result.status === 'attached' ? t('메일에 첨부됨', 'Attached to mail') : t('답장 창 대기 중', 'Waiting for reply window');
      for (const { doc } of picked) doc.frame?.contentWindow?.docApi?.markAttached(statusLabel);

      busy = false;
      dialog.close();
      dialog.remove();
    } catch (error) {
      if (pendingId) await dropPending(pendingId).catch(() => {});
      busy = false;
      cancelBtn.disabled = false;
      notice.dataset.error = 'true';
      notice.textContent = error instanceof Error ? error.message : String(error);
      syncSubmit();
    }
  };

  dialog.showModal();
  syncSubmit();
  await loadTabs();
  submitBtn.focus();
}
