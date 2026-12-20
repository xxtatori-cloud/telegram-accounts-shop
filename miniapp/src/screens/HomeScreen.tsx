import { useCallback, useEffect, useRef, useState } from 'react';
import { api, buildQuery } from '../api';
import { useApp } from '../context';
import { useRefreshOnFocus } from '../hooks';
import { Icon } from '../icons';
import type { Product } from '../types';
import { plural } from '../utils';
import { Chip, EmptyState, ErrorState, ProductCard, ProductSkeleton, Spinner } from '../components/ui';

type HomeFilter = 'all' | 'premium' | 'noSpam' | 'new' | 'old';

const FILTERS: Array<{ key: HomeFilter; label: string }> = [
  { key: 'all', label: 'Все' },
  { key: 'premium', label: 'Premium' },
  { key: 'noSpam', label: 'Без спам-блока' },
  { key: 'new', label: 'Новорег' },
  { key: 'old', label: 'Старорег' },
];

const PAGE_SIZE = 24;

export function HomeScreen() {
  const { shop, push, setTab, isAdmin } = useApp();
  const [filter, setFilter] = useState<HomeFilter>('all');
  const [items, setItems] = useState<Product[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  const queryFor = (f: HomeFilter, offset: number): string =>
    buildQuery({
      premium: f === 'premium' ? 1 : undefined,
      spamBlock: f === 'noSpam' ? 0 : undefined,
      accountType: f === 'new' ? 'new' : f === 'old' ? 'old' : undefined,
      sort: 'new',
      limit: PAGE_SIZE,
      offset,
    });

  const load = useCallback(
    async (f: HomeFilter, mode: 'initial' | 'refresh' | 'more') => {
      const id = ++requestId.current;
      if (mode === 'initial') setLoading(true);
      if (mode === 'refresh') setRefreshing(true);
      if (mode === 'more') setLoadingMore(true);
      if (mode !== 'more') setError(null);
      try {
        const offset = mode === 'more' ? items.length : 0;
        const res = await api.get<{ items: Product[]; total: number }>(`/api/products${queryFor(f, offset)}`);
        if (id !== requestId.current) return;
        if (mode === 'more') setItems((prev) => [...prev, ...res.items]);
        else setItems(res.items);
        setTotal(res.total);
      } catch (err) {
        if (id !== requestId.current) return;
        if (mode !== 'more') setError(err instanceof Error ? err.message : 'Не удалось загрузить каталог.');
      } finally {
        if (id === requestId.current) {
          setLoading(false);
          setRefreshing(false);
          setLoadingMore(false);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items.length],
  );

  useEffect(() => {
    void load(filter, 'initial');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  useRefreshOnFocus(() => {
    void load(filter, 'refresh');
  });

  const openProduct = (id: number) => push({ name: 'product', productId: id });

  return (
    <div className="page tab-page screen">
      <div className="home-head">
        <div className="home-head__top">
          <div>
            <p className="eyebrow">Telegram-магазин</p>
            <h1 className="brand-title">{shop.shopName}</h1>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Обновить каталог"
            onClick={() => void load(filter, 'refresh')}
            disabled={refreshing}
          >
            {refreshing ? <Spinner size={20} /> : <Icon name="refresh" size={20} />}
          </button>
        </div>
        {shop.welcomeText ? <p className="home-head__lead">{shop.welcomeText}</p> : null}
      </div>

      <button type="button" className="search-shortcut" onClick={() => setTab('search')}>
        <Icon name="search" size={20} />
        <span>Найти аккаунт по названию или описанию</span>
        {isAdmin ? <span className="search-shortcut__hint">Поиск</span> : null}
      </button>

      <div className="chips-row" role="group" aria-label="Подборки">
        {FILTERS.map((f) => (
          <Chip key={f.key} active={filter === f.key} onClick={() => setFilter(f.key)}>
            {f.label}
          </Chip>
        ))}
      </div>

      <div className="section-heading">
        <h2>Каталог</h2>
        {!loading && !error ? (
          <span className="section-heading__meta">
            {total} {plural(total, 'товар', 'товара', 'товаров')}
          </span>
        ) : null}
      </div>

      {loading ? (
        <div className="product-grid" aria-busy="true">
          {Array.from({ length: 4 }).map((_, i) => (
            <ProductSkeleton key={i} />
          ))}
        </div>
      ) : error ? (
        <ErrorState message={error} onRetry={() => void load(filter, 'initial')} />
      ) : items.length === 0 ? (
        <EmptyState
          icon="package"
          title={filter === 'all' ? 'Пока нет товаров' : 'В этой подборке пусто'}
          text={filter === 'all' ? 'Загляните позже или обновите каталог.' : 'Попробуйте выбрать другую подборку.'}
          action={
            filter === 'all' ? (
              <button type="button" className="btn btn-secondary" onClick={() => void load(filter, 'refresh')}>
                <Icon name="refresh" size={18} /> Обновить
              </button>
            ) : (
              <button type="button" className="btn btn-secondary" onClick={() => setFilter('all')}>
                Показать все
              </button>
            )
          }
        />
      ) : (
        <>
          <div className="product-grid">
            {items.map((p) => (
              <ProductCard key={p.id} product={p} onClick={() => openProduct(p.id)} />
            ))}
          </div>
          {items.length < total ? (
            <div className="load-more">
              <button type="button" className="btn btn-secondary" disabled={loadingMore} onClick={() => void load(filter, 'more')}>
                {loadingMore ? <Spinner size={18} /> : null}
                Показать ещё
              </button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
