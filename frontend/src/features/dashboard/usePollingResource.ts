import { useCallback, useEffect, useRef, useState } from 'react';

export function usePollingResource<T>(
  load: (bypassCache: boolean) => Promise<T>,
  onUpdated: (date: Date) => void,
  refreshIntervalMs = 30_000,
) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const requestId = useRef(0);

  const reload = useCallback(async (showLoading = false, bypassCache = false) => {
    const currentRequestId = ++requestId.current;
    if (showLoading) setLoading(true);
    if (showLoading) setError(false);
    try {
      const nextData = await load(bypassCache);
      if (currentRequestId !== requestId.current) return;
      setData(nextData);
      setError(false);
      onUpdated(new Date());
    } catch {
      if (currentRequestId !== requestId.current) return;
      setError(true);
    } finally {
      if (currentRequestId === requestId.current) setLoading(false);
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
      requestId.current += 1;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [reload, refreshIntervalMs]);

  return { data, loading, error, reload };
}
