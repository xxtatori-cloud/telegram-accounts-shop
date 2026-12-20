import { useState } from 'react';
import { api } from '../api';
import { Badge, CopyButton, ErrorState, InfoNote, ScreenHeader, Spinner } from '../components/ui';
import { useApp } from '../context';
import { useCountdown } from '../hooks';
import { Icon } from '../icons';
import { copyToClipboard, haptic, openSellerChat, openTelegramUrl } from '../telegram';
import type { BuyerOrder } from '../types';
import {
  PAYMENT_LABELS,
  buyerOrderDescription,
  buyerStatusBadge,
  formatDate,
  formatDateTime,
  orderPriceLabel,
} from '../utils';
import { useBuyerOrders } from '../useBuyerOrders';

function AccessBlock({ order, onReload }: { order: BuyerOrder; onReload: () => Promise<void> | void }) {
  const { toast, shop, push } = useApp();
  const [busy, setBusy] = useState(false);
  const cooldown = useCountdown(order.cooldownSeconds, `${order.updatedAt}:${order.codeRequestsCount}:${order.lastCode ?? ''}`);
  const stage = order.deliveryStage;
  const awaiting = stage === 'awaiting_login';
  const delivered = stage === 'delivered';
  const failed = stage === 'delivery_failed';
  const phone = order.loginPhone ?? '';

  const requestCode = async () => {
    if (busy || !order.canRequestCode || cooldown > 0) return;
    setBusy(true);
    try {
      await api.post(`/api/orders/${order.id}/code-request`);
      haptic('success');
      toast('Запрос отправлен. Ждём код из Telegram.', 'info');
      await onReload();
    } catch (err) {
      haptic('error');
      toast(err instanceof Error ? err.message : 'Не удалось запросить код.', 'error');
      await onReload();
    } finally {
      setBusy(false);
    }
  };

  const contactAdmin = async () => {
    const url = shop.supportContactUrl || shop.sellerContactUrl || order.contactUrl;
    if (!url) {
      push({ name: 'help' });
      return;
    }
    const opened = openTelegramUrl(url);
    if (!opened) {
      const copied = await copyToClipboard(url);
      toast(copied ? 'Ссылка на продавца скопирована.' : 'Не удалось открыть чат с продавцом.', copied ? 'info' : 'error');
    }
  };

  return (
    <section className="card access-card">
      <div className="card-head">
        <div className="card-head__icon">
          <Icon name={delivered ? 'check' : 'key'} size={20} />
        </div>
        <div>
          <h2>{delivered ? 'Аккаунт выдан' : 'Вход в аккаунт'}</h2>
          <p>{delivered ? 'Вы вошли, сохранённый вход удалён' : 'Номер и код для входа'}</p>
        </div>
      </div>

      {phone ? (
        <div className="copy-row">
          <div>
            <p className="copy-row__label">Номер аккаунта</p>
            <p className="copy-row__value">{phone}</p>
          </div>
          <CopyButton text={phone} label="Копировать" />
        </div>
      ) : null}

      {delivered ? (
        <div className="access-success">
          <div className="success-mark success-mark--sm">
            <Icon name="check" size={22} strokeWidth={2.2} />
          </div>
          <p>Вы вошли в аккаунт, поздравляю! Аккаунт теперь только ваш.</p>
        </div>
      ) : null}

      {awaiting ? (
        <>
          <div className="step-list">
            <p className="step-list__title">Как войти</p>
            <ol>
              <li>Откройте Telegram, нажмите на аватар и выберите «Добавить аккаунт».</li>
              <li>Введите номер аккаунта и нажмите «Получить код».</li>
              <li>Вернитесь в этот заказ и нажмите «Я запросил код».</li>
              <li>Код придёт в чат с ботом и появится ниже.</li>
            </ol>
          </div>

          <div className="code-request">
            <div className="code-request__meta">
              <span>
                Осталось запросов: <strong>{order.remainingCodeRequests}</strong> из 5
              </span>
              {order.deliveryDeadlineAt ? <span>Ждём вход до {formatDate(order.deliveryDeadlineAt)}</span> : null}
            </div>
            {order.codeRequestPending ? (
              <div className="code-request__pending" role="status">
                <Spinner size={20} />
                <div>
                  <strong>Ждём код из Telegram…</strong>
                  <p>Код появится здесь и в чате с ботом в течение нескольких секунд.</p>
                </div>
              </div>
            ) : order.remainingCodeRequests <= 0 ? (
              <InfoNote tone="warning" icon="alert">
                Лимит запросов кода исчерпан. Напишите администратору — он поможет выдать аккаунт вручную.
              </InfoNote>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-block"
                disabled={!order.canRequestCode || cooldown > 0 || busy}
                onClick={() => void requestCode()}
              >
                {busy ? <Spinner size={20} /> : <Icon name={cooldown > 0 ? 'clock' : 'key'} size={19} />}
                {busy ? 'Отправляем запрос…' : cooldown > 0 ? `Подождите ${cooldown} сек.` : 'Я запросил код'}
              </button>
            )}
            {!order.codeRequestPending && order.remainingCodeRequests > 0 ? (
              <p className="code-request__hint">Нажмите кнопку после того, как запросили код в Telegram.</p>
            ) : null}
          </div>

          {order.lastCode ? (
            <div className="code-box">
              <div className="code-box__top">
                <span className="copy-row__label">Последний код</span>
                <CopyButton text={order.lastCode} label="Копировать" />
              </div>
              <p className="code-box__code">{order.lastCode}</p>
              {order.cloudPassword ? (
                <div className="cloud-password">
                  <div>
                    <p className="copy-row__label">Облачный пароль</p>
                    <p className="cloud-password__value">{order.cloudPassword}</p>
                  </div>
                  <CopyButton text={order.cloudPassword} label="Копировать" />
                </div>
              ) : null}
              <p className="code-box__note">
                <Icon name="send" size={15} /> Код также отправлен в чат с ботом. Никому не передавайте его.
              </p>
            </div>
          ) : null}
        </>
      ) : null}

      {failed ? (
        <>
          <InfoNote tone="warning" icon="alert">
            Автоматический вход не завершён. Администратор уже получил уведомление и поможет выдать аккаунт вручную.
          </InfoNote>
          <button type="button" className="btn btn-secondary btn-block" onClick={() => void contactAdmin()}>
            <Icon name="send" size={18} /> Написать администратору
          </button>
        </>
      ) : null}

      {awaiting ? (
        <button type="button" className="link-btn" onClick={() => void contactAdmin()}>
          <Icon name="help" size={16} /> Нужна помощь?
        </button>
      ) : null}
    </section>
  );
}

export function OrderDetailScreen({ orderId }: { orderId: number }) {
  const { back, push, toast, confirm, shop } = useApp();
  const { orders, loading, refreshing, error, reload } = useBuyerOrders();
  const [busy, setBusy] = useState(false);
  const order = orders.find((o) => o.id === orderId) ?? null;

  const writeToAdmin = async () => {
    if (!order) return;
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

  const cancelOrder = async () => {
    if (!order) return;
    const ok = await confirm({
      title: 'Отменить запрос?',
      message: `Заказ №${order.id} будет отменён. Новый запрос можно создать на странице товара.`,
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

            {order.status === 'confirmed' && order.deliveryMode === 'auto' && order.loginPhone ? (
              <AccessBlock order={order} onReload={() => reload('silent')} />
            ) : null}

            {order.status === 'confirmed' && order.deliveryMode === 'manual' ? (
              <section className="card access-card">
                <div className="card-head">
                  <div className="card-head__icon">
                    <Icon name="check" size={20} />
                  </div>
                  <div>
                    <h2>Покупка подтверждена</h2>
                    <p>Продавец выдаёт аккаунт в личном чате</p>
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

            {order.status === 'confirmed' && order.deliveryMode === 'auto' && order.deliveryStage === 'delivered' ? (
              !order.reviewLeft && order.canReview ? (
                <button type="button" className="btn btn-primary btn-block" onClick={() => push({ name: 'review', orderId: order.id })}>
                  <Icon name="star" size={19} /> Оставить отзыв
                </button>
              ) : !order.reviewLeft ? (
                <p className="muted-text muted-text--center">Отзывы сейчас отключены администратором.</p>
              ) : null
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
                  <dt>Выдача</dt>
                  <dd>{order.deliveryMode === 'auto' ? 'Автоматически: номер и код' : 'Вручную: QR-код или TData'}</dd>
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
