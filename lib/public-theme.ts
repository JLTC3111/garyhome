export const HOME_THEME_STORAGE_KEY = 'gary-home-theme';
// 'device' follows the phone or computer. The older 'system' choice became 'automatic', which follows the clock.
export const HOME_THEME_VALUES = ['light', 'dark', 'automatic', 'device'] as const;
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
// A phone's browser bar continues the top of the header.
const BROWSER_BAR = {light: '#f0f4e7', dark: '#121c17'};
const OUTSIDE_HOME_THEME = /^(?:\/(?:en|vi))?\/(?:admin|api)(?:\/|$)/;

/** Every page follows the site palette, sign-in and missing pages included. Studio has its own. */
export function isHomeThemePath(pathname: string) {
  return !OUTSIDE_HOME_THEME.test(pathname);
}

/** The theme most visitors see at this moment. Pages are shared between visitors, so the server goes by the hour in Hanoi. */
export function hanoiAfterDark(now = new Date()) {
  const hour = (now.getUTCHours() + 7) % 24;
  return hour < 6 || hour >= 18;
}

export function isHomeTheme(value: unknown): value is HomeTheme {
  return HOME_THEME_VALUES.some(theme => theme === value);
}

// Self-contained because the same controller runs inline before the first paint.
function initializeHomeAppearance(key: string, pattern: string, values: readonly HomeTheme[], hosts: readonly string[], bars: typeof BROWSER_BAR) {
  const root = document.documentElement;
  const deviceDark = window.matchMedia('(prefers-color-scheme: dark)');
  const lessMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const cookiePattern = new RegExp(pattern);
  const valid = (value: unknown): value is HomeTheme => values.includes(value as HomeTheme);
  let preference: HomeTheme = 'automatic';
  let current: HomeAppearance | undefined;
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
  function paintBrowserBar(resolved: HomeAppearance['resolved']) {
    try {
      let bar = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
      if (!bar) {
        bar = document.createElement('meta');
        bar.name = 'theme-color';
        document.head.appendChild(bar);
      }
      bar.content = bars[resolved];
    } catch { /* The bar keeps the browser's own colour. */ }
  }
  function show(next: HomeAppearance) {
    root.setAttribute('data-home-theme', next.resolved);
    root.setAttribute('data-home-theme-preference', next.preference);
    window.garyHomeTheme = next;
    paintBrowserBar(next.resolved);
    window.dispatchEvent(new Event('gary-home:theme'));
  }
  function apply() {
    window.clearTimeout(timer);
    const hour = new Date().getHours();
    const resolved = preference === 'automatic' ? (hour >= 6 && hour < 18 ? 'light' : 'dark')
      : preference === 'device' ? (deviceDark.matches ? 'dark' : 'light') : preference;
    if (preference === 'automatic' && !document.hidden) timer = window.setTimeout(apply, 60000 - Date.now() % 60000);
    const previous = current;
    if (previous?.preference === preference && previous.resolved === resolved) return;
    const next = current = {preference, resolved};
    // The page fades from one theme to the other. Browsers that cannot do that change at once.
    if (previous && previous.resolved !== resolved && !document.hidden && !lessMotion.matches && document.startViewTransition)
      document.startViewTransition(() => show(next)).ready.catch(() => {});
    else show(next);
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
  deviceDark.addEventListener?.('change', apply);
  window.addEventListener('focus', sync);
  window.addEventListener('pageshow', sync);
  window.addEventListener('storage', event => { if (event.key === key || event.key === null) sync(); });
  window.cookieStore?.addEventListener('change', event => { if (event.changed.some(cookie => cookie.name === key)) sync(); });
  document.addEventListener('visibilitychange', sync);
  sync();
}

export const HOME_THEME_PREFERENCE_BOOTSTRAP = `(${initializeHomeAppearance.toString()})(${JSON.stringify(HOME_THEME_STORAGE_KEY)},${JSON.stringify(HOME_THEME_COOKIE_PATTERN)},${JSON.stringify(HOME_THEME_VALUES)},${JSON.stringify(SHARED_THEME_HOSTS)},${JSON.stringify(BROWSER_BAR)});`;

// Runs in the head so the residential palette matches the initial route.
export const PUBLIC_THEME_SCOPE_BOOTSTRAP = `(function(){try{document.documentElement.dataset.homePublic=String(!${OUTSIDE_HOME_THEME}.test(location.pathname));}catch(e){}})();`;
