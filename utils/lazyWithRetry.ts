import React, { ComponentType, lazy } from 'react';

const RELOAD_GUARD_KEY = 'anexo_chunk_reload_at';
const RELOAD_COOLDOWN_MS = 15000;

export const isChunkLoadError = (error: unknown): boolean => {
  const msg = String((error as any)?.message || error || '').toLowerCase();
  return (
    msg.includes('failed to fetch dynamically imported module') ||
    msg.includes('importing a module script failed') ||
    msg.includes('error loading dynamically imported module') ||
    msg.includes('loading chunk') ||
    msg.includes('chunkloaderror') ||
    msg.includes('unable to preload css')
  );
};

export const reloadClearingStaleCaches = async (): Promise<void> => {
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map(k => caches.delete(k)));
    }
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map(r => r.update().catch(() => {})));
    }
  } catch {
    // Continuar con reload normal incluso si falla limpieza de cache
  }
  window.location.reload();
};

export const tryAutoRecoverChunkError = (error: unknown): boolean => {
  if (!isChunkLoadError(error)) return false;
  try {
    const lastReload = Number(sessionStorage.getItem(RELOAD_GUARD_KEY) || '0');
    if (Date.now() - lastReload < RELOAD_COOLDOWN_MS) {
      return false;
    }
    sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
  } catch {
    // Si sessionStorage está bloqueado, igual intentamos recargar una vez
  }
  reloadClearingStaleCaches();
  return true;
};

/**
 * Envuelve React.lazy para recargar automáticamente la app cuando un deploy
 * en GitHub Pages reemplaza los chunks viejos por nuevos hashes.
 */
export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>
): React.LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      return await importer();
    } catch (err) {
      if (tryAutoRecoverChunkError(err)) {
        // Devolver promesa pendiente mientras el navegador recarga la página
        return new Promise<{ default: T }>(() => {});
      }
      throw err;
    }
  });
}
