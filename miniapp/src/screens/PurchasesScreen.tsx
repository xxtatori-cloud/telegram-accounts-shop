import type { KeyboardEvent } from 'react';
import { api } from '../api';
import { Badge, CoverImage, EmptyState, ErrorState, ProductSkeleton, Spinner } from '../components/ui';
import { useApp } from '../context';
import { Icon } from '../icons';
import { copyToClipboard, haptic, openSellerChat } from '../telegram';
import type { BuyerOrder } from '../types';
import { buyerStatusBadge, formatDate, orderPriceShort, PAYMENT_LABELS } from '../utils';
import { useBuyerOrders } from '../useBuyerOrders';

export function PurchasesScreen() {
  const { push, setTab, toast, confirm } = useApp();
  const { orders, loading, refreshing, error, reload } = useBuyerOrders();

  const writeToAdmin = async (order: BuyerOrder) => {
    if (!order.contactUrl) {
      toast('Контакт продавца не настроен. Попробуйте позже.', 'error');
      return;
    }
    const opened = openSellerChat(order.contactUrl, order.messageText);
    if (!opened) {
      const copied = await copyToClipboard(order.messageText);
      toast(copied ? 'Чат не открылся. Текст сообщения скопирован.' : 'Не удалось открыть чат с продавцом.', copied ? 'info' : 'error');
    }
  };

  const cancelOrder = async (order: BuyerOrder) => {
    const ok = await confirm({
      title: 'Отменить запрос?',
      message: `Заказ №${order.id} будет отменён. Новый запрос можно создать на странице товара.`,
      confirmText: 'Отменить запрос',
      cancelText: 'Оставить',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await api.post(`/api/orders/${order.id}/cancel`);
      haptic('success');
      toast('Запрос отменён', 'success');
      void reload('silent');
    } catch (err) {
      haptic('error');
      toast(err instanceof Error ? err.message : 'Не удалось отменить запрос.', 'error');
      void reload('silent');
    }
  };

  const onCardKey = (e: KeyboardEvent, orderId: number) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      push({ name: 'order', orderId });
    }
  };

  return (
    <div className="page tab-page screen">
      <div className="page-heading page-heading--row">
        <div>
          <p className="eyebrow">Личный кабинет</p>
          <h1>Покупки</h1>
          <p className="page-heading__lead">Заказы и статус выдачи аккаунтов.</p>
        </div>
        <button type="button" className="icon-btn" aria-label="Обновить покупки" disabled={refreshing} onClick={() => void reload('manual')}>
          {refreshing ? <Spinner size={20} /> : <Icon name="refresh" size={20} />}
        </button>
      </div>

      {loading ? (
        <div className="stack">
          {Array.from({ length: 2 }).map((_, i) => (
            <div className="order-card order-card--skeleton" key={i} aria-hidden="true">
              <div className="skeleton" style={{ width: 66, height: 66, borderRadius: 14 }} />
              <div style={{ flex: 1 }}>
                <div className="skeleton skeleton--line" style={{ width: '78%', height: 18 }} />
                <div className="skeleton skeleton--line" style={{ width: '48%', marginTop: 10 }} />
                <div className="skeleton skeleton--line" style={{ width: '35%', marginTop: 8 }} />
              </div>
            </div>
          ))}
        </div>
      ) : error && orders.length === 0 ? (
        <ErrorState message={error} onRetry={() => void reload('initial')} />
      ) : orders.length === 0 ? (
        <EmptyState
          icon="bag"
          title="Покупок пока нет"
          text="Выберите аккаунт в каталоге и отправьте запрос на покупку."
          action={
            <button type="button" className="btn btn-primary" onClick={() => setTab('home')}>
              В каталог
            </button>
          }
        />
      ) : (
        <div className="stack">
          {orders.map((o) => {
            const badge = buyerStatusBadge(o);
            return (
              <article
                key={o.id}
                className="order-card"
                role="button"
                tabIndex={0}
                onClick={() => push({ name: 'order', orderId: o.id })}
                onKeyDown={(e) => onCardKey(e, o.id)}
              >
                <div className="order-card__top">
                  <CoverImage src={o.productImageUrl} alt={o.productTitle} className="order-card__img" />
                  <div className="order-card__info">
                    <p className="order-card__num">Заказ №{o.id}</p>
                    <h3>{o.productTitle}</h3>
                    <p className="order-card__meta">
                      {orderPriceShort(o)} · {PAYMENT_LABELS[o.paymentMethod]}
                    </p>
                    <p className="order-card__date">{formatDate(o.createdAt)}</p>
                  </div>
                  <Icon name="chevron-right" size={20} className="order-card__chevron" />
                </div>

                <div className="order-card__badges">
                  <Badge tone={badge.tone}>{badge.label}</Badge>
                  {o.reviewLeft ? (
                    <Badge tone="muted" icon="check">
                      Отзыв оставлен
                    </Badge>
                  ) : null}
                </div>

                {o.status === 'pending' ? (
                  <div className="order-card__actions" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => void writeToAdmin(o)}>
                      <Icon name="send" size={16} /> Написать администратору
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm btn-ghost--danger" onClick={() => void cancelOrder(o)}>
                      Отменить запрос
                    </button>
                  </div>
                ) : null}

                {o.canReview ? (
                  <div className="order-card__actions" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => push({ name: 'review', orderId: o.id })}>
                      <Icon name="star" size={16} /> Оставить отзыв
                    </button>
                  </div>
                ) : null}

                {o.status === 'confirmed' && o.deliveryMode === 'auto' && o.deliveryStage === 'awaiting_login' ? (
                  <p className="order-card__hint">
                    <Icon name="key" size={16} /> Откройте заказ, чтобы получить код входа
                  </p>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
