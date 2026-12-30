import { useCallback, useSyncExternalStore } from 'react';

export function matchesMediaQuery(query: string): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(query).matches;
}

/**
 * Suscripción reactiva a una media query usando useSyncExternalStore.
 * Se actualiza automáticamente al rotar un teléfono/tablet o redimensionar la ventana.
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
        return () => {};
      }
      const mql = window.matchMedia(query);
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', onStoreChange);
        return () => mql.removeEventListener('change', onStoreChange);
      }
      mql.addListener(onStoreChange);
      return () => mql.removeListener(onStoreChange);
    },
    [query],
  );

  const getSnapshot = useCallback(() => matchesMediaQuery(query), [query]);

  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}

export function useIsDesktopViewport(): boolean {
  return useMediaQuery('(min-width: 1024px)');
}

export function useIsTouchDevice(): boolean {
  return useMediaQuery('(pointer: coarse)');
}
