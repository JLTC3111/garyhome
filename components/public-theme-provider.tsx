'use client';

import { useLayoutEffect, useSyncExternalStore, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { isHomeThemePath, type HomeAppearance, type HomeTheme } from '@/lib/public-theme';

const initial: HomeAppearance = {preference: 'automatic', resolved: 'light'};
const read = () => window.garyHomeTheme ?? initial;
const readServer = () => initial;
function subscribe(listener: () => void) {
  window.addEventListener('gary-home:theme', listener);
  return () => window.removeEventListener('gary-home:theme', listener);
}
const setTheme = (theme: HomeTheme) => window.setGaryHomeTheme?.(theme);
export function useHomeAppearance() {
  return {...useSyncExternalStore(subscribe, read, readServer), setTheme};
}

export function PublicThemeProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  useLayoutEffect(() => {
    document.documentElement.dataset.homePublic = String(isHomeThemePath(pathname));
  }, [pathname]);
  return <>{children}</>;
}
