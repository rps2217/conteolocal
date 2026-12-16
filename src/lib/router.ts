import { useEffect, useMemo, useState } from 'react';

export type SessionTab = 'count' | 'readings' | 'reconcile' | 'settings';

export type Route =
  | { name: 'sessions' }
  | { name: 'packages' }
  | { name: 'settings' }
  | { name: 'session'; sessionId: string; tab: SessionTab };

export function parseRoute(hash: string): Route {
  const path = hash.replace(/^#/, '').replace(/\/+$/, '') || '/';
  if (path === '/' || path === '') return { name: 'sessions' };
  if (path === '/packages') return { name: 'packages' };
  if (path === '/settings') return { name: 'settings' };
  const match = path.match(/^\/s\/([^/]+)(?:\/(count|readings|reconcile|settings))?$/);
  if (match) {
    return {
      name: 'session',
      sessionId: decodeURIComponent(match[1]),
      tab: (match[2] as SessionTab | undefined) ?? 'count',
    };
  }
  return { name: 'sessions' };
}

export function routePath(route: Route): string {
  if (route.name === 'sessions') return '/';
  if (route.name === 'packages') return '/packages';
  if (route.name === 'settings') return '/settings';
  const base = `/s/${encodeURIComponent(route.sessionId)}`;
  if (route.tab === 'count') return base;
  return `${base}/${route.tab}`;
}

export function go(route: Route | string): void {
  const path = typeof route === 'string' ? route : routePath(route);
  const next = path.startsWith('#') ? path : `#${path}`;
  if (window.location.hash === next) return;
  window.location.hash = next;
}

export function useRoute(): Route {
  const [hash, setHash] = useState(() =>
    typeof window === 'undefined' ? '' : window.location.hash,
  );

  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  return useMemo(() => parseRoute(hash), [hash]);
}
