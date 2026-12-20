import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api, buildQuery } from '../api';
import { Badge, CoverImage, EmptyState, ErrorState, Spinner } from '../components/ui';
import { useApp } from '../context';
import { useRefreshOnFocus } from '../hooks';
import { Icon } from '../icons';
import { haptic } from '../telegram';
import type { AdminProduct } from '../types';
import { ACCOUNT_TYPE_LABELS, formatDate, formatNumber, productPriceSummary } from '../utils';

type ProductFilter = 'all' | 'published' | 'hidden' | 'deleted';

const FILTERS: Array<{ value: ProductFilter; label: string }> = [
  { value: 'all', label: 'Все' },
  { value: 'published', label: 'Опубликованные' },
  { value: 'hidden', label: 'Скрытые' },
  { value: 'deleted', label: 'Удалённые' },
];

export function AdminProducts({
  focusProductId,
  onChanged,
}: {
  focusProductId?: number;
  onChanged: () => void | Promise<void>;
}) {
  const { push, toast, confirm } = useApp();
  const [items, setItems] = useState<AdminProduct[]>([]);
  const [filter, setFilter] = useState<ProductFilter>('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const requestId = useRef(0);
  const scrolledRef = useRef<number | null>(null);

  const load = useCallback(
    async (mode: 'initial' | 'silent' | 'manual' = 'silent') => {
      const id = ++requestId.current;
      if (mode === 'initial') {
        setLoading(true);
        setError(null);
      }
      if (mode === 'manual') setRefreshing(true);
      try {
        // «Все» — это все неудалённые товары, включая скрытые.
        const res = await api.get<{ items: AdminProduct[] }>(
          `/api/admin/products${buildQuery({ filter, includeHidden: filter === 'all' ? 1 : undefined })}`,
        );
        if (id !== requestId.current) return;
        setItems(res.items);
        setError(null);
      } catch (err) {
        if (id !== requestId.current) return;
        if (mode !== 'silent') setError(err instanceof Error ? err.message : 'Не удалось загрузить товары.');
      } finally {
        if (id === requestId.current) {
          if (mode === 'initial') setLoading(false);
          if (mode === 'manual') setRefreshing(false);
        }
      }
    },
    [filter],
  );

  useEffect(() => {
    void load('initial');
  }, [load]);

  useRefreshOnFocus(() => void load('silent'));

  useEffect(() => {
    if (focusProductId === undefined || loading || scrolledRef.current === focusProductId) return;
    if (!items.some((p) => p.id === focusProductId)) return;
    scrolledRef.current = focusProductId;
    const timer = setTimeout(() => {
      document.querySelector(`[data-product-id="${focusProductId}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 120);
    return () => clearTimeout(timer);
  }, [focusProductId, loading, items]);

  const runAction = async (product: AdminProduct, action: 'publish' | 'hide' | 'delete' | 'restore') => {
    if (busy) return;
    if (action === 'delete') {
      const ok = await confirm({
        title: 'Удалить товар?',
        message: `«${product.title}» будет скрыт из каталога и перемещён в «Удалённые». Восстановить можно в любой момент.`,
        confirmText: 'Удалить',
        cancelText: 'Отмена',
        tone: 'danger',
      });
      if (!ok) return;
    }
    setBusy(`${action}:${product.id}`);
    try {
      if (action === 'publish') {
        if (!product.isAvailable) await api.post(`/api/admin/products/${product.id}/toggle-availability`);
        if (!product.isPublished) await api.post(`/api/admin/products/${product.id}/publish`);
        toast('Товар опубликован', 'success');
      } else if (action === 'hide') {
        await api.post(`/api/admin/products/${product.id}/toggle-availability`);
        toast('Товар снят с продажи', 'success');
      } else if (action === 'delete') {
        await api.delete(`/api/admin/products/${product.id}`);
        toast('Товар удалён', 'success');
      } else {
        await api.post(`/api/admin/products/${product.id}/restore`);
        toast('Товар восстановлен', 'success');
      }
      haptic('success');
      await load('silent');
      await onChanged();
    } catch (err) {
      haptic('error');
      toast(err instanceof Error ? err.message : 'Не удалось выполнить действие.', 'error');
      await load('silent');
    } finally {
      setBusy(null);
    }
  };

  const q = search.trim().toLowerCase();
  const visible = q
    ? items.filter(
        (p) =>
          p.title.toLowerCase().includes(q) ||
          String(p.id) === q ||
          p.country.toLowerCase().includes(q),
      )
    : items;

  return (
    <section className="admin-section">
      <div className="admin-section-head">
        <div>
          <h2>Товары</h2>
          <p>Каталог, публикация и наличие товаров.</p>
        </div>
        <div className="admin-section-head__actions">
          <button type="button" className="btn btn-primary btn-sm" onClick={() => push({ name: 'product-form' })}>
            <Icon name="plus" size={18} /> Добавить товар
          </button>
          <button type="button" className="icon-btn" aria-label="Обновить товары" disabled={refreshing} onClick={() => void load('manual')}>
            {refreshing ? <Spinner size={20} /> : <Icon name="refresh" size={20} />}
          </button>
        </div>
      </div>

      <div className="admin-filters card">
        <div className="search-field search-field--admin">
          <Icon name="search" size={18} />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Поиск: название, ID или страна"
            aria-label="Поиск по товарам"
          />
          {search ? (
            <button type="button" className="search-clear" aria-label="Очистить поиск" onClick={() => setSearch('')}>
              <Icon name="x" size={16} />
            </button>
          ) : null}
        </div>
        <div className="chip-row chip-row--scroll" role="group" aria-label="Фильтр товаров">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              className={`chip ${filter === f.value ? 'is-active' : ''}`}
              aria-pressed={filter === f.value}
              onClick={() => setFilter(f.value)}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="stack">
          {Array.from({ length: 3 }).map((_, i) => (
            <div className="admin-product-card" key={i} aria-hidden="true">
              <div className="skeleton" style={{ width: 76, height: 76, borderRadius: 14 }} />
              <div style={{ flex: 1 }}>
                <div className="skeleton skeleton--line" style={{ width: '62%', height: 20 }} />
                <div className="skeleton skeleton--line" style={{ width: '40%', marginTop: 10 }} />
                <div className="skeleton skeleton--line" style={{ width: '50%', marginTop: 8 }} />
              </div>
            </div>
          ))}
        </div>
      ) : error && items.length === 0 ? (
        <ErrorState message={error} onRetry={() => void load('initial')} />
      ) : visible.length === 0 ? (
        <EmptyState
          icon="bag"
          title={q ? 'Ничего не найдено' : filter === 'deleted' ? 'Удалённых товаров нет' : filter === 'hidden' ? 'Скрытых товаров нет' : 'Товаров пока нет'}
          text={
            q
              ? 'Попробуйте изменить запрос или сбросить фильтр.'
              : 'Создайте первый товар: укажите название, описание, цену, фото и наличие.'
          }
          action={
            q || filter !== 'all' ? (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setSearch('');
                  setFilter('all');
                }}
              >
                Показать все товары
              </button>
            ) : (
              <button type="button" className="btn btn-primary" onClick={() => push({ name: 'product-form' })}>
                <Icon name="plus" size={18} /> Добавить товар
              </button>
            )
          }
        />
      ) : (
        <>
          <p className="admin-list-note">
            Показано товаров: <strong>{visible.length}</strong>
          </p>
          <div className="stack">
            {visible.map((product) => {
              const isDeleted = product.isDeleted;
              const isPublicNow = product.isPublished && product.isAvailable && product.stock > 0;
              const busyHide = busy === `hide:${product.id}`;
              const busyPublish = busy === `publish:${product.id}`;
              const busyDelete = busy === `delete:${product.id}`;
              const busyRestore = busy === `restore:${product.id}`;

              return (
                <article className={`admin-product-card ${isDeleted ? 'is-deleted' : ''}`.trim()} key={product.id} data-product-id={product.id}>
                  <div className="admin-product-card__top">
                    <CoverImage src={product.imageUrl} alt={product.title} className="admin-product-card__img" />
                    <div className="admin-product-card__info">
                      <div className="admin-product-card__title-row">
                        <h3>{product.title}</h3>
                        <span className="admin-product-card__id">#{product.id}</span>
                      </div>
                      <div className="admin-product-card__badges">
                        {isDeleted ? (
                          <Badge tone="danger">Удалён</Badge>
                        ) : product.stock <= 0 ? (
                          <Badge tone="warning">Нет в наличии</Badge>
                        ) : isPublicNow ? (
                          <Badge tone="success">В каталоге</Badge>
                        ) : product.isPublished ? (
                          <Badge tone="warning">Скрыт</Badge>
                        ) : (
                          <Badge tone="muted">Черновик</Badge>
                        )}
                      </div>
                      <p className="admin-product-card__price">{productPriceSummary(product) || 'Цена не указана'}</p>
                      <p className="admin-product-card__meta">
                        В наличии: <strong>{formatNumber(product.stock)}</strong> · Продаж: {formatNumber(product.salesCount)} · Просмотров:{' '}
                        {formatNumber(product.viewsCount)} · {product.country} · {ACCOUNT_TYPE_LABELS[product.accountType]} · {product.regYear}
                      </p>
                      <p className="admin-product-card__meta admin-product-card__meta--muted">Создан {formatDate(product.createdAt)}</p>
                    </div>
                  </div>

                  <div className="admin-product-card__actions">
                    {!isDeleted ? (
                      <>
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => push({ name: 'product-form', productId: product.id })}>
                          <Icon name="edit" size={17} /> Редактировать
                        </button>
                        {isPublicNow ? (
                          <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => void runAction(product, 'hide')}>
                            {busyHide ? <Spinner size={16} /> : <Icon name="eye-off" size={17} />} Снять с продажи
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            disabled={!!busy || product.stock <= 0}
                            title={product.stock <= 0 ? 'Укажите остаток больше 0 в редактировании товара' : undefined}
                            onClick={() => void runAction(product, 'publish')}
                          >
                            {busyPublish ? <Spinner size={16} /> : <Icon name="eye" size={17} />} Опубликовать
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm btn-ghost--danger"
                          disabled={!!busy}
                          onClick={() => void runAction(product, 'delete')}
                        >
                          {busyDelete ? <Spinner size={16} /> : <Icon name="trash" size={17} />} Удалить
                        </button>
                      </>
                    ) : (
                      <>
                        <button type="button" className="btn btn-secondary btn-sm" disabled={!!busy} onClick={() => void runAction(product, 'restore')}>
                          {busyRestore ? <Spinner size={16} /> : <Icon name="refresh" size={17} />} Восстановить
                        </button>
                        <span className="muted-text">Удалён {formatDate(product.deletedAt)}</span>
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
