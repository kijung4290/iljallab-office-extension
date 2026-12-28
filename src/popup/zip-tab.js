import { ZIP_DEFAULTS, formatRemaining, formatSize, parseSites } from '../zip/settings.js';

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

function statusText(prefs, waiting) {
  if (!prefs.zipEnabled) return '자동 압축 풀기가 꺼져 있습니다';
  if ((prefs.zipPausedUntil || 0) > Date.now()) return `${formatRemaining(prefs.zipPausedUntil)} 동안 잠시 멈춰 있습니다`;
  if (waiting) return `확인할 ZIP 파일이 ${waiting}개 있습니다`;
  if (prefs.zipMode === 'ask') return 'ZIP을 받으면 확인 목록에 올립니다';
  if (prefs.zipSiteRule === 'include') return '믿는 사이트만 바로 풉니다';
  return 'ZIP을 받으면 바로 풉니다';
}

function renderWaitingItem(entry) {
  const item = el('li', '', 'zip-card');
  item.append(el('strong', entry.name, 'zip-file-name'));
  const extra = [
    entry.inspected && [`파일 ${entry.files}개 · ${formatSize(entry.bytes)}`, 'blue'],
    entry.docCount > 0 && [`문서 ${entry.docCount}개`, 'green'],
    entry.locked && ['암호 걸림', 'yellow'],
  ];
  item.append(badges(...extra));

  const riskyCount = entry.riskyCount || (entry.risky || []).length;
  const hasRisky = riskyCount > 0;
  const safeCount = Math.max(0, (entry.files || 0) - riskyCount);
  const hasSafe = hasRisky && safeCount > 0;

  if (hasRisky) {
    const danger = el('div', '', 'zip-danger');
    danger.append(el('strong', `실행될 수 있는 파일: ${(entry.risky || []).join(', ')}`), el('span', '보낸 사람을 확인할 수 없으면 풀지 말고 지우세요.'));
    item.append(danger);
  }

  const names = Array.isArray(entry.names) ? entry.names : [];
  const selectable = entry.inspected && names.length > 0 && entry.files <= names.length;
  const checkboxes = [];
  let countLabel = null;

  if (entry.inspected && names.length) {
    if (selectable) {
      const pickBar = el('div', '', 'zip-pick-bar');
      countLabel = el('span', `선택 ${names.length} / ${names.length}개`);
      const links = el('div', '', 'zip-pick-links');
      const allBtn = el('button', '모두 선택', 'link-button');
      allBtn.type = 'button';
      allBtn.onclick = () => {
        const allChecked = checkboxes.every((cb) => cb.checked);
        checkboxes.forEach((cb) => { cb.checked = !allChecked; });
        syncSelection();
      };
      links.append(allBtn);
      if (hasSafe) {
        const safeBtn = el('button', '안전한 것만', 'link-button');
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
        if (risky) span.append(el('em', '실행', 'zip-risk-tag'));
        row.append(cb, span);
        li.append(row);
      } else {
        li.textContent = name;
      }
      list.append(li);
    }
    if (entry.files > names.length) list.append(el('li', `… 외 ${entry.files - names.length}개`));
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
      `문서 바로 열기 (${entry.docCount}개)`,
      () => chrome.runtime.sendMessage({ type: 'zip-open-docs', id: entry.id, only: getSelection().only }),
      'primary',
    ));
  }

  let mainBtn;
  const dismiss = actionBtn('풀지 않기', { type: 'zip-dismiss', id: entry.id });
  if (hasSafe) {
    actions.append(actionBtn(
      entry.locked ? `안전한 파일만 암호 (${safeCount}개)` : `안전한 파일만 풀기 (${safeCount}개)`,
      { type: extractType, id: entry.id, skipRisky: true },
      entry.docCount > 0 ? '' : 'primary',
    ));
    mainBtn = actionBtn(entry.locked ? '모두 풀기(암호)' : '모두 풀기', runExtract);
    actions.append(mainBtn, dismiss);
  } else if (hasRisky) {
    mainBtn = actionBtn(entry.locked ? '믿고 암호 입력' : '믿고 풀기', runExtract);
    actions.append(dismiss, mainBtn);
  } else {
    mainBtn = actionBtn(entry.locked ? '암호 입력' : '압축 풀기', runExtract, entry.docCount > 0 ? '' : 'primary');
    actions.append(mainBtn, dismiss);
  }

  function syncSelection() {
    if (!selectable) return;
    const sel = getSelection();
    countLabel.textContent = `선택 ${sel.selected} / ${checkboxes.length}개`;
    mainBtn.disabled = sel.selected === 0;
    if (sel.selected === 0) mainBtn.textContent = '파일을 선택해 주세요';
    else if (sel.partial) mainBtn.textContent = entry.locked ? `선택 ${sel.selected}개 암호` : `선택 ${sel.selected}개 풀기`;
    else mainBtn.textContent = entry.locked ? '암호 입력' : (hasRisky ? '모두 풀기' : '압축 풀기');
  }

  item.append(actions);
  return item;
}

function renderDoneItem(entry) {
  const item = el('li', '', 'zip-done-row');
  const info = el('div', '', 'zip-done-info');
  info.append(el('span', entry.name, 'zip-file-name'));
  if (entry.ok) {
    info.append(badges(
      [`파일 ${entry.files}개`, 'blue'],
      ['풀기 완료', 'green'],
      entry.partial && ['일부 풀기', 'yellow'],
      entry.blocked && [`차단 ${entry.blocked}개`, 'red'],
      entry.kept && ['원본 유지', 'yellow'],
    ));
  } else {
    info.append(badges(['풀지 못함', 'red']));
    if (entry.message) info.append(el('small', entry.message, 'zip-error'));
  }
  item.append(info);
  if (entry.ok && entry.showId !== undefined) {
    item.append(actionBtn('폴더 열기', { type: 'zip-open', showId: entry.showId }));
  }
  return item;
}

export function initZipTab() {
  let currentHost = '';
  const switches = ['zipEnabled', 'zipSmartFolder', 'zipOpenDocs', 'zipAskRisky', 'zipRemove', 'zipAutoOpen', 'zipNotify'];

  async function render() {
    const prefs = await chrome.storage.local.get({ ...ZIP_DEFAULTS, zipHistory: [] });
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

    // 일시 중지 바
    const pauseBar = $('zip-pause-bar');
    pauseBar.hidden = !prefs.zipEnabled;
    pauseBar.replaceChildren();
    if (prefs.zipEnabled) {
      const paused = (prefs.zipPausedUntil || 0) > Date.now();
      pauseBar.classList.toggle('paused', paused);
      if (paused) {
        pauseBar.append(el('span', `${formatRemaining(prefs.zipPausedUntil)} 뒤 다시 켜짐`, 'zip-bar-label'));
        pauseBar.append(actionBtn('지금 켜기', { type: 'zip-resume' }, 'primary'));
      } else {
        pauseBar.append(el('span', '잠시 멈추기', 'zip-bar-label'));
        const group = el('div', '', 'zip-bar-btns');
        group.append(
          actionBtn('10분', { type: 'zip-pause', minutes: 10 }),
          actionBtn('1시간', { type: 'zip-pause', minutes: 60 }),
        );
        pauseBar.append(group);
      }
    }

    // 현재 사이트 빠른 규칙 바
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
        ? (listed ? '믿는 사이트 해제' : '믿는 사이트 추가')
        : (listed ? '제외 해제' : '이 사이트 제외');
      siteBar.append(label, actionBtn(btnText, async () => {
        const next = listed
          ? list.filter((site) => !(currentHost === site || currentHost.endsWith('.' + site)))
          : [...new Set([...list, currentHost])];
        await chrome.storage.local.set({ [key]: next });
      }, (!listed && trustMode) ? 'primary' : ''));
    }

    // 대기/기록
    const history = Array.isArray(prefs.zipHistory) ? prefs.zipHistory : [];
    const waiting = history.filter((item) => item.path);
    const done = history.filter((item) => !item.path);
    $('zip-waiting-wrap').hidden = !waiting.length;
    $('zip-history-wrap').hidden = !done.length;
    $('zip-empty').hidden = history.length > 0;
    $('zip-waiting').replaceChildren(...waiting.map(renderWaitingItem));
    $('zip-history').replaceChildren(...done.map(renderDoneItem));
    $('zip-status').textContent = statusText(prefs, waiting.length);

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
