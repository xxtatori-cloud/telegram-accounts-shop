import { useEffect, useRef, useState } from 'react';

export function useDebounced<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

/** Вызывает callback при возврате фокуса и при открытии приложения после сворачивания. */
export function useRefreshOnFocus(callback: () => void): void {
  const ref = useRef(callback);
  ref.current = callback;
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') ref.current();
    };
    const onFocus = () => ref.current();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
    };
  }, []);
}

/** Таймер обратного отсчёта в секундах. */
export function useCountdown(initialSeconds: number, resetKey: string): number {
  const [remaining, setRemaining] = useState(initialSeconds);
  useEffect(() => {
    setRemaining(Math.max(0, Math.ceil(initialSeconds)));
  }, [initialSeconds, resetKey]);
  useEffect(() => {
    if (remaining <= 0) return;
    const timer = setInterval(() => setRemaining((v) => Math.max(0, v - 1)), 1000);
    return () => clearInterval(timer);
  }, [remaining > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  return Math.max(0, remaining);
}
