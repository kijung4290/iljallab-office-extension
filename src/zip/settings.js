export const ZIP_DEFAULTS = {
  zipEnabled: true,
  zipMode: 'auto',
  zipRemove: true,
  zipAskRisky: true,
  zipNotify: true,
  zipSmartFolder: true,
  zipAutoOpen: false,
  zipOpenDocs: false,
  zipMailButton: true,
  zipSiteRule: 'exclude',
  zipExcluded: [],
  zipTrusted: [],
  zipPausedUntil: 0,
};

export const zipSettings = () => chrome.storage.local.get(ZIP_DEFAULTS);

export function parseSites(text) {
  return [...new Set(String(text || '').split(/[\s,]+/).map((line) => {
    try { return new URL(line.includes('://') ? line : 'https://' + line).hostname.toLowerCase(); } catch { return ''; }
  }).filter(Boolean))];
}

export function formatSize(bytes) {
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = Number(bytes) || 0;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) { value /= 1024; i += 1; }
  return `${i ? value.toFixed(1) : value}${units[i]}`;
}

export function formatRemaining(pausedUntil) {
  const ms = Math.max(0, (pausedUntil || 0) - Date.now());
  const mins = Math.ceil(ms / 60000);
  if (mins >= 60) {
    const h = Math.floor(mins / 60), m = mins % 60;
    return m ? `${h}시간 ${m}분` : `${h}시간`;
  }
  return `${Math.max(1, mins)}분`;
}
