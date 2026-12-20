import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { EmptyState, ErrorState, ProductCard, ProductSkeleton, ScreenHeader } from '../components/ui';
import { useApp } from '../context';
import { useRefreshOnFocus } from '../hooks';
import { Icon } from '../icons';
import { haptic } from '../telegram';
import type { Product } from '../types';

export function FavoritesScreen() {
  const { back, push, setTab, toast } = useApp();
  const [items, setItems] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<number | null>(null);
  const requestId = useRef(0);

  const load = useCallback(async (silent = false) => {
    const id = ++requestId.current;
    if (!silent) {
      setLoading(true);
      setError(null);
    }
    try {
      const res = await api.get<{ items: Product[] }>('/api/favorites');
      if (id !== requestId.current) return;
      setItems(res.items);
      setError(null);
    } catch (err) {
      if (id !== requestId.current) return;
      if (!silent) setError(err instanceof Error ? err.message : 'Не удалось загрузить избранное.');
    } finally {
      if (id === requestId.current && !silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useRefreshOnFocus(() => void load(true));

  const remove = async (product: Product) => {
    if (removingId !== null) return;
    setRemovingId(product.id);
    try {
      await api.delete(`/api/favorites/${product.id}`);
      setItems((prev) => prev.filter((p) => p.id !== product.id));
      haptic('light');
      toast('Убрано из избранного', 'info');
    } catch (err) {
      haptic('error');
      toast(err instanceof Error ? err.message : 'Не удалось убрать товар из избранного.', 'error');
    } finally {
      setRemovingId(null);
    }
  };

  const available = items.filter((p) => p.isPublic);

  return (
    <div className="page page--nested screen">
      <ScreenHeader title="Избранное" subtitle="Сохранённые товары" onBack={back} />
      <div className="content-pad">
        {loading ? (
          <div className="product-grid" aria-busy="true">
            {Array.from({ length: 2 }).map((_, i) => (
              <ProductSkeleton key={i} />
            ))}
          </div>
        ) : error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : available.length === 0 ? (
          <EmptyState
            icon="heart"
            title={items.length > 0 ? 'Товары из избранного недоступны' : 'В избранном пока пусто'}
            text={
              items.length > 0
                ? 'Эти товары уже проданы или скрыты. Загляните в каталог за новыми аккаунтами.'
                : 'Нажимайте на сердце в карточке товара, чтобы сохранить его здесь.'
            }
            action={
              <button type="button" className="btn btn-primary" onClick={() => setTab('home')}>
                В каталог
              </button>
            }
          />
        ) : (
          <>
            {items.length > available.length ? (
              <p className="muted-text" style={{ marginBottom: 12 }}>
                Некоторые товары из избранного уже недоступны и скрыты.
              </p>
            ) : null}
            <div className="product-grid">
              {available.map((p) => (
                <ProductCard
                  key={p.id}
                  product={p}
                  onClick={() => push({ name: 'product', productId: p.id })}
                  action={
                    <button
                      type="button"
                      className="icon-btn icon-btn--on-photo icon-btn--small is-favorite card-fav-btn"
                      aria-label={`Убрать ${p.title} из избранного`}
                      disabled={removingId === p.id}
                      onClick={() => void remove(p)}
                    >
                      <Icon name="heart" size={18} filled />
                    </button>
                  }
                />
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
