import { useState } from 'react';
import { api } from '../api';
import { Badge, ErrorState, ScreenHeader, Spinner } from '../components/ui';
import { useApp } from '../context';
import { Icon } from '../icons';
import { copyToClipboard, haptic, openSellerChat, openTelegramUrl } from '../telegram';
import {
  PAYMENT_LABELS,
  buyerOrderDescription,
  buyerStatusBadge,
  formatDate,
  formatDateTime,
  orderPriceLabel,
} from '../utils';
import { useBuyerOrders } from '../useBuyerOrders';

export function OrderDetailScreen({ orderId }: { orderId: number }) {
  const { back, push, toast, confirm, shop } = useApp();
  const { orders, loading, refreshing, error, reload } = useBuyerOrders();
  const [busy, setBusy] = useState(false);
  const order = orders.find((o) => o.id === orderId) ?? null;

  const writeToAdmin = async () => {
    if (!order) return;
    if (!order.contactUrl) {
      toast('Администратор ещё не указал контакт. Попробуйте позже.', 'error');
      return;
    }
    const opened = openSellerChat(order.contactUrl, order.messageText);
    if (!opened) {
      const copied = await copyToClipboard(order.messageText);
      toast(copied ? 'Чат не открылся. Текст сообщения скопирован.' : 'Не удалось открыть чат с продавцом.', copied ? 'info' : 'error');
    }
  };

  const cancelOrder = async () => {
    if (!order) return;
    const ok = await confirm({
      title: 'Отменить запрос?',
      message: `Заказ №${order.id} будет отменён.`,
      confirmText: 'Отменить запрос',
      cancelText: 'Оставить',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.post(`/api/orders/${order.id}/cancel`);
      haptic('success');
      toast('Запрос отменён', 'success');
      await reload('silent');
    } catch (err) {
      haptic('error');
      toast(err instanceof Error ? err.message : 'Не удалось отменить запрос.', 'error');
      await reload('silent');
    } finally {
      setBusy(false);
    }
  };

  const requestHelp = async () => {
    const url = shop.supportContactUrl || shop.sellerContactUrl || order?.contactUrl || null;
    if (!url) {
      push({ name: 'help' });
      return;
    }
    if (!openTelegramUrl(url)) {
      const copied = await copyToClipboard(url);
      toast(copied ? 'Ссылка на продавца скопирована.' : 'Не удалось открыть чат с продавцом.', copied ? 'info' : 'error');
    }
  };

  return (
    <div className="page page--nested screen">
      <ScreenHeader
        title={`Заказ №${orderId}`}
        subtitle={order ? formatDate(order.createdAt) : undefined}
        onBack={back}
        right={
          <button type="button" className="icon-btn" aria-label="Обновить заказ" disabled={refreshing} onClick={() => void reload('manual')}>
            {refreshing ? <Spinner size={20} /> : <Icon name="refresh" size={20} />}
          </button>
        }
      />

      <div className="content-pad stack">
        {loading ? (
          <>
            <div className="skeleton" style={{ height: 126, borderRadius: 20 }} />
            <div className="skeleton" style={{ height: 260, borderRadius: 20 }} />
          </>
        ) : !order ? (
          <ErrorState message={error ?? 'Заказ не найден.'} onRetry={() => void reload('initial')} />
        ) : (
          <>
            <section className="card order-hero">
              <div className="order-hero__top">
                <div className="order-hero__info">
                  <p className="order-card__num">Заказ №{order.id}</p>
                  <h1>{order.productTitle}</h1>
                  <p className="order-hero__price">
                    {orderPriceLabel(order)} · {PAYMENT_LABELS[order.paymentMethod]}
                  </p>
                </div>
                <Badge tone={buyerStatusBadge(order).tone}>{buyerStatusBadge(order).label}</Badge>
              </div>
              <p className="order-hero__desc">{buyerOrderDescription(order)}</p>
              {order.reviewLeft ? (
                <Badge tone="muted" icon="check" className="order-hero__review">
                  Отзыв оставлен
                </Badge>
              ) : null}
            </section>

            {order.status === 'confirmed' ? (
              <section className="card">
                <div className="card-head">
                  <div className="card-head__icon">
                    <Icon name="check" size={20} />
                  </div>
                  <div>
                    <h2>Покупка подтверждена</h2>
                    <p>Оплата и передача аккаунта — в личном чате с администратором</p>
                  </div>
                </div>
                {!order.reviewLeft ? (
                  order.canReview ? (
                    <button type="button" className="btn btn-primary btn-block" onClick={() => push({ name: 'review', orderId: order.id })}>
                      <Icon name="star" size={18} /> Оставить отзыв
                    </button>
                  ) : (
                    <p className="muted-text">Отзывы сейчас отключены администратором.</p>
                  )
                ) : (
                  <Badge tone="success" icon="check">
                    Спасибо! Отзыв уже опубликован
                  </Badge>
                )}
              </section>
            ) : null}

            {order.status === 'pending' ? (
              <div className="stack stack--tight">
                <button type="button" className="btn btn-secondary btn-block" onClick={() => void writeToAdmin()}>
                  <Icon name="send" size={19} /> Написать администратору
                </button>
                <button type="button" className="btn btn-ghost btn-block btn-ghost--danger" disabled={busy} onClick={() => void cancelOrder()}>
                  {busy ? <Spinner size={18} /> : null} Отменить запрос
                </button>
              </div>
            ) : null}

            <section className="card">
              <h2 className="card-title">Детали заказа</h2>
              <dl className="spec-table spec-table--compact">
                <div>
                  <dt>Номер заказа</dt>
                  <dd>№{order.id}</dd>
                </div>
                <div>
                  <dt>Создан</dt>
                  <dd>{formatDateTime(order.createdAt)}</dd>
                </div>
                {order.confirmedAt ? (
                  <div>
                    <dt>Подтверждён</dt>
                    <dd>{formatDateTime(order.confirmedAt)}</dd>
                  </div>
                ) : null}
                <div>
                  <dt>Способ оплаты</dt>
                  <dd>{PAYMENT_LABELS[order.paymentMethod]}</dd>
                </div>
                <div>
                  <dt>Стоимость</dt>
                  <dd>{orderPriceLabel(order)}</dd>
                </div>
                <div>
                  <dt>Статус</dt>
                  <dd>{buyerStatusBadge(order).label}</dd>
                </div>
              </dl>
            </section>

            <button type="button" className="link-btn link-btn--center" onClick={() => void requestHelp()}>
              <Icon name="help" size={17} /> Нужна помощь с заказом?
            </button>
          </>
        )}
      </div>
    </div>
  );
}
