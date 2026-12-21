import React, { ComponentType, LazyExoticComponent } from 'react';
import { Capacitor } from '@capacitor/core';
import { recordFrontendDiagnostic } from './diagnosticLogger';

const CHUNK_RECOVERY_TS_KEY = 'dlkam_chunk_recovery_ts';
const CHUNK_RECOVERY_COUNT_KEY = 'dlkam_chunk_recovery_count';
const RECOVERY_COOLDOWN_MS = 20000; // Allow fresh auto-recovery after 20s (never permanently locked for the session)
const RECOVERY_BURST_WINDOW_MS = 60000;
const MAX_RECOVERY_PER_MINUTE = 2;

export const isChunkLoadError = (err: unknown): boolean => {
  if (!err) return false;
  const msg = String(
    typeof err === 'string'
      ? err
      : (err as any)?.message || (err as any)?.reason?.message || err
  ).toLowerCase();
  const name = String((err as any)?.name || '').toLowerCase();

  return (
    name === 'chunkloaderror' ||
    msg.includes('failed to fetch dynamically imported module') ||
    msg.includes('importing a module script failed') ||
    msg.includes('error loading dynamically imported module') ||
    msg.includes('expected a javascript module script') ||
    msg.includes('failed to load module script') ||
    msg.includes('unable to preload css') ||
    msg.includes('loading chunk') ||
    msg.includes('loading css chunk')
  );
};

export const hardReloadClearCaches = (preserveHash = true): void => {
  if (typeof window === 'undefined') return;

  // Native Capacitor / Tauri apps serve local assets; simple reload avoids breaking local scheme
  try {
    if (Capacitor.isNativePlatform()) {
      window.location.reload();
      return;
    }
  } catch {}

  // Prefer global hard reset defined in index.html if available
  const hardReset = (window as any).__hardResetAppCache;
  if (typeof hardReset === 'function') {
    hardReset(preserveHash);
    return;
  }

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('_refresh', String(Date.now()));
      if (!preserveHash) url.hash = '';
      window.location.replace(url.toString());
    } catch {
      window.location.reload();
    }
  };

  setTimeout(finish, 1500);

  try {
    const tasks: Promise<any>[] = [];
    if ('serviceWorker' in navigator && navigator.serviceWorker.getRegistrations) {
      tasks.push(
        navigator.serviceWorker
          .getRegistrations()
          .then((regs) => Promise.all(regs.map((r) => r.unregister())))
          .catch(() => {})
      );
    }
    if ('caches' in window) {
      tasks.push(
        caches
          .keys()
          .then((names) => Promise.all(names.map((n) => caches.delete(n))))
          .catch(() => {})
      );
    }
    if (tasks.length > 0) {
      Promise.all(tasks).finally(finish);
      return;
    }
  } catch {}
  finish();
};

/**
 * Triggers a cache-busting hard reload once per cooldown window when a stale chunk
 * or dynamic import error occurs (e.g. right after a production rebuild/deploy).
 * Returns true if a reload was initiated, false if rate-limited to avoid loops.
 */
export const triggerHardAppRecovery = (source = 'chunk'): boolean => {
  if (typeof window === 'undefined') return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }

  try {
    const now = Date.now();
    const lastTs = Number(sessionStorage.getItem(CHUNK_RECOVERY_TS_KEY) || '0');
    const prevCount = Number(sessionStorage.getItem(CHUNK_RECOVERY_COUNT_KEY) || '0');

    if (lastTs && now - lastTs < RECOVERY_COOLDOWN_MS) {
      return false;
    }

    const nextCount = lastTs && now - lastTs < RECOVERY_BURST_WINDOW_MS ? prevCount + 1 : 1;
    if (nextCount > MAX_RECOVERY_PER_MINUTE) {
      return false;
    }

    sessionStorage.setItem(CHUNK_RECOVERY_TS_KEY, String(now));
    sessionStorage.setItem(CHUNK_RECOVERY_COUNT_KEY, String(nextCount));
    console.warn(`[ChunkRecovery] Triggering hard cache-busting reload (${source}, attempt #${nextCount})`);
    hardReloadClearCaches(true);
    return true;
  } catch {
    return false;
  }
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Drop-in replacement for React.lazy() with:
 * 1. Automatic backoff retries for transient network drops (crucial for large chunks & mobile/Android)
 * 2. Automatic cache-busting hard reload when a stale production chunk 404s after deploy
 */
export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
  moduleName = 'module',
  maxRetries = 2
): LazyExoticComponent<T> {
  return React.lazy(async () => {
    let lastError: unknown;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        return await importer();
      } catch (err) {
        lastError = err;
        const chunkErr = isChunkLoadError(err);
        console.warn(
          `[lazyWithRetry] Failed to load "${moduleName}" (attempt ${attempt + 1}/${maxRetries + 1}):`,
          (err as any)?.message || err
        );

        // If it's not a chunk/network error (e.g. module syntax error), stop immediately
        if (!chunkErr) {
          recordFrontendDiagnostic(
            'error',
            'module_eval_error',
            `Module "${moduleName}" failed to evaluate: ${(err as any)?.message || err}`,
            { moduleName },
            { stack: (err as any)?.stack, reportToServer: true }
          );
          throw err;
        }

        if (attempt < maxRetries) {
          await sleep(attempt === 0 ? 450 : 1200);
        }
      }
    }

    // All retries failed with a chunk load error -> record and trigger automatic hard recovery
    recordFrontendDiagnostic(
      'error',
      'chunk_error',
      `Chunk "${moduleName}" failed after ${maxRetries + 1} attempts: ${(lastError as any)?.message || lastError}`,
      { moduleName, attempts: maxRetries + 1 },
      { stack: (lastError as any)?.stack, reportToServer: true }
    );
    if (isChunkLoadError(lastError) && triggerHardAppRecovery(moduleName)) {
      // Wait briefly while browser navigates/reloads so ErrorBoundary does not flash
      await new Promise<never>((_, reject) => {
        setTimeout(() => reject(lastError), 4000);
      });
    }

    throw lastError;
  });
}
