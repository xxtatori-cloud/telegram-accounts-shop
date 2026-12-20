import { useCallback, useEffect, useRef, useState } from 'react';
import { api, buildQuery } from '../api';
import { EmptyState, ErrorState, ProductCard, ProductSkeleton, Segmented, Spinner } from '../components/ui';
import { useApp } from '../context';
import { useDebounced } from '../hooks';
import { Icon } from '../icons';
import type { Product } from '../types';
import { COUNTRY_OPTIONS, plural } from '../utils';

type Tri = 'any' | 'yes' | 'no';
type Sort = 'new' | 'price_asc' | 'price_desc' | 'sales';

interface Filters {
  country: string;
  accountType: 'any' | 'new' | 'old';
  premium: Tri;
  spamBlock: Tri;
  sort: Sort;
}

const DEFAULT_FILTERS: Filters = { country: '', accountType: 'any', premium: 'any', spamBlock: 'any', sort: 'new' };
const PAGE_SIZE = 24;

export function SearchScreen() {
  const { push } = useApp();
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebounced(query, 300);
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [panelOpen, setPanelOpen] = useState(false);
  const [items, setItems] = useState<Product[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  const activeCount =
    (filters.country.trim() ? 1 : 0) +
    (filters.accountType !== 'any' ? 1 : 0) +
    (filters.premium !== 'any' ? 1 : 0) +
    (filters.spamBlock !== 'any' ? 1 : 0) +
    (filters.sort !== 'new' ? 1 : 0);

  const buildParams = (f: Filters, q: string, offset: number) =>
    buildQuery({
      query: q.trim(),
      country: f.country.trim(),
      accountType: f.accountType === 'any' ? undefined : f.accountType,
      premium: f.premium === 'any' ? undefined : f.premium === 'yes' ? 1 : 0,
      spamBlock: f.spamBlock === 'any' ? undefined : f.spamBlock === 'yes' ? 1 : 0,
      sort: f.sort,
      limit: PAGE_SIZE,
      offset,
    });

  const load = useCallback(
    async (f: Filters, q: string, mode: 'initial' | 'more') => {
      const id = ++requestId.current;
      if (mode === 'initial') {
        setLoading(true);
        setError(null);
      } else {
        setLoadingMore(true);
      }
      try {
        const offset = mode === 'more' ? items.length : 0;
        const res = await api.get<{ items: Product[]; total: number }>(`/api/products${buildParams(f, q, offset)}`);
        if (id !== requestId.current) return;
        if (mode === 'more') setItems((prev) => [...prev, ...res.items]);
        else setItems(res.items);
        setTotal(res.total);
      } catch (err) {
        if (id !== requestId.current) return;
        if (mode === 'initial') setError(err instanceof Error ? err.message : 'Не удалось выполнить поиск.');
      } finally {
        if (id === requestId.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items.length],
  );

  useEffect(() => {
    void load(filters, debouncedQuery, 'initial');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, debouncedQuery]);

  const update = <K extends keyof Filters>(key: K, value: Filters[K]) => setFilters((prev) => ({ ...prev, [key]: value }));
  const resetFilters = () => setFilters(DEFAULT_FILTERS);
  const resetAll = () => {
    setQuery('');
    setFilters(DEFAULT_FILTERS);
  };

  return (
    <div className="page tab-page screen">
      <div className="page-heading">
        <p className="eyebrow">Каталог</p>
        <h1>Поиск</h1>
        <p className="page-heading__lead">Живой поиск по названию и описанию аккаунта.</p>
      </div>

      <div className="search-row">
        <div className="search-field">
          <Icon name="search" size={20} />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Например, Россия Новорег"
            aria-label="Поиск по товарам"
            autoComplete="off"
            enterKeyHint="search"
          />
          {query ? (
            <button type="button" className="search-field__clear" aria-label="Очистить поиск" onClick={() => setQuery('')}>
              <Icon name="x" size={17} />
            </button>
          ) : null}
        </div>
        <button
          type="button"
          className={`filter-toggle ${panelOpen ? 'is-active' : ''}`}
          aria-label="Фильтры"
          aria-expanded={panelOpen}
          onClick={() => setPanelOpen((v) => !v)}
        >
          <Icon name="filter" size={20} />
          {activeCount > 0 ? <span className="filter-toggle__count">{activeCount}</span> : null}
        </button>
      </div>

      {panelOpen ? (
        <section className="filter-panel" aria-label="Фильтры поиска">
          <div className="form-field">
            <label htmlFor="search-country">Страна</label>
            <input
              id="search-country"
              type="text"
              list="country-list"
              value={filters.country}
              onChange={(e) => update('country', e.target.value)}
              placeholder="Любая страна"
              autoComplete="off"
            />
            <datalist id="country-list">
              {COUNTRY_OPTIONS.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>
          <div className="form-field">
            <span className="form-label">Тип аккаунта</span>
            <Segmented
              ariaLabel="Тип аккаунта"
              value={filters.accountType}
              onChange={(v) => update('accountType', v)}
              options={[
                { value: 'any', label: 'Любой' },
                { value: 'new', label: 'Новорег' },
                { value: 'old', label: 'Старорег' },
              ]}
            />
          </div>
          <div className="filter-grid">
            <div className="form-field">
              <span className="form-label">Telegram Premium</span>
              <Segmented
                ariaLabel="Telegram Premium"
                value={filters.premium}
                onChange={(v) => update('premium', v)}
                options={[
                  { value: 'any', label: 'Любой' },
                  { value: 'yes', label: 'Есть' },
                  { value: 'no', label: 'Нет' },
                ]}
              />
            </div>
            <div className="form-field">
              <span className="form-label">Спам-блок</span>
              <Segmented
                ariaLabel="Спам-блок"
                value={filters.spamBlock}
                onChange={(v) => update('spamBlock', v)}
                options={[
                  { value: 'any', label: 'Любой' },
                  { value: 'yes', label: 'Есть' },
                  { value: 'no', label: 'Нет' },
                ]}
              />
            </div>
          </div>
          <div className="form-field">
            <label htmlFor="search-sort">Сортировка</label>
            <div className="select-wrap">
              <select id="search-sort" value={filters.sort} onChange={(e) => update('sort', e.target.value as Sort)}>
                <option value="new">Сначала новые</option>
                <option value="price_asc">Сначала дешевле</option>
                <option value="price_desc">Сначала дороже</option>
                <option value="sales">Больше продаж</option>
              </select>
              <Icon name="chevron-down" size={18} />
            </div>
          </div>
          <div className="filter-panel__footer">
            <button type="button" className="btn btn-ghost btn-sm" onClick={resetFilters} disabled={activeCount === 0}>
              Сбросить фильтры
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPanelOpen(false)}>
              Готово
            </button>
          </div>
        </section>
      ) : null}

      {!loading && !error ? (
        <div className="section-heading">
          <h2>Результаты</h2>
          <span className="section-heading__meta">
            {total} {plural(total, 'товар', 'товара', 'товаров')}
          </span>
        </div>
      ) : null}

      {loading ? (
        <div className="product-grid" aria-busy="true">
          {Array.from({ length: 4 }).map((_, i) => (
            <ProductSkeleton key={i} />
          ))}
        </div>
      ) : error ? (
        <ErrorState message={error} onRetry={() => void load(filters, debouncedQuery, 'initial')} />
      ) : items.length === 0 ? (
        <EmptyState
          icon="search"
          title="Ничего не найдено"
          text="Попробуйте изменить запрос или сбросить фильтры."
          action={
            <button type="button" className="btn btn-secondary" onClick={resetAll}>
              Сбросить фильтры
            </button>
          }
        />
      ) : (
        <>
          <div className="product-grid">
            {items.map((p) => (
              <ProductCard key={p.id} product={p} onClick={() => push({ name: 'product', productId: p.id })} />
            ))}
          </div>
          {items.length < total ? (
            <div className="load-more">
              <button type="button" className="btn btn-secondary" disabled={loadingMore} onClick={() => void load(filters, debouncedQuery, 'more')}>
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
