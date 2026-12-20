import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Badge, EmptyState, ErrorState, InfoNote, Spinner } from '../components/ui';
import { useApp } from '../context';
import { useRefreshOnFocus } from '../hooks';
import { Icon } from '../icons';
import type { AdminOrder } from '../types';
import { PAYMENT_LABELS, buyerName, formatDate, orderPriceShort } from '../utils';
import { AdminOrderSheet, RejectSheet, openBuyerChat, pendingBlockReason, useOrderActions } from './orderHelpers';

export function AdminModeration({ onChanged }: { onChanged: () => void | Promise<void> }) {
  const { toast, push } = useApp();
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
      const res = await api.get<{ items: AdminOrder[] }>('/api/admin/orders?status=pending');
      if (id !== requestId.current) return;
      setOrders(res.items);
      setError(null);
    } catch (err) {
      if (id !== requestId.current) return;
      if (mode !== 'silent') setError(err instanceof Error ? err.message : 'Не удалось загрузить заявки.');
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
    const timer = setInterval(() => void load('silent'), 10000);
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
        // заказ мог быть удалён — список обновится ниже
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
          <h2>Модерация покупок</h2>
          <p>Запросы покупателей, которые ждут подтверждения оплаты.</p>
        </div>
        <button type="button" className="icon-btn" aria-label="Обновить заявки" disabled={refreshing} onClick={() => void load('manual')}>
          {refreshing ? <Spinner size={20} /> : <Icon name="refresh" size={20} />}
        </button>
      </div>

      {loading ? (
        <div className="stack">
          {Array.from({ length: 2 }).map((_, i) => (
            <div className="admin-order-card admin-order-card--skeleton" key={i} aria-hidden="true">
              <div className="skeleton skeleton--line" style={{ width: '35%', height: 14 }} />
              <div className="skeleton skeleton--line" style={{ width: '68%', height: 22, marginTop: 12 }} />
              <div className="skeleton skeleton--line" style={{ width: '90%', height: 16, marginTop: 16 }} />
              <div className="skeleton skeleton--line" style={{ width: '100%', height: 44, marginTop: 18, borderRadius: 12 }} />
            </div>
          ))}
        </div>
      ) : error && orders.length === 0 ? (
        <ErrorState message={error} onRetry={() => void load('initial')} />
      ) : orders.length === 0 ? (
        <EmptyState
          icon="bag"
          title="Новых запросов нет"
          text="Когда покупатель нажмёт «Перейти к администратору», заказ появится здесь, а бот пришлёт уведомление с кнопками."
          action={
            <button type="button" className="btn btn-secondary" onClick={() => push({ name: 'admin', section: 'orders' })}>
              Все заказы
            </button>
          }
        />
      ) : (
        <>
          <p className="admin-list-note">
            <Icon name="clock" size={16} /> Ожидают подтверждения: <strong>{orders.length}</strong>. Список обновляется автоматически.
          </p>
          <div className="stack">
            {orders.map((order) => {
              const reasonBlock = pendingBlockReason(order);
              const isConfirmBusy = busy === `confirm:${order.id}`;
              const isRejectBusy = busy === `reject:${order.id}`;
              return (
                <article className="admin-order-card" key={order.id}>
                  <header className="admin-order-card__top">
                    <div>
                      <p className="admin-order-card__num">Заказ №{order.id} · {formatDate(order.createdAt)}</p>
                      <h3>{order.productTitle}</h3>
                    </div>
                    <Badge tone="warning">Ожидает подтверждения</Badge>
                  </header>

                  <div className="admin-order-card__meta">
                    <span>
                      <Icon name="user" size={16} /> {buyerName(order.buyer)}
                      {order.buyer.username ? ` · @${order.buyer.username}` : ''}
                    </span>
                    <span>
                      <Icon name="wallet" size={16} /> {orderPriceShort(order)} · {PAYMENT_LABELS[order.paymentMethod]}
                    </span>
                    <span>
                      <Icon name={order.deliveryMode === 'auto' ? 'key' : 'send'} size={16} />{' '}
                      {order.deliveryMode === 'auto' ? 'Авто: номер и код' : 'Вручную: QR-код или TData'}
                    </span>
                  </div>

                  {reasonBlock ? (
                    <InfoNote tone="warning" icon="alert">
                      {reasonBlock}
                    </InfoNote>
                  ) : null}

                  <div className="admin-order-card__actions">
                    <button
                      type="button"
                      className="btn btn-primary admin-order-card__confirm"
                      disabled={!!busy || !order.canConfirm}
                      onClick={() => void actions.confirmOrder(order)}
                    >
                      {isConfirmBusy ? <Spinner size={19} /> : <Icon name="check" size={19} />}
                      {isConfirmBusy ? 'Подтверждаем…' : 'Подтвердить покупку'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-secondary--danger"
                      disabled={!!busy || !order.canReject}
                      onClick={() => setRejecting(order)}
                    >
                      {isRejectBusy ? <Spinner size={18} /> : <Icon name="x" size={18} />}
                      Отклонить
                    </button>
                    <button type="button" className="btn btn-ghost" onClick={() => setViewOrder(order)}>
                      <Icon name="eye" size={18} /> Открыть заказ
                    </button>
                    <button type="button" className="btn btn-ghost" onClick={() => void openBuyerChat(order, toast)}>
                      <Icon name="send" size={18} /> Написать покупателю
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      <RejectSheet order={liveReject} busy={busy} onClose={() => setRejecting(null)} onSubmit={actions.rejectOrder} />
      <AdminOrderSheet order={liveView} onClose={() => setViewOrder(null)} onChanged={handleSheetChanged} />
    </section>
  );
}
