import { useEffect, useState } from 'react';

const ramViewState = new Map<string, any>();

export function usePersistedViewState<T>(key: string, initialValue: T): [T, (next: T | ((prev: T) => T)) => void] {
  const storageKey = `delkam_view_state:${key}`;
  const [state, setState] = useState<T>(() => {
    if (ramViewState.has(storageKey)) return ramViewState.get(storageKey) as T;
    try {
      const raw = sessionStorage.getItem(storageKey);
      if (raw !== null) {
        const parsed = JSON.parse(raw) as T;
        ramViewState.set(storageKey, parsed);
        return parsed;
      }
    } catch {}
    return initialValue;
  });

  useEffect(() => {
    ramViewState.set(storageKey, state);
    const timer = window.setTimeout(() => {
      try { sessionStorage.setItem(storageKey, JSON.stringify(state)); } catch {}
    }, 150);
    return () => window.clearTimeout(timer);
  }, [storageKey, state]);

  return [state, setState];
}

const scrollPositions = new Map<string, number>();

export function usePersistedScrollPosition(containerId: string, isActive: boolean) {
  useEffect(() => {
    const el = document.getElementById(containerId);
    if (!el) return;
    if (isActive && scrollPositions.has(containerId)) {
      const savedTop = scrollPositions.get(containerId) || 0;
      requestAnimationFrame(() => { el.scrollTop = savedTop; });
    }
    const onScroll = () => { if (isActive) scrollPositions.set(containerId, el.scrollTop); };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => { el.removeEventListener('scroll', onScroll); };
  }, [containerId, isActive]);
}
