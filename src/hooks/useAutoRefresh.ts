import { useEffect, useRef } from 'react';

/**
 * Refresh live data on a quiet interval while the page is visible.
 *
 * Browsers throttle timers when a tab is backgrounded. Refreshing immediately
 * on both `focus` and `visibilitychange` made returning to the app look like
 * a full page reload and could trigger two back-to-back data requests.
 *
 * On return to the tab, reset the polling clock instead of forcing a fetch.
 * The first normal poll happens after the user has resumed working.
 */
export function useAutoRefresh(refresh: () => void | Promise<void>, intervalMs = 60_000) {
  const refreshRef = useRef(refresh);
  const lastRefreshAt = useRef(0);
  const running = useRef(false);

  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  useEffect(() => {
    let disposed = false;
    lastRefreshAt.current = Date.now();

    const runIfStale = async () => {
      if (disposed || document.visibilityState !== 'visible' || running.current) return;
      if (Date.now() - lastRefreshAt.current < intervalMs) return;

      running.current = true;
      lastRefreshAt.current = Date.now();
      try {
        await refreshRef.current();
      } catch {
        // Keep the current page usable if a background refresh fails.
        // The screen's manual refresh path remains available for recovery.
      } finally {
        running.current = false;
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        // Do not treat tab restoration as a command to reload live data.
        // Resume normal polling from this point instead.
        lastRefreshAt.current = Date.now();
      }
    };

    const timer = window.setInterval(() => void runIfStale(), intervalMs);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [intervalMs]);
}
