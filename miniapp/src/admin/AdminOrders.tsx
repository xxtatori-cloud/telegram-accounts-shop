import { useCallback, useEffect, useRef, useState } from 'react';
import { api, buildQuery, downloadOrdersCsv } from '../api';
import { Badge, EmptyState, ErrorState, Spinner } from '../components/ui';
import { useApp } from '../context';
import { useDebounced, useRefreshOnFocus } from '../hooks';
import { Icon } from '../icons';
import type { AdminOrder, OrderStatus, PaymentMethod } from '../types';
import { PAYMENT_LABELS, adminStatusBadge, buyerName, formatDate, orderPriceShort } from '../utils';
import { AdminOrderSheet, openBuyerChat, useOrderActions } from './orderHelpers';

type StatusFilter = 'all' | OrderStatus;
type PaymentFilter = 'all' | PaymentMethod;

const STATUS_FILTERS: Array<{ value: StatusFilter; label: string }> = [
  { value: 'all', label: 'Все' },
  { value: 'pending', label: 'Ожидают' },
  { value: 'confirmed', label: 'Подтверждённые' },
  { value: 'rejected', label: 'Отклонённые' },
  { value: 'cancelled', label: 'Отменённые' },
];

export function AdminOrders({ onChanged }: { onChanged: () => void | Promise<void> }) {
  const { toast, push } = useApp();
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<StatusFilter>('all');
  const [payment, setPayment] = useState<PaymentFilter>('all');
  const [query, setQuery] = useState('');
  const [exporting, setExporting] = useState(false);
  const [viewOrder, setViewOrder] = useState<AdminOrder | null>(null);
  const debouncedQuery = useDebounced(query, 350);
  const requestId = useRef(0);

  const load = useCallback(
    async (mode: 'initial' | 'silent' | 'manual' = 'silent') => {
      const id = ++requestId.current;
      if (mode === 'initial') {
        setLoading(true);
        setError(null);
      }
      if (mode === 'manual') setRefreshing(true);
      try {
        const qs = buildQuery({
          status: status === 'all' ? undefined : status,
          paymentMethod: payment === 'all' ? undefined : payment,
          query: debouncedQuery.trim() || undefined,
        });
        const res = await api.get<{ items: AdminOrder[] }>(`/api/admin/orders${qs}`);
        if (id !== requestId.current) return;
        setOrders(res.items);
        setError(null);
      } catch (err) {
        if (id !== requestId.current) return;
        if (mode !== 'silent') setError(err instanceof Error ? err.message : 'Не удалось загрузить заказы.');
      } finally {
        if (id === requestId.current) {
          if (mode === 'initial') setLoading(false);
          if (mode === 'manual') setRefreshing(false);
        }
      }
    },
    [status, payment, debouncedQuery],
  );

  useEffect(() => {
    void load('initial');
  }, [load]);

  useRefreshOnFocus(() => void load('silent'));

  const reload = useCallback(async () => {
    await load('silent');
    await onChanged();
  }, [load, onChanged]);

  const actions = useOrderActions(reload);
  const { busy } = actions;

  const handleSheetChanged = useCallback(async () => {
    if (viewOrder) {
      try {
        const res = await api.get<{ order: AdminOrder }>(`/api/admin/orders/${viewOrder.id}`);
        setViewOrder(res.order);
      } catch {
        // игнорируем — список обновится ниже
      }
    }
    await reload();
  }, [viewOrder, reload]);

  const liveView = viewOrder ? orders.find((o) => o.id === viewOrder.id) ?? viewOrder : null;

  const exportCsv = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      await downloadOrdersCsv(
        buildQuery({
          status: status === 'all' ? undefined : status,
          paymentMethod: payment === 'all' ? undefined : payment,
          query: debouncedQuery.trim() || undefined,
        }),
      );
      toast('Файл CSV скачан', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Не удалось выгрузить заказы.', 'error');
    } finally {
      setExporting(false);
    }
  };

  const hasFilters = status !== 'all' || payment !== 'all' || query.trim() !== '';

  return (
    <section className="admin-section">
      <div className="admin-section-head">
        <div>
          <h2>Заказы</h2>
          <p>Все запросы покупателей: статусы, оплата и заметки.</p>
        </div>
        <div className="admin-section-head__actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void exportCsv()} disabled={exporting}>
            {exporting ? <Spinner size={16} /> : <Icon name="download" size={16} />} Экспорт CSV
          </button>
          <button type="button" className="icon-btn" aria-label="Обновить заказы" disabled={refreshing} onClick={() => void load('manual')}>
            {refreshing ? <Spinner size={20} /> : <Icon name="refresh" size={20} />}
          </button>
        </div>
      </div>

      <div className="admin-filters card">
        <div className="search-field search-field--admin">
          <Icon name="search" size={18} />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск: username, ID покупателя или товар"
            aria-label="Поиск по заказам"
          />
          {query ? (
            <button type="button" className="search-clear" aria-label="Очистить поиск" onClick={() => setQuery('')}>
              <Icon name="x" size={16} />
            </button>
          ) : null}
        </div>
        <div className="chip-row chip-row--scroll" role="group" aria-label="Фильтр по статусу">
          {STATUS_FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              className={`chip ${status === f.value ? 'is-active' : ''}`}
              aria-pressed={status === f.value}
              onClick={() => setStatus(f.value)}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="chip-row" role="group" aria-label="Фильтр по способу оплаты">
          {(['all', 'card', 'stars'] as PaymentFilter[]).map((p) => (
            <button
              key={p}
              type="button"
              className={`chip ${payment === p ? 'is-active' : ''}`}
              aria-pressed={payment === p}
              onClick={() => setPayment(p)}
            >
              {p === 'all' ? 'Любая оплата' : PAYMENT_LABELS[p]}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="admin-table-skeleton" aria-hidden="true">
          {Array.from({ length: 5 }).map((_, i) => (
            <div className="skeleton skeleton--line" key={i} style={{ height: 46, width: '100%' }} />
          ))}
        </div>
      ) : error && orders.length === 0 ? (
        <ErrorState message={error} onRetry={() => void load('initial')} />
      ) : orders.length === 0 ? (
        <EmptyState
          icon="bag"
          title={hasFilters ? 'Ничего не найдено' : 'Заказов пока нет'}
          text={hasFilters ? 'Попробуйте изменить фильтры или поисковый запрос.' : 'Заказы появятся здесь, когда покупатели начнут отправлять запросы на покупку.'}
          action={
            hasFilters ? (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setStatus('all');
                  setPayment('all');
                  setQuery('');
                }}
              >
                Сбросить фильтры
              </button>
            ) : (
              <button type="button" className="btn btn-secondary" onClick={() => push({ name: 'admin', section: 'products' })}>
                К товарам
              </button>
            )
          }
        />
      ) : (
        <>
          <p className="admin-list-note">
            Найдено заказов: <strong>{orders.length}</strong>
            {orders.length >= 200 ? ' (показаны последние 200)' : ''}
          </p>
          <div className="admin-table-wrap card">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Заказ</th>
                  <th>Покупатель</th>
                  <th>Товар</th>
                  <th>Сумма</th>
                  <th>Статус</th>
                  <th>Создан</th>
                  <th aria-label="Действия" />
                </tr>
              </thead>
              <tbody>
                {orders.map((order) => {
                  const badge = adminStatusBadge(order);
                  const isConfirmBusy = busy === `confirm:${order.id}`;
                  return (
                    <tr key={order.id} className="admin-table__row" onClick={() => setViewOrder(order)}>
                      <td>
                        <strong>№{order.id}</strong>
                      </td>
                      <td>
                        <strong>{buyerName(order.buyer)}</strong>
                        <small>
                          {order.buyer.username ? `@${order.buyer.username} · ` : ''}ID {order.buyer.telegramId}
                        </small>
                      </td>
                      <td>
                        <strong>{order.productTitle}</strong>
                        <small>
                          {order.deliveryMode === 'auto' ? 'Авто: номер и код' : 'Вручную'} · {order.priceRub !== null ? `${order.priceRub} ₽` : ''}
                          {order.priceRub !== null && order.priceStars !== null ? ' / ' : ''}
                          {order.priceStars !== null ? `${order.priceStars} Stars` : ''}
                        </small>
                      </td>
                      <td>
                        <strong>{orderPriceShort(order)}</strong>
                        <small>{PAYMENT_LABELS[order.paymentMethod]}</small>
                      </td>
                      <td>
                        <Badge tone={badge.tone}>{badge.label}</Badge>
                        {order.note ? (
                          <small className="admin-table__note">
                            <Icon name="note" size={13} /> Есть заметка
                          </small>
                        ) : null}
                      </td>
                      <td>
                        <span className="admin-table__date">{formatDate(order.createdAt)}</span>
                      </td>
                      <td>
                        <div className="admin-table__actions" onClick={(e) => e.stopPropagation()}>
                          {order.status === 'pending' && order.canConfirm ? (
                            <button
                              type="button"
                              className="icon-btn icon-btn--small icon-btn--accent"
                              aria-label={`Подтвердить покупку №${order.id}`}
                              title="Подтвердить покупку"
                              disabled={!!busy}
                              onClick={() => void actions.confirmOrder(order)}
                            >
                              {isConfirmBusy ? <Spinner size={17} /> : <Icon name="check" size={18} />}
                            </button>
                          ) : null}
                          {order.writeBuyerUrl ? (
                            <button
                              type="button"
                              className="icon-btn icon-btn--small"
                              aria-label={`Написать покупателю по заказу №${order.id}`}
                              title="Написать покупателю"
                              onClick={() => void openBuyerChat(order, toast)}
                            >
                              <Icon name="send" size={17} />
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className="icon-btn icon-btn--small"
                            aria-label={`Открыть заказ №${order.id}`}
                            title="Открыть заказ"
                            onClick={() => setViewOrder(order)}
                          >
                            <Icon name="eye" size={18} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      <AdminOrderSheet order={liveView} onClose={() => setViewOrder(null)} onChanged={handleSheetChanged} />
    </section>
  );
}
