import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { useRefreshOnFocus } from './hooks';
import type { BuyerOrder } from './types';

export type LoadMode = 'initial' | 'silent' | 'manual';

export function useBuyerOrders() {
  const [orders, setOrders] = useState<BuyerOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (mode: LoadMode = 'silent') => {
    if (mode === 'initial') {
      setLoading(true);
      setError(null);
    }
    if (mode === 'manual') setRefreshing(true);
    try {
      const res = await api.get<{ items: BuyerOrder[] }>('/api/orders/my');
      setOrders(res.items);
      setError(null);
    } catch (err) {
      if (mode !== 'silent') setError(err instanceof Error ? err.message : 'Не удалось загрузить покупки.');
    } finally {
      if (mode === 'initial') setLoading(false);
      if (mode === 'manual') setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load('initial');
  }, [load]);

  useRefreshOnFocus(() => {
    void load('silent');
  });

  const hasLiveOrders = orders.some(
    (o) => o.status === 'pending' || (o.status === 'confirmed' && o.deliveryMode === 'auto' && o.deliveryStage === 'awaiting_login'),
  );

  useEffect(() => {
    if (!hasLiveOrders) return;
    const timer = setInterval(() => void load('silent'), 4500);
    return () => clearInterval(timer);
  }, [hasLiveOrders, load]);

  return { orders, setOrders, loading, refreshing, error, reload: load };
}
