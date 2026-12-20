import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Badge, EmptyState, ErrorState, InfoNote, Spinner } from '../components/ui';
import { useApp } from '../context';
import { useRefreshOnFocus } from '../hooks';
import { Icon } from '../icons';
import type { AdminOrder, PaymentsSummary } from '../types';
import { PAYMENT_LABELS, buyerName, formatDate, formatNumber, formatRub, orderPriceShort, plural, statusMoneyLabel } from '../utils';
import { AdminOrderSheet, RejectSheet, openBuyerChat, useOrderActions } from './orderHelpers';

export function AdminPayments({ onChanged }: { onChanged: () => void | Promise<void> }) {
  const { toast } = useApp();
  const [summary, setSummary] = useState<PaymentsSummary | null>(null);
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewOrder, setViewOrder] = useState<AdminOrder | null>(null);
  const [rejecting, setRejecting] = useState<AdminOrder | null>(null);
  const requestId = useRef(0);

  const load = useCallback(async (mode: 'initial' | 'silent' | 'manual' = 'silent') => {
    const id = ++requestId.current;
    if (mode === 'initial') {
      setLoading(true);
      setError(null);
    }
    if (mode === 'manual') setRefreshing(true);
    try {
      const res = await api.get<PaymentsSummary>('/api/admin/payments');
      if (id !== requestId.current) return;
      setSummary(res);
      setOrders(res.pendingOrders);
      setError(null);
    } catch (err) {
      if (id !== requestId.current) return;
      if (mode !== 'silent') setError(err instanceof Error ? err.message : 'Не удалось загрузить сводку платежей.');
    } finally {
      if (id === requestId.current) {
        if (mode === 'initial') setLoading(false);
        if (mode === 'manual') setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void load('initial');
  }, [load]);

  useRefreshOnFocus(() => void load('silent'));

  useEffect(() => {
    const timer = setInterval(() => void load('silent'), 12000);
    return () => clearInterval(timer);
  }, [load]);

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
        // список обновится ниже
      }
    }
    await reload();
  }, [viewOrder, reload]);

  const liveView = viewOrder ? orders.find((o) => o.id === viewOrder.id) ?? viewOrder : null;
  const liveReject = rejecting ? orders.find((o) => o.id === rejecting.id) ?? rejecting : null;

  return (
    <section className="admin-section">
      <div className="admin-section-head">
        <div>
          <h2>Платежи</h2>
          <p>Сводка по способам оплаты и заказам, ожидающим подтверждения.</p>
        </div>
        <button type="button" className="icon-btn" aria-label="Обновить платежи" disabled={refreshing} onClick={() => void load('manual')}>
          {refreshing ? <Spinner size={20} /> : <Icon name="refresh" size={20} />}
        </button>
      </div>

      <InfoNote tone="neutral" icon="lock">
        Бот не принимает платежи, не списывает деньги автоматически и не выводит средства. Оплата проходит в личном чате с продавцом, а
        здесь собрана только сводка по заказам.
      </InfoNote>

      {loading ? (
        <div className="payments-grid">
          {Array.from({ length: 2 }).map((_, i) => (
            <div className="skeleton" style={{ height: 280, borderRadius: 20 }} key={i} />
          ))}
        </div>
      ) : error && !summary ? (
        <ErrorState message={error} onRetry={() => void load('initial')} />
      ) : summary ? (
        <>
          <div className="payments-grid">
            {summary.methods.map((m) => (
              <article className="card payment-card" key={m.method}>
                <header className="payment-card__head">
                  <span className="payment-card__icon">
                    <Icon name={m.method === 'card' ? 'card' : 'star'} size={22} />
                  </span>
                  <div>
                    <h3>{m.label || PAYMENT_LABELS[m.method]}</h3>
                    <p>
                      {formatNumber(m.total.count)} {plural(m.total.count, 'заказ', 'заказа', 'заказов')}
                    </p>
                  </div>
                </header>
                <p className="payment-card__total">
                  {m.method === 'card' ? formatRub(m.total.rub) : `${formatNumber(m.total.stars)} Stars`}
                </p>
                <dl className="payment-rows">
                  <div>
                    <dt>Ожидают подтверждения</dt>
                    <dd className={m.pending.count > 0 ? 'is-pending' : ''}>{statusMoneyLabel(m.method, m.pending)}</dd>
                  </div>
                  <div>
                    <dt>Подтверждены</dt>
                    <dd>{statusMoneyLabel(m.method, m.statuses.confirmed)}</dd>
                  </div>
                  <div>
                    <dt>Отклонены</dt>
                    <dd>{statusMoneyLabel(m.method, m.statuses.rejected)}</dd>
                  </div>
                  <div>
                    <dt>Отменены покупателем</dt>
                    <dd>{statusMoneyLabel(m.method, m.statuses.cancelled)}</dd>
                  </div>
                </dl>
              </article>
            ))}
          </div>

          <div className="admin-subsection">
            <div className="admin-subsection__head">
              <h3>
                Ожидают подтверждения <span className="admin-count">{orders.length}</span>
              </h3>
              <p>Подтвердите оплату или отклоните запрос — покупатель сразу получит уведомление в боте.</p>
            </div>

            {orders.length === 0 ? (
              <EmptyState
                icon="check"
                title="Все заказы обработаны"
                text="Новые запросы на покупку появятся здесь, а бот пришлёт уведомление обоим администраторам."
              />
            ) : (
              <div className="stack stack--tight">
                {orders.map((order) => {
                  const isConfirmBusy = busy === `confirm:${order.id}`;
                  return (
                    <article className="pending-row card" key={order.id}>
                      <div className="pending-row__main">
                        <div className="pending-row__title">
                          <span className="admin-order-card__num">№{order.id} · {formatDate(order.createdAt)}</span>
                          <Badge tone="warning">Ожидает</Badge>
                        </div>
                        <strong>{order.productTitle}</strong>
                        <p className="muted-text">
                          {buyerName(order.buyer)}
                          {order.buyer.username ? ` · @${order.buyer.username}` : ''} · {orderPriceShort(order)} ·{' '}
                          {PAYMENT_LABELS[order.paymentMethod]}
                        </p>
                      </div>
                      <div className="pending-row__actions">
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={!!busy || !order.canConfirm}
                          onClick={() => void actions.confirmOrder(order)}
                        >
                          {isConfirmBusy ? <Spinner size={16} /> : <Icon name="check" size={17} />}
                          {isConfirmBusy ? 'Подтверждаем…' : 'Подтвердить'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm btn-secondary--danger"
                          disabled={!!busy || !order.canReject}
                          onClick={() => setRejecting(order)}
                        >
                          Отклонить
                        </button>
                        <button
                          type="button"
                          className="icon-btn icon-btn--small"
                          aria-label={`Открыть заказ №${order.id}`}
                          title="Открыть заказ"
                          onClick={() => setViewOrder(order)}
                        >
                          <Icon name="eye" size={18} />
                        </button>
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
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </>
      ) : null}

      <RejectSheet order={liveReject} busy={busy} onClose={() => setRejecting(null)} onSubmit={actions.rejectOrder} />
      <AdminOrderSheet order={liveView} onClose={() => setViewOrder(null)} onChanged={handleSheetChanged} />
    </section>
  );
}
