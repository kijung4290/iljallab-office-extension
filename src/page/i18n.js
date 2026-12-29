export const DEFAULT_LANGUAGE = 'auto';

export function detectBrowserLang() {
  const raw = (globalThis.chrome?.i18n?.getUILanguage?.() || globalThis.navigator?.language || 'ko').toLowerCase();
  return raw.startsWith('ko') ? 'ko' : 'en';
}

export function resolveLang(setting) {
  if (setting === 'ko' || setting === 'en') return setting;
  return detectBrowserLang();
}

export function isEnglish(lang) {
  return resolveLang(lang) === 'en';
}

export function pick(lang, ko, en) {
  return isEnglish(lang) ? en : ko;
}

export async function getLang() {
  try {
    const { language } = await chrome.storage.local.get({ language: DEFAULT_LANGUAGE });
    return resolveLang(language);
  } catch {
    return detectBrowserLang();
  }
}

export function applyDocumentLang(lang) {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = resolveLang(lang);
  }
}

export function formatRemainingText(until, lang) {
  const mins = Math.max(1, Math.ceil((until - Date.now()) / 60000));
  if (isEnglish(lang)) {
    if (mins < 60) return `${mins} min`;
    const hours = Math.floor(mins / 60);
    const rest = mins % 60;
    return rest ? `${hours} hr ${rest} min` : `${hours} hr`;
  }
  if (mins < 60) return `${mins}분`;
  const hours = Math.floor(mins / 60);
  const rest = mins % 60;
  return rest ? `${hours}시간 ${rest}분` : `${hours}시간`;
}
