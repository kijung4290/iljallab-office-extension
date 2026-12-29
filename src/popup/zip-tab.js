import { ZIP_DEFAULTS, formatSize, parseSites } from '../zip/settings.js';
import { formatRemainingText, pick, resolveLang } from '../page/i18n.js';

const $ = (id) => document.getElementById(id);

function el(tag, text = '', className = '') {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function actionBtn(text, onClick, className = '') {
  const btn = el('button', text, 'button zip-btn ' + className);
  btn.type = 'button';
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      const reply = typeof onClick === 'function' ? await onClick() : await chrome.runtime.sendMessage(onClick);
      if (reply && !reply.ok && reply.message) {
        btn.closest('li')?.querySelector('.zip-error')?.remove();
        btn.closest('li')?.append(el('p', reply.message, 'zip-error'));
      }
    } finally {
      btn.disabled = false;
    }
  });
  return btn;
}

function badges(...items) {
  const box = el('div', '', 'zip-badges');
  for (const item of items) {
    if (!item) continue;
    box.append(el('span', item[0], 'zip-badge ' + item[1]));
  }
  return box;
}

function isRiskyPath(entry, path) {
  if (Array.isArray(entry.riskyPaths) && entry.riskyPaths.length) return entry.riskyPaths.includes(path);
  const base = path.split(/[\\/]/).pop();
  return Array.isArray(entry.risky) && entry.risky.includes(base);
}

function statusText(prefs, waiting, lang) {
  const t = (ko, en) => pick(lang, ko, en);
  if (!prefs.zipEnabled) return t('자동 압축 풀기가 꺼져 있습니다', 'Auto-extract is turned off');
  if ((prefs.zipPausedUntil || 0) > Date.now()) {
    return t(
      `${formatRemainingText(prefs.zipPausedUntil, lang)} 동안 잠시 멈춰 있습니다`,
      `Paused for ${formatRemainingText(prefs.zipPausedUntil, lang)}`,
    );
  }
  if (waiting) return t(`확인할 ZIP 파일이 ${waiting}개 있습니다`, `${waiting} ZIP archive(s) waiting for confirmation`);
  if (prefs.zipMode === 'ask') return t('ZIP을 받으면 확인 목록에 올립니다', 'Downloaded ZIPs wait for your confirmation');
  if (prefs.zipSiteRule === 'include') return t('믿는 사이트만 바로 풉니다', 'Auto-extracting from trusted sites only');
  return t('ZIP을 받으면 바로 풉니다', 'Downloaded ZIPs are extracted automatically');
}

function renderWaitingItem(entry, lang) {
  const t = (ko, en) => pick(lang, ko, en);
  const item = el('li', '', 'zip-card');
  item.append(el('strong', entry.name, 'zip-file-name'));
  const extra = [
    entry.inspected && [t(`파일 ${entry.files}개 · ${formatSize(entry.bytes)}`, `${entry.files} files · ${formatSize(entry.bytes)}`), 'blue'],
    entry.docCount > 0 && [t(`문서 ${entry.docCount}개`, `${entry.docCount} docs`), 'green'],
    entry.locked && [t('암호 걸림', 'Password'), 'yellow'],
  ];
  item.append(badges(...extra));

  const riskyCount = entry.riskyCount || (entry.risky || []).length;
  const hasRisky = riskyCount > 0;
  const safeCount = Math.max(0, (entry.files || 0) - riskyCount);
  const hasSafe = hasRisky && safeCount > 0;

  if (hasRisky) {
    const danger = el('div', '', 'zip-danger');
    danger.append(
      el('strong', t(`실행될 수 있는 파일: ${(entry.risky || []).join(', ')}`, `Executable files: ${(entry.risky || []).join(', ')}`)),
      el('span', t('보낸 사람을 확인할 수 없으면 풀지 말고 지우세요.', 'Do not extract if you cannot verify the sender.')),
    );
    item.append(danger);
  }

  const names = Array.isArray(entry.names) ? entry.names : [];
  const selectable = entry.inspected && names.length > 0 && entry.files <= names.length;
  const checkboxes = [];
  let countLabel = null;

  if (entry.inspected && names.length) {
    if (selectable) {
      const pickBar = el('div', '', 'zip-pick-bar');
      countLabel = el('span', t(`선택 ${names.length} / ${names.length}개`, `Selected ${names.length} / ${names.length}`));
      const links = el('div', '', 'zip-pick-links');
      const allBtn = el('button', t('모두 선택', 'Select all'), 'link-button');
      allBtn.type = 'button';
      allBtn.onclick = () => {
        const allChecked = checkboxes.every((cb) => cb.checked);
        checkboxes.forEach((cb) => { cb.checked = !allChecked; });
        syncSelection();
      };
      links.append(allBtn);
      if (hasSafe) {
        const safeBtn = el('button', t('안전한 것만', 'Safe only'), 'link-button');
        safeBtn.type = 'button';
        safeBtn.onclick = () => {
          checkboxes.forEach((cb) => { cb.checked = cb.dataset.risky !== '1'; });
          syncSelection();
        };
        links.append(safeBtn);
      }
      pickBar.append(countLabel, links);
      item.append(pickBar);
    }

    const list = el('ul', '', 'zip-names');
    list.tabIndex = 0;
    for (const name of names) {
      const li = document.createElement('li');
      const risky = isRiskyPath(entry, name);
      if (selectable) {
        const row = el('label', '', risky ? 'zip-pick-row is-risky' : 'zip-pick-row');
        const cb = Object.assign(document.createElement('input'), { type: 'checkbox', checked: true, value: name });
        cb.dataset.risky = risky ? '1' : '0';
        cb.onchange = syncSelection;
        checkboxes.push(cb);
        const span = el('span', name);
        if (risky) span.append(el('em', t('실행', 'EXEC'), 'zip-risk-tag'));
        row.append(cb, span);
        li.append(row);
      } else {
        li.textContent = name;
      }
      list.append(li);
    }
    if (entry.files > names.length) list.append(el('li', t(`… 외 ${entry.files - names.length}개`, `… and ${entry.files - names.length} more`)));
    item.append(list);
  }

  const actions = el('div', '', 'zip-actions');
  const extractType = entry.locked ? 'zip-ask-password' : 'zip-extract';
  const getSelection = () => {
    if (!selectable) return { partial: false, only: null, selected: entry.files };
    const picked = checkboxes.filter((cb) => cb.checked);
    return {
      partial: picked.length > 0 && picked.length < checkboxes.length,
      only: picked.length < checkboxes.length ? picked.map((cb) => cb.value) : null,
      selected: picked.length,
    };
  };

  const runExtract = () => {
    const sel = getSelection();
    if (selectable && sel.selected === 0) return { ok: true };
    return chrome.runtime.sendMessage({ type: extractType, id: entry.id, only: sel.only });
  };

  if (entry.docCount > 0) {
    actions.append(actionBtn(
      t(`문서 바로 열기 (${entry.docCount}개)`, `Open docs (${entry.docCount})`),
      () => chrome.runtime.sendMessage({ type: 'zip-open-docs', id: entry.id, only: getSelection().only }),
      'primary',
    ));
  }

  let mainBtn;
  const dismiss = actionBtn(t('풀지 않기', 'Skip'), { type: 'zip-dismiss', id: entry.id });
  if (hasSafe) {
    actions.append(actionBtn(
      entry.locked
        ? t(`안전한 파일만 암호 (${safeCount}개)`, `Unlock safe only (${safeCount})`)
        : t(`안전한 파일만 풀기 (${safeCount}개)`, `Extract safe only (${safeCount})`),
      { type: extractType, id: entry.id, skipRisky: true },
      entry.docCount > 0 ? '' : 'primary',
    ));
    mainBtn = actionBtn(
      entry.locked ? t('모두 풀기(암호)', 'Extract all (Password)') : t('모두 풀기', 'Extract all'),
      runExtract,
    );
    actions.append(mainBtn, dismiss);
  } else if (hasRisky) {
    mainBtn = actionBtn(entry.locked ? t('믿고 암호 입력', 'Trust & enter password') : t('믿고 풀기', 'Trust & extract'), runExtract);
    actions.append(dismiss, mainBtn);
  } else {
    mainBtn = actionBtn(entry.locked ? t('암호 입력', 'Enter password') : t('압축 풀기', 'Extract'), runExtract, entry.docCount > 0 ? '' : 'primary');
    actions.append(mainBtn, dismiss);
  }

  function syncSelection() {
    if (!selectable) return;
    const sel = getSelection();
    countLabel.textContent = t(`선택 ${sel.selected} / ${checkboxes.length}개`, `Selected ${sel.selected} / ${checkboxes.length}`);
    mainBtn.disabled = sel.selected === 0;
    if (sel.selected === 0) mainBtn.textContent = t('파일을 선택해 주세요', 'Select files');
    else if (sel.partial) mainBtn.textContent = entry.locked
      ? t(`선택 ${sel.selected}개 암호`, `Unlock ${sel.selected} selected`)
      : t(`선택 ${sel.selected}개 풀기`, `Extract ${sel.selected} selected`);
    else mainBtn.textContent = entry.locked
      ? t('암호 입력', 'Enter password')
      : (hasRisky ? t('모두 풀기', 'Extract all') : t('압축 풀기', 'Extract'));
  }

  item.append(actions);
  return item;
}

function renderDoneItem(entry, lang) {
  const t = (ko, en) => pick(lang, ko, en);
  const item = el('li', '', 'zip-done-row');
  const info = el('div', '', 'zip-done-info');
  info.append(el('span', entry.name, 'zip-file-name'));
  if (entry.ok) {
    info.append(badges(
      [t(`파일 ${entry.files}개`, `${entry.files} files`), 'blue'],
      [t('풀기 완료', 'Extracted'), 'green'],
      entry.partial && [t('일부 풀기', 'Partial'), 'yellow'],
      entry.blocked && [t(`차단 ${entry.blocked}개`, `${entry.blocked} blocked`), 'red'],
      entry.kept && [t('원본 유지', 'ZIP kept'), 'yellow'],
    ));
  } else {
    info.append(badges([t('풀지 못함', 'Failed'), 'red']));
    if (entry.message) info.append(el('small', entry.message, 'zip-error'));
  }
  item.append(info);
  if (entry.ok && entry.showId !== undefined) {
    item.append(actionBtn(t('폴더 열기', 'Open folder'), { type: 'zip-open', showId: entry.showId }));
  }
  return item;
}

export function initZipTab() {
  let currentHost = '';
  const switches = ['zipEnabled', 'zipSmartFolder', 'zipOpenDocs', 'zipAskRisky', 'zipRemove', 'zipAutoOpen', 'zipNotify'];

  async function render() {
    const prefs = await chrome.storage.local.get({ ...ZIP_DEFAULTS, zipHistory: [], language: 'auto' });
    const lang = resolveLang(prefs.language);
    const t = (ko, en) => pick(lang, ko, en);
    for (const key of switches) {
      const box = $(key);
      if (box) box.checked = Boolean(prefs[key]);
    }
    for (const radio of document.getElementsByName('zipMode')) radio.checked = radio.value === prefs.zipMode;
    for (const radio of document.getElementsByName('zipSiteRule')) radio.checked = radio.value === (prefs.zipSiteRule === 'include' ? 'include' : 'exclude');

    const asking = prefs.zipMode === 'ask';
    $('zipAskRisky').disabled = asking;
    $('zipAskRiskyRow').classList.toggle('is-disabled', asking);

    const trustMode = prefs.zipSiteRule === 'include';
    $('zip-excluded-wrap').hidden = trustMode;
    $('zip-trusted-wrap').hidden = !trustMode;
    if (document.activeElement !== $('zipExcluded')) $('zipExcluded').value = (prefs.zipExcluded || []).join('\n');
    if (document.activeElement !== $('zipTrusted')) $('zipTrusted').value = (prefs.zipTrusted || []).join('\n');

    const pauseBar = $('zip-pause-bar');
    pauseBar.hidden = !prefs.zipEnabled;
    pauseBar.replaceChildren();
    if (prefs.zipEnabled) {
      const paused = (prefs.zipPausedUntil || 0) > Date.now();
      pauseBar.classList.toggle('paused', paused);
      if (paused) {
        pauseBar.append(el('span', t(`${formatRemainingText(prefs.zipPausedUntil, lang)} 뒤 다시 켜짐`, `Resumes in ${formatRemainingText(prefs.zipPausedUntil, lang)}`), 'zip-bar-label'));
        pauseBar.append(actionBtn(t('지금 켜기', 'Resume now'), { type: 'zip-resume' }, 'primary'));
      } else {
        pauseBar.append(el('span', t('잠시 멈추기', 'Pause auto-extract'), 'zip-bar-label'));
        const group = el('div', '', 'zip-bar-btns');
        group.append(
          actionBtn(t('10분', '10 min'), { type: 'zip-pause', minutes: 10 }),
          actionBtn(t('1시간', '1 hr'), { type: 'zip-pause', minutes: 60 }),
        );
        pauseBar.append(group);
      }
    }

    const siteBar = $('zip-site-bar');
    siteBar.hidden = !currentHost;
    siteBar.replaceChildren();
    if (currentHost) {
      const key = trustMode ? 'zipTrusted' : 'zipExcluded';
      const list = Array.isArray(prefs[key]) ? prefs[key] : [];
      const listed = list.some((site) => currentHost === site || currentHost.endsWith('.' + site));
      const label = el('span', currentHost, 'zip-bar-label');
      label.title = currentHost;
      const btnText = trustMode
        ? (listed ? t('믿는 사이트 해제', 'Remove trusted') : t('믿는 사이트 추가', 'Trust this site'))
        : (listed ? t('제외 해제', 'Unexclude') : t('이 사이트 제외', 'Exclude site'));
      siteBar.append(label, actionBtn(btnText, async () => {
        const next = listed
          ? list.filter((site) => !(currentHost === site || currentHost.endsWith('.' + site)))
          : [...new Set([...list, currentHost])];
        await chrome.storage.local.set({ [key]: next });
      }, (!listed && trustMode) ? 'primary' : ''));
    }

    const history = Array.isArray(prefs.zipHistory) ? prefs.zipHistory : [];
    const waiting = history.filter((item) => item.path);
    const done = history.filter((item) => !item.path);
    $('zip-waiting-wrap').hidden = !waiting.length;
    $('zip-history-wrap').hidden = !done.length;
    $('zip-empty').hidden = history.length > 0;
    $('zip-waiting').replaceChildren(...waiting.map((entry) => renderWaitingItem(entry, lang)));
    $('zip-history').replaceChildren(...done.map((entry) => renderDoneItem(entry, lang)));
    $('zip-status').textContent = statusText(prefs, waiting.length, lang);

    const badge = $('zip-badge');
    badge.hidden = !waiting.length;
    badge.textContent = String(waiting.length);
  }

  for (const key of switches) {
    $(key)?.addEventListener('change', () => {
      void chrome.storage.local.set({ [key]: $(key).checked });
      if (key === 'zipEnabled' && $(key).checked) void chrome.runtime.sendMessage({ type: 'zip-resume' });
    });
  }
  for (const radio of document.getElementsByName('zipMode')) {
    radio.addEventListener('change', () => void chrome.storage.local.set({ zipMode: radio.value }));
  }
  for (const radio of document.getElementsByName('zipSiteRule')) {
    radio.addEventListener('change', () => void chrome.storage.local.set({ zipSiteRule: radio.value }));
  }
  $('zipExcluded').addEventListener('input', () => void chrome.storage.local.set({ zipExcluded: parseSites($('zipExcluded').value) }));
  $('zipTrusted').addEventListener('input', () => void chrome.storage.local.set({ zipTrusted: parseSites($('zipTrusted').value) }));
  $('zip-open-settings').onclick = () => void chrome.runtime.sendMessage({ type: 'zip-open-settings' });
  $('zip-clear').onclick = () => void chrome.runtime.sendMessage({ type: 'zip-clear-history' });

  chrome.storage.onChanged.addListener(() => void render());
  chrome.extension.isAllowedFileSchemeAccess().then((allowed) => { $('zip-setup').hidden = allowed; }).catch(() => {});
  chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
    try {
      const u = new URL(tab?.url || '');
      if (u.protocol === 'http:' || u.protocol === 'https:') currentHost = u.hostname.toLowerCase();
    } catch { /* 무시 */ }
    void render();
  }).catch(() => void render());
}
