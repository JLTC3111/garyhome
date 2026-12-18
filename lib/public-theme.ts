import { PUBLIC_LANDING_PATHS } from './public-routes';
import { isPublicPagePath, unlocalizedPath } from './localized-routes';

export const HOME_THEME_STORAGE_KEY = 'gary-home-theme';
export const HOME_THEME_VALUES = ['light', 'dark', 'automatic'] as const;
export type HomeTheme = typeof HOME_THEME_VALUES[number];
export type HomeAppearance = { preference: HomeTheme; resolved: 'light' | 'dark' };
declare global {
  interface Window {
    garyHomeTheme?: HomeAppearance;
    setGaryHomeTheme?: (theme: HomeTheme) => void;
  }
}

const HOME_THEME_COOKIE_PATTERN = `(?:^|;\\s*)${HOME_THEME_STORAGE_KEY}=(${[...HOME_THEME_VALUES, 'system'].join('|')})(?:;|$)`;
const SHARED_THEME_HOSTS = ['garyhome.vn', 'www.garyhome.vn', 'staff.garyhome.vn'];
const CUSTOMER_THEME_PATHS = ['/account', '/saved', '/enquiry'];

export function isHomeThemePath(pathname: string) {
  return isPublicPagePath(pathname) || CUSTOMER_THEME_PATHS.includes(unlocalizedPath(pathname).replace(/\/+$/, ''));
}

export function isHomeTheme(value: unknown): value is HomeTheme {
  return HOME_THEME_VALUES.some(theme => theme === value);
}

// Self-contained because the same controller runs inline before the first paint.
function initializeHomeAppearance(key: string, pattern: string, values: readonly HomeTheme[], hosts: readonly string[]) {
  const root = document.documentElement;
  const cookiePattern = new RegExp(pattern);
  const valid = (value: unknown): value is HomeTheme => values.includes(value as HomeTheme);
  let preference: HomeTheme = 'automatic';
  let timer: number | undefined;

  function writeCookie(value: HomeTheme) {
    const {hostname, protocol} = window.location;
    const secure = protocol === 'https:';
    const domain = secure && hosts.includes(hostname) ? '; Domain=garyhome.vn' : '';
    try { document.cookie = `${key}=${value}; Path=/; Max-Age=31536000; SameSite=Lax${domain}${secure ? '; Secure' : ''}`; }
    catch { /* Cookie storage is optional. */ }
  }
  function writeStorage(value: HomeTheme) {
    try { localStorage.setItem(key, value); } catch { /* Keep the live selection. */ }
  }
  function readPreference() {
    let cookie: string | undefined;
    let stored: string | null = null;
    try { cookie = cookiePattern.exec(document.cookie)?.[1]; } catch { /* Optional storage. */ }
    try { stored = localStorage.getItem(key); } catch { /* Optional storage. */ }
    const saved = cookie ?? stored;
    const choice = saved === 'system' ? 'automatic' : saved;
    if (!valid(choice)) return;
    if (cookie !== choice) writeCookie(choice);
    if (saved === 'system' || stored === 'system') writeStorage(choice);
    return choice;
  }
  function apply() {
    window.clearTimeout(timer);
    const hour = new Date().getHours();
    const resolved = preference === 'automatic' ? (hour >= 6 && hour < 18 ? 'light' : 'dark') : preference;
    if (preference === 'automatic' && !document.hidden) timer = window.setTimeout(apply, 60000 - Date.now() % 60000);
    const previous = window.garyHomeTheme;
    if (previous?.preference === preference && previous.resolved === resolved) return;
    root.setAttribute('data-home-theme', resolved);
    root.setAttribute('data-home-theme-preference', preference);
    window.garyHomeTheme = {preference, resolved};
    window.dispatchEvent(new Event('gary-home:theme'));
  }
  function sync() {
    preference = readPreference() ?? preference;
    apply();
  }
  window.setGaryHomeTheme = value => {
    if (!valid(value)) return;
    preference = value;
    writeCookie(value);
    writeStorage(value);
    apply();
  };
  window.addEventListener('focus', sync);
  window.addEventListener('pageshow', sync);
  window.addEventListener('storage', event => { if (event.key === key || event.key === null) sync(); });
  window.cookieStore?.addEventListener('change', event => { if (event.changed.some(cookie => cookie.name === key)) sync(); });
  document.addEventListener('visibilitychange', sync);
  sync();
}

export const HOME_THEME_PREFERENCE_BOOTSTRAP = `(${initializeHomeAppearance.toString()})(${JSON.stringify(HOME_THEME_STORAGE_KEY)},${JSON.stringify(HOME_THEME_COOKIE_PATTERN)},${JSON.stringify(HOME_THEME_VALUES)},${JSON.stringify(SHARED_THEME_HOSTS)});`;

// Runs in the head so the residential palette matches the initial route.
export const PUBLIC_THEME_SCOPE_BOOTSTRAP = `(function(){try{var p=location.pathname.replace(/^\\/(en|vi)(?=\\/|$)/,'')||'/';p=p.replace(/\\/+$/,'')||'/';var pages=${JSON.stringify([...PUBLIC_LANDING_PATHS, '/about', ...CUSTOMER_THEME_PATHS])};document.documentElement.dataset.homePublic=String(pages.indexOf(p)>=0||/^\\/(homes|tips-and-news)\\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(p));}catch(e){}})();`;
