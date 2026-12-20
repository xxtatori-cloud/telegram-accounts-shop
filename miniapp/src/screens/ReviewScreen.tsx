import { useState } from 'react';
import { ApiError, api } from '../api';
import { CoverImage, EmptyState, ErrorState, InfoNote, ScreenHeader, Spinner } from '../components/ui';
import { useApp } from '../context';
import { Icon } from '../icons';
import { copyToClipboard, haptic, openTelegramUrl } from '../telegram';
import type { BuyerOrder, ReviewCreateResponse } from '../types';
import { orderPriceShort } from '../utils';
import { useBuyerOrders } from '../useBuyerOrders';

const LINK_RE = /(https?:\/\/|www\.|t\.me\/|tg:\/\/|telegram\.me\/)/i;

export function ReviewScreen({ orderId }: { orderId: number }) {
  const { back, setTab, shop, toast, me } = useApp();
  const myUsername = me.user.username;
  const { orders, loading, error, reload } = useBuyerOrders();
  const order = orders.find((o) => o.id === orderId) ?? null;
  const [step, setStep] = useState<1 | 2>(1);
  const [anonymous, setAnonymous] = useState(true);
  const [text, setText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [result, setResult] = useState<ReviewCreateResponse | null>(null);

  const goBack = () => {
    if (result) {
      back();
      return;
    }
    if (step === 2) {
      setStep(1);
      setFieldError(null);
      return;
    }
    back();
  };

  const submit = async () => {
    if (!order || submitting) return;
    const clean = text.trim();
    if (clean.length < 10 || clean.length > 600) {
      setFieldError('Отзыв должен быть от 10 до 600 символов.');
      return;
    }
    if (LINK_RE.test(clean)) {
      setFieldError('Ссылки в отзыве запрещены.');
      return;
    }
    setSubmitting(true);
    setFieldError(null);
    try {
      const res = await api.post<ReviewCreateResponse>('/api/reviews', { orderId: order.id, isAnonymous: anonymous, text: clean });
      setResult(res);
      haptic(res.published ? 'success' : 'warning');
      void reload('silent');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      haptic('error');
      if (err instanceof ApiError) {
        setFieldError(err.fields?.text ?? err.fields?.isAnonymous ?? err.message);
      } else {
        setFieldError('Не удалось отправить отзыв. Попробуйте ещё раз.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const openChannel = async (url: string) => {
    if (!openTelegramUrl(url)) {
      const copied = await copyToClipboard(url);
      toast(copied ? 'Ссылка на канал скопирована.' : 'Не удалось открыть канал.', copied ? 'info' : 'error');
    }
  };

  if (loading) {
    return (
      <div className="page page--nested screen">
        <ScreenHeader title="Отзыв о покупке" onBack={back} />
        <div className="content-pad stack">
          <div className="skeleton" style={{ height: 92, borderRadius: 20 }} />
          <div className="skeleton" style={{ height: 150, borderRadius: 20 }} />
        </div>
      </div>
    );
  }

  if (error && !order) {
    return (
      <div className="page page--nested screen">
        <ScreenHeader title="Отзыв о покупке" onBack={back} />
        <div className="content-pad">
          <ErrorState message={error} onRetry={() => void reload('initial')} />
        </div>
      </div>
    );
  }

  if (!order) {
    return (
      <div className="page page--nested screen">
        <ScreenHeader title="Отзыв о покупке" onBack={back} />
        <div className="content-pad">
          <EmptyState icon="star" title="Заказ не найден" text="Возможно, заказ был создан в другом аккаунте Telegram." />
        </div>
      </div>
    );
  }

  const productCard = (
    <div className="review-product">
      <CoverImage src={order.productImageUrl} alt={order.productTitle} className="review-product__img" />
      <div>
        <p className="order-card__num">Заказ №{order.id}</p>
        <h3>{order.productTitle}</h3>
        <p className="muted-text">{orderPriceShort(order)}</p>
      </div>
    </div>
  );

  if (result) {
    return (
      <div className="page page--nested screen">
        <ScreenHeader title="Отзыв о покупке" onBack={goBack} />
        <div className="content-pad">
          <div className="review-result">
            <div className={`success-mark ${result.published ? '' : 'success-mark--warning'}`}>
              <Icon name={result.published ? 'check' : 'alert'} size={32} strokeWidth={2.1} />
            </div>
            <h1>{result.published ? 'Спасибо! Отзыв опубликован' : 'Отзыв сохранён'}</h1>
            <p>{result.message}</p>
            {!result.published ? (
              <InfoNote tone="warning" icon="info">
                Отзыв уже привязан к заказу и не потеряется. Администратор увидит его в админ-панели и поможет с публикацией.
              </InfoNote>
            ) : (
              <InfoNote tone="success" icon="star">
                Отзыв опубликован в канале {shop.reviewChannel} от имени бота.
              </InfoNote>
            )}
            <div className="stack stack--tight" style={{ width: '100%' }}>
              <button type="button" className="btn btn-primary btn-block" onClick={() => setTab('purchases')}>
                <Icon name="bag" size={19} /> К покупкам
              </button>
              {result.published ? (
                <button type="button" className="btn btn-secondary btn-block" onClick={() => void openChannel(result.channelUrl)}>
                  <Icon name="external" size={18} /> Открыть канал отзывов
                </button>
              ) : null}
              <button type="button" className="btn btn-ghost btn-block" onClick={back}>
                Вернуться к заказу
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!order.canReview) {
    let reason = 'Отзыв пока недоступен.';
    if (order.reviewLeft) reason = 'Вы уже оставили отзыв по этому заказу. Один заказ — один отзыв.';
    else if (!shop.reviewsEnabled) reason = 'Отзывы сейчас отключены администратором.';
    else if (order.status === 'pending') reason = 'Отзыв можно оставить только после подтверждения покупки.';
    else if (order.status === 'rejected') reason = 'По отклонённому заказу отзыв оставить нельзя.';
    else if (order.status === 'cancelled') reason = 'По отменённому заказу отзыв оставить нельзя.';
    else if (order.deliveryMode === 'auto' && order.deliveryStage !== 'delivered') {
      reason = 'Отзыв можно оставить после завершения автоматической выдачи — когда вы войдёте в аккаунт.';
    }
    return (
      <div className="page page--nested screen">
        <ScreenHeader title="Отзыв о покупке" onBack={back} />
        <div className="content-pad stack">
          {productCard}
          <EmptyState
            icon={order.reviewLeft ? 'check' : 'star'}
            title={order.reviewLeft ? 'Отзыв уже оставлен' : 'Отзыв пока недоступен'}
            text={reason}
            action={
              <div className="stack stack--tight" style={{ width: '100%' }}>
                <button type="button" className="btn btn-secondary btn-block" onClick={back}>
                  К заказу
                </button>
                <button type="button" className="btn btn-ghost btn-block" onClick={() => setTab('purchases')}>
                  К покупкам
                </button>
              </div>
            }
          />
        </div>
      </div>
    );
  }

  return (
    <div className="page page--nested screen">
      <ScreenHeader
        title={step === 1 ? 'Отзыв о покупке' : 'Текст отзыва'}
        subtitle={step === 1 ? 'Шаг 1 из 2 · вариант публикации' : 'Шаг 2 из 2 · напишите отзыв'}
        onBack={goBack}
      />
      <div className="content-pad stack">
        {productCard}

        {step === 1 ? (
          <>
            <section className="card">
              <h2 className="card-title">Как опубликовать отзыв?</h2>
              <div className="pay-options" role="radiogroup" aria-label="Вариант публикации">
                <button
                  type="button"
                  role="radio"
                  aria-checked={anonymous}
                  className={`pay-option ${anonymous ? 'is-active' : ''}`}
                  onClick={() => {
                    haptic('select');
                    setAnonymous(true);
                  }}
                >
                  <span className="pay-option__icon">
                    <Icon name="shield" size={22} />
                  </span>
                  <span className="pay-option__text">
                    <strong>Анонимно</strong>
                    <small>В канале будет указано «Покупатель: Анонимно»</small>
                  </span>
                  <span className="radio-dot" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={!anonymous}
                  className={`pay-option ${!anonymous ? 'is-active' : ''}`}
                  disabled={!myUsername}
                  onClick={() => {
                    haptic('select');
                    setAnonymous(false);
                  }}
                >
                  <span className="pay-option__icon">
                    <Icon name="user" size={22} />
                  </span>
                  <span className="pay-option__text">
                    <strong>С моим username</strong>
                    <small>
                      {myUsername
                        ? `В канале будет указан @${myUsername}`
                        : 'Username не указан в Telegram — доступен только анонимный отзыв'}
                    </small>
                  </span>
                  <span className="radio-dot" aria-hidden="true" />
                </button>
              </div>
            </section>
            <button type="button" className="btn btn-primary btn-block" onClick={() => { haptic('light'); setStep(2); }}>
              Далее
            </button>
          </>
        ) : (
          <>
            <section className="card">
              <div className="review-choice-row">
                <span className="copy-row__label">Публикация</span>
                <button type="button" className="link-btn" onClick={() => setStep(1)}>
                  {anonymous ? 'Анонимно' : 'С моим username'} · изменить
                </button>
              </div>
              <label className="form-label" htmlFor="review-text">
                Ваш отзыв
              </label>
              <textarea
                id="review-text"
                className={`textarea ${fieldError ? 'is-invalid' : ''}`}
                rows={7}
                maxLength={600}
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  if (fieldError) setFieldError(null);
                }}
                placeholder="Расскажите, как прошла покупка: быстро ли ответил продавец, всё ли пришло как обещано…"
                aria-invalid={!!fieldError}
                aria-describedby="review-hint"
              />
              <div className="textarea-meta">
                <span id="review-hint">От 10 до 600 символов. Без ссылок.</span>
                <span className={text.trim().length > 600 ? 'is-over' : ''}>{text.length}/600</span>
              </div>
              {fieldError ? (
                <div className="form-error" role="alert">
                  <Icon name="alert" size={18} />
                  <span>{fieldError}</span>
                </div>
              ) : null}
            </section>
            <button
              type="button"
              className="btn btn-primary btn-block"
              disabled={submitting || text.trim().length < 10}
              onClick={() => void submit()}
            >
              {submitting ? <Spinner size={20} /> : <Icon name="send" size={19} />}
              {submitting ? 'Публикуем…' : 'Отправить'}
            </button>
            <p className="sheet-footnote">
              Отзыв публикуется в канале {shop.reviewChannel} от имени бота. Изменить или удалить его после отправки нельзя.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
