import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api, buildQuery } from '../api';
import { Badge, CopyButton, CoverImage, EmptyState, ErrorState, InfoNote, Spinner } from '../components/ui';
import { useApp } from '../context';
import { useRefreshOnFocus } from '../hooks';
import { Icon } from '../icons';
import { haptic } from '../telegram';
import type { AdminProduct, AdminProductDetail } from '../types';
import {
  ACCOUNT_TYPE_LABELS,
  DELIVERY_MODE_LABELS,
  accessStateBadge,
  formatDate,
  formatNumber,
  productPriceSummary,
} from '../utils';

type ProductFilter = 'all' | 'published' | 'hidden' | 'deleted';

const FILTERS: Array<{ value: ProductFilter; label: string }> = [
  { value: 'all', label: 'Все' },
  { value: 'published', label: 'Опубликованные' },
  { value: 'hidden', label: 'Скрытые' },
  { value: 'deleted', label: 'Удалённые' },
];

function hasActiveJob(p: AdminProduct): boolean {
  return !!p.accessJob && (p.accessJob.status === 'pending' || p.accessJob.status === 'processing');
}

function needsCodeForm(p: AdminProduct): boolean {
  if (p.deliveryMode !== 'auto' || p.accessState !== 'empty' || !p.accessJob) return false;
  if (p.accessJob.status === 'done' && p.accessJob.type === 'bind_request') return true;
  if (p.accessJob.status === 'error' && p.accessJob.type === 'bind_confirm') return true;
  return false;
}

function AdminAccessPanel({
  product,
  onUpdated,
  refreshToken,
}: {
  product: AdminProduct;
  onUpdated: (p: AdminProductDetail) => void;
  refreshToken: number;
}) {
  const { toast } = useApp();
  const [code, setCode] = useState('');
  const [cloudPassword, setCloudPassword] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'request' | 'confirm' | null>(null);

  const active = hasActiveJob(product);
  const job = product.accessJob;
  const activeType = active ? job?.type : null;
  const showCodeForm = needsCodeForm(product);
  const stateBadge = accessStateBadge(product.accessState);

  useEffect(() => {
    if (refreshToken > 0) setLocalError(null);
  }, [refreshToken]);

  // Опрос статуса задания, пока программа доступа его выполняет.
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const tick = async () => {
      try {
        const res = await api.get<{ product: AdminProductDetail }>(`/api/admin/products/${product.id}`);
        if (!cancelled) onUpdated(res.product);
      } catch {
        // временная ошибка сети — попробуем на следующем тике
      }
    };
    const timer = setInterval(() => void tick(), 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [active, product.id, onUpdated]);

  const requestCode = async () => {
    if (busy || active) return;
    setBusy('request');
    setLocalError(null);
    try {
      const res = await api.post<{ jobId: number; product: AdminProductDetail }>(`/api/admin/products/${product.id}/access/start`);
      haptic('success');
      onUpdated(res.product);
      toast('Запрос отправлен. Код придёт в Telegram на номер аккаунта.', 'info');
    } catch (err) {
      haptic('error');
      const message = err instanceof Error ? err.message : 'Не удалось запросить код.';
      setLocalError(message);
      toast(message, 'error');
    } finally {
      setBusy(null);
    }
  };

  const confirmCode = async () => {
    if (busy || active) return;
    const cleanCode = code.trim();
    if (!/^\d{4,8}$/.test(cleanCode)) {
      setLocalError('Введите код из Telegram — только цифры, от 4 до 8 знаков.');
      return;
    }
    setBusy('confirm');
    setLocalError(null);
    try {
      const res = await api.post<{ jobId: number; product: AdminProductDetail }>(`/api/admin/products/${product.id}/access/confirm`, {
        code: cleanCode,
        cloudPassword: cloudPassword.trim() || null,
      });
      haptic('success');
      onUpdated(res.product);
      toast('Код отправлен программе доступа. Входим в аккаунт…', 'info');
    } catch (err) {
      haptic('error');
      let message = err instanceof Error ? err.message : 'Не удалось войти в аккаунт.';
      if (err instanceof ApiError && err.fields?.code) message = err.fields.code;
      setLocalError(message);
      toast(message, 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className={`access-panel ${product.accessState === 'ready' ? 'access-panel--ready' : ''}`.trim()} aria-label="Вход в аккаунт">
      <header className="access-panel__head">
        <span className="access-panel__icon">
          <Icon name={product.accessState === 'ready' ? 'check' : product.accessState === 'sold' ? 'lock' : 'key'} size={21} />
        </span>
        <div className="access-panel__title">
          <h3>Вход в аккаунт</h3>
          <p>
            {product.loginPhone ? (
              <>
                Номер: <strong>{product.loginPhone}</strong>
              </>
            ) : (
              'Номер не указан'
            )}
          </p>
        </div>
        <Badge tone={stateBadge.tone}>{stateBadge.label}</Badge>
      </header>

      {localError ? (
        <div className="form-error form-error--block" role="alert">
          <Icon name="alert" size={18} />
          <span>{localError}</span>
        </div>
      ) : null}

      {job?.status === 'error' && job.error && !localError ? (
        <InfoNote tone="danger" icon="alert">
          <strong>Программа доступа сообщила об ошибке:</strong> {job.error}
        </InfoNote>
      ) : null}

      {product.accessState === 'empty' && activeType === 'bind_request' ? (
        <div className="access-progress" role="status">
          <Spinner size={22} />
          <div>
            <strong>Запрашиваем код у Telegram…</strong>
            <p>
              Обычно это занимает несколько секунд. Код придёт на номер {product.loginPhone ?? 'аккаунта'} в чат со служебным аккаунтом
              Telegram.
            </p>
          </div>
        </div>
      ) : null}

      {product.accessState === 'empty' && activeType === 'bind_confirm' ? (
        <div className="access-progress" role="status">
          <Spinner size={22} />
          <div>
            <strong>Входим в аккаунт…</strong>
            <p>Проверяем код{cloudPassword || job?.type === 'bind_confirm' ? ' и облачный пароль' : ''} и сохраняем сессию в зашифрованном виде.</p>
          </div>
        </div>
      ) : null}

      {showCodeForm && !active ? (
        <>
          <div className="access-panel__form">
            <div className="form-field" data-field="access-code">
              <label htmlFor={`access-code-${product.id}`}>Код из Telegram</label>
              <input
                id={`access-code-${product.id}`}
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={8}
                value={code}
                onChange={(e) => {
                  setCode(e.target.value.replace(/\D/g, '').slice(0, 8));
                  if (localError) setLocalError(null);
                }}
                placeholder="12345"
                aria-label="Код из Telegram"
              />
            </div>
            <div className="form-field" data-field="access-cloud">
              <label htmlFor={`access-cloud-${product.id}`}>
                Облачный пароль <span className="label-optional">(если включён)</span>
              </label>
              <input
                id={`access-cloud-${product.id}`}
                type="text"
                autoComplete="off"
                maxLength={256}
                value={cloudPassword}
                onChange={(e) => setCloudPassword(e.target.value)}
                placeholder="Необязательно"
                aria-label="Облачный пароль"
              />
            </div>
          </div>
          <div className="access-panel__actions">
            <button type="button" className="btn btn-primary" onClick={() => void confirmCode()} disabled={busy !== null || code.trim().length < 4}>
              {busy === 'confirm' ? <Spinner size={19} /> : <Icon name="login" size={19} />}
              {busy === 'confirm' ? 'Входим…' : 'Войти'}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => void requestCode()} disabled={busy !== null}>
              {busy === 'request' ? <Spinner size={18} /> : <Icon name="refresh" size={18} />} Запросить код заново
            </button>
          </div>
          <p className="access-panel__hint">
            Код приходит в Telegram на номер {product.loginPhone ?? 'аккаунта'} в чат со служебным аккаунтом (777000). Если у аккаунта включён
            облачный пароль, укажите его — он сохранится и будет автоматически отправлен покупателю вместе с кодом.
          </p>
        </>
      ) : null}

      {product.accessState === 'empty' && !active && !showCodeForm ? (
        <>
          <p className="access-panel__text">
            Вход ещё не привязан. Нажмите «Запросить код» — программа доступа запросит у Telegram код входа для этого номера. Затем введите
            код здесь и нажмите «Войти».
          </p>
          <div className="access-panel__actions">
            <button type="button" className="btn btn-primary" onClick={() => void requestCode()} disabled={busy !== null}>
              {busy === 'request' ? <Spinner size={19} /> : <Icon name="key" size={19} />}
              {busy === 'request' ? 'Отправляем запрос…' : 'Запросить код'}
            </button>
          </div>
        </>
      ) : null}

      {product.accessState === 'ready' ? (
        <InfoNote tone="success" icon="check">
          Вход привязан: сессия сохранена в зашифрованном виде. После подтверждения заказа бот сам отправит покупателю номер аккаунта.
        </InfoNote>
      ) : null}

      {product.accessState === 'reserved' ? (
        <InfoNote tone="warning" icon="clock">
          Покупатель сейчас входит в аккаунт по подтверждённому заказу. Когда он войдёт, программа доступа завершит свою сессию, удалит
          сохранённый вход и товар станет «Продан».
        </InfoNote>
      ) : null}

      {product.accessState === 'sold' ? (
        <InfoNote tone="neutral" icon="lock">
          Аккаунт продан. Сохранённый вход программы доступа удалён, повторная привязка невозможна.
        </InfoNote>
      ) : null}
    </section>
  );
}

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
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [refreshTokens, setRefreshTokens] = useState<Record<number, number>>({});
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
        // «Все» — это все неудалённые товары, включая скрытые и зарезервированные.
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

  const handleUpdated = useCallback(
    (updated: AdminProductDetail) => {
      setItems((prev) => prev.map((p) => (p.id === updated.id ? { ...p, ...updated } : p)));
    },
    [],
  );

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
          (p.loginPhone ?? '').toLowerCase().includes(q) ||
          String(p.id) === q ||
          p.country.toLowerCase().includes(q),
      )
    : items;

  return (
    <section className="admin-section">
      <div className="admin-section-head">
        <div>
          <h2>Товары</h2>
          <p>Каталог, публикация, выдача аккаунтов и привязка входа.</p>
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
            placeholder="Поиск: название, ID, страна или номер аккаунта"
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
              : 'Создайте первый товар: укажите описание, цену, фото и способ выдачи аккаунта.'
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
              const isAuto = product.deliveryMode === 'auto';
              const accessBadge = accessStateBadge(product.accessState);
              const defaultOpen =
                focusProductId === product.id || (isAuto && !isDeleted && (hasActiveJob(product) || needsCodeForm(product)));
              const isOpen = isAuto && !isDeleted && (expanded[product.id] ?? defaultOpen);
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
                        ) : isPublicNow ? (
                          <Badge tone="success">В каталоге</Badge>
                        ) : product.isPublished ? (
                          <Badge tone="warning">Скрыт</Badge>
                        ) : (
                          <Badge tone="muted">Черновик</Badge>
                        )}
                        <Badge tone={isAuto ? 'neutral' : 'muted'} icon={isAuto ? 'key' : 'send'}>
                          {isAuto ? 'Авто: номер и код' : 'Вручную'}
                        </Badge>
                        {isAuto && !isDeleted ? <Badge tone={accessBadge.tone}>{accessBadge.label}</Badge> : null}
                      </div>
                      <p className="admin-product-card__price">{productPriceSummary(product) || 'Цена не указана'}</p>
                      <p className="admin-product-card__meta">
                        В наличии: <strong>{formatNumber(product.stock)}</strong> · Продаж: {formatNumber(product.salesCount)} · Просмотров:{' '}
                        {formatNumber(product.viewsCount)} · {product.country} · {ACCOUNT_TYPE_LABELS[product.accountType]} · {product.regYear}
                      </p>
                      <p className="admin-product-card__meta admin-product-card__meta--muted">
                        {DELIVERY_MODE_LABELS[product.deliveryMode]} · создан {formatDate(product.createdAt)}
                        {product.manualAttachmentPath ? ' · файл для ручной выдачи прикреплён' : ''}
                      </p>
                    </div>
                  </div>

                  {isAuto && !isDeleted && product.accessState === 'empty' && !hasActiveJob(product) && product.isPublished && isPublicNow ? (
                    <InfoNote tone="warning" icon="alert">
                      Вход в аккаунт не привязан. Товар виден в каталоге, но подтвердить заказ автоматически нельзя — привяжите вход или снимите
                      товар с продажи.
                    </InfoNote>
                  ) : null}

                  <div className="admin-product-card__actions">
                    {!isDeleted ? (
                      <>
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => push({ name: 'product-form', productId: product.id })}>
                          <Icon name="edit" size={17} /> Редактировать
                        </button>
                        {isAuto ? (
                          <button
                            type="button"
                            className={`btn btn-sm ${isOpen ? 'btn-primary' : 'btn-secondary'}`}
                            aria-expanded={isOpen}
                            onClick={() => {
                              haptic('light');
                              setExpanded((prev) => ({ ...prev, [product.id]: !isOpen }));
                              setRefreshTokens((prev) => ({ ...prev, [product.id]: (prev[product.id] ?? 0) + 1 }));
                            }}
                          >
                            <Icon name="key" size={17} /> Вход в аккаунт
                            <Icon name={isOpen ? 'chevron-up' : 'chevron-down'} size={16} />
                          </button>
                        ) : null}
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

                  {isOpen ? (
                    <AdminAccessPanel
                      product={product}
                      onUpdated={handleUpdated}
                      refreshToken={refreshTokens[product.id] ?? 0}
                    />
                  ) : null}
                </article>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
