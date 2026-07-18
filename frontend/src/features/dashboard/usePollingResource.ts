import { useCallback, useEffect, useState } from 'react';

const refreshIntervalMs = 30_000;

export function usePollingResource<T>(load: (bypassCache: boolean) => Promise<T>, onUpdated: (date: Date) => void) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const reload = useCallback(async (showLoading = false, bypassCache = false) => {
    if (showLoading) setLoading(true);
    setError(false);
    try {
      setData(await load(bypassCache));
      onUpdated(new Date());
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [load, onUpdated]);

  useEffect(() => {
    const refreshIfVisible = (showLoading = false) => {
      if (document.visibilityState === 'visible') void reload(showLoading);
    };
    refreshIfVisible(true);
    const timer = window.setInterval(() => refreshIfVisible(false), refreshIntervalMs);
    const handleVisibilityChange = () => refreshIfVisible(false);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [reload]);

  return { data, loading, error, reload, setData };
}
