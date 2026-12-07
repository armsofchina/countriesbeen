import { useEffect, useState, useSyncExternalStore } from 'react';
import { useStore } from '../state/store';

function subscribeMedia(query: string) {
  return (cb: () => void) => {
    const m = window.matchMedia(query);
    m.addEventListener('change', cb);
    return () => m.removeEventListener('change', cb);
  };
}

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(subscribeMedia(query), () => window.matchMedia(query).matches, () => false);
}

/** Honors the OS setting unless the user overrides it in Settings. */
export function useReducedMotion(): boolean {
  const pref = useStore((s) => s.prefs.ui.motion);
  const system = useMediaQuery('(prefers-reduced-motion: reduce)');
  return pref === 'reduce' || (pref === 'system' && system);
}

/** Whether the country pages use the dark palette (Settings › Display › Country pages). */
export function useDarkSheet(): boolean {
  const pref = useStore((s) => s.prefs.ui.sheetTheme);
  const system = useMediaQuery('(prefers-color-scheme: dark)');
  return pref === 'dark' || (pref === 'system' && system);
}

export function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

export function useIsDesktop(): boolean {
  return useMediaQuery('(min-width: 900px)');
}

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): { data: T | null; error: Error | null; loading: boolean } {
  const [st, setSt] = useState<{ data: T | null; error: Error | null; loading: boolean }>({ data: null, error: null, loading: true });
  useEffect(() => {
    let alive = true;
    setSt((s) => ({ ...s, loading: true, error: null }));
    fn().then(
      (data) => alive && setSt({ data, error: null, loading: false }),
      (error: Error) => alive && setSt({ data: null, error, loading: false }),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return st;
}
