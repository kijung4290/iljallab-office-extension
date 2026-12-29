import { EXTENSIONS, safeName } from './formats.js';

export const PROVIDERS = { daum: '다음·한메일', naver: '네이버', gmail: 'Gmail', outlook: 'Outlook' };
export const PROVIDERS_EN = { daum: 'Daum/Hanmail', naver: 'Naver', gmail: 'Gmail', outlook: 'Outlook' };
export const DEFAULTS = {
  language: 'auto',
  openDownloads: true, formats: EXTENSIONS, oneTab: true,
  providers: Object.keys(PROVIDERS), mailButtons: true, bulk: true, preview: true, fileHistory: true,
  replies: true, list: true, dates: true, organization: '', savePattern: 'original', attachPattern: 'original',
};
export const settings = () => chrome.storage.local.get(DEFAULTS);
export function providerOf(url) {
  try {
    const { protocol, hostname } = new URL(url);
    if (protocol !== 'https:') return null;
    if (/^(mail\.daum\.net|mail\.kakao\.com)$/.test(hostname)) return 'daum';
    if (hostname === 'mail.naver.com') return 'naver';
    if (hostname === 'mail.google.com') return 'gmail';
    if (/^outlook\.(live|office|office365)\.com$/.test(hostname)) return 'outlook';
  } catch { /* 웹메일 주소가 아닙니다. */ }
  return null;
}

export function patternedName(original, pattern, organization, date = new Date()) {
  if (!pattern || pattern === 'original') return original;
  const org = organization?.trim() ? safeName(organization.trim()) : '';
  const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('');
  const dot = original.lastIndexOf('.');
  const stem = dot > 0 ? original.slice(0, dot) : original;
  const suffix = dot > 0 ? original.slice(dot) : '';
  if (pattern === 'modified') {
    const base = stem.replace(/_수정$/, '');
    return [base, org && !base.endsWith('_' + org) ? org : '', '수정'].filter(Boolean).join('_') + suffix;
  }
  const prefixed = org && !stem.startsWith(org + '_') ? org + '_' + original : original;
  if (pattern === 'date') return original.startsWith(day + '_') ? original : day + '_' + prefixed;
  return prefixed;
}
export async function digest(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
}
export const validKey = key => typeof key === 'string' && /^[a-f0-9]{64}$/.test(key);
export function sharedAccountsOf(data) {
  const list = Array.isArray(data?.sharedAccounts) ? data.sharedAccounts.filter(validKey) : [];
  if (list.length) return [...new Set(list)];
  return validKey(data?.sharedAccount) ? [data.sharedAccount] : [];
}
export const HISTORY = 'mail.v1.';
export const entryKey = key => HISTORY + key;
export const fileKey = key => HISTORY + 'file.' + key;
export const liveKey = id => 'editing.' + id;
