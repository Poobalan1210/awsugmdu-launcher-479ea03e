import { lazy, type ComponentType } from "react";

const CHUNK_RELOAD_KEY = "chunk-reload";

/**
 * A page or tab whose code is downloaded when it is first shown. A file that
 * fails to load after a deploy (old tab, new file names) reloads the page once
 * to pick up the new build.
 */
export function lazyPage<T extends ComponentType>(load: () => Promise<{ default: T }>) {
  return lazy(() =>
    load().then(
      (mod) => {
        try { sessionStorage.removeItem(CHUNK_RELOAD_KEY); } catch { /* storage unavailable */ }
        return mod;
      },
      (error) => {
        let reloaded = true;
        try {
          reloaded = Boolean(sessionStorage.getItem(CHUNK_RELOAD_KEY));
          if (!reloaded) sessionStorage.setItem(CHUNK_RELOAD_KEY, "1");
        } catch { /* storage unavailable: don't risk a reload loop */ }
        if (reloaded) throw error;
        window.location.reload();
        return new Promise<{ default: T }>(() => {});
      }
    )
  );
}
