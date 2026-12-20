import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Badge, CopyButton, EmptyState, ErrorState, InfoNote, Spinner } from '../components/ui';
import { useApp } from '../context';
import { useRefreshOnFocus } from '../hooks';
import { Icon } from '../icons';
import { haptic } from '../telegram';
import type { AdminReview } from '../types';
import { buyerName, formatDateTime, plural } from '../utils';

type ReviewFilter = 'all' | 'published' | 'failed';

function channelPostText(review: AdminReview): string {
  const buyerLine = review.isAnonymous ? 'Анонимно' : review.username ? `@${review.username}` : 'Анонимно';
  return ['Новый отзыв!', '', `Покупатель: ${buyerLine}`, `Товар: ${review.productTitle}`, `Отзыв: ${review.text}`].join('\n');
}

export function AdminReviews() {
  const { toast, confirm, push, shop } = useApp();
  const [items, setItems] = useState<AdminReview[]>([]);
  const [filter, setFilter] = useState<ReviewFilter>('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const requestId = useRef(0);

  const load = useCallback(async (mode: 'initial' | 'silent' | 'manual' = 'silent') => {
    const id = ++requestId.current;
    if (mode === 'initial') {
      setLoading(true);
      setError(null);
    }
    if (mode === 'manual') setRefreshing(true);
    try {
      const res = await api.get<{ items: AdminReview[] }>('/api/admin/reviews');
      if (id !== requestId.current) return;
      setItems(res.items);
      setError(null);
    } catch (err) {
      if (id !== requestId.current) return;
      if (mode !== 'silent') setError(err instanceof Error ? err.message : 'Не удалось загрузить отзывы.');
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

  const hide = async (review: AdminReview) => {
    if (busyId !== null) return;
    const ok = await confirm({
      title: 'Скрыть отзыв из списка?',
      message: 'Отзыв останется в канале и сохранит привязку к заказу. В админ-панели он больше не появится.',
      confirmText: 'Скрыть',
      cancelText: 'Отмена',
      tone: 'danger',
    });
    if (!ok) return;
    setBusyId(review.id);
    try {
      await api.delete(`/api/admin/reviews/${review.id}`);
      setItems((prev) => prev.filter((r) => r.id !== review.id));
      haptic('success');
      toast('Отзыв скрыт из списка', 'success');
    } catch (err) {
      haptic('error');
      toast(err instanceof Error ? err.message : 'Не удалось скрыть отзыв.', 'error');
      void load('silent');
    } finally {
      setBusyId(null);
    }
  };

  const published = items.filter((r) => r.status === 'published').length;
  const failed = items.filter((r) => r.status === 'failed').length;
  const visible = items.filter((r) => (filter === 'all' ? true : filter === 'failed' ? r.status === 'failed' : r.status === 'published'));

  return (
    <section className="admin-section">
      <div className="admin-section-head">
        <div>
          <h2>Отзывы</h2>
          <p>Публикация отзывов в канале от имени бота и журнал ошибок.</p>
        </div>
        <button type="button" className="icon-btn" aria-label="Обновить отзывы" disabled={refreshing} onClick={() => void load('manual')}>
          {refreshing ? <Spinner size={20} /> : <Icon name="refresh" size={20} />}
        </button>
      </div>

      <InfoNote tone="neutral" icon="star">
        Отзывы публикуются в канале {shop.reviewChannel} от имени бота. Один отзыв на подтверждённый заказ. Если публикация не удалась,
        отзыв остаётся здесь: скопируйте текст и опубликуйте вручную или проверьте права бота в настройках.{' '}
        <button type="button" className="link-btn" onClick={() => push({ name: 'admin', section: 'settings' })}>
          Настройки канала
        </button>
      </InfoNote>

      {failed > 0 && filter !== 'failed' ? (
        <div className="form-error form-error--block" role="alert">
          <Icon name="alert" size={18} />
          <span>
            Не опубликовано отзывов: {failed}.{' '}
            <button type="button" className="link-btn" onClick={() => setFilter('failed')}>
              Показать проблемные
            </button>
          </span>
        </div>
      ) : null}

      {!loading && items.length > 0 ? (
        <div className="chip-row" role="group" aria-label="Фильтр отзывов">
          <button type="button" className={`chip ${filter === 'all' ? 'is-active' : ''}`} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
            Все <span className="chip__count">{items.length}</span>
          </button>
          <button
            type="button"
            className={`chip ${filter === 'published' ? 'is-active' : ''}`}
            aria-pressed={filter === 'published'}
            onClick={() => setFilter('published')}
          >
            Опубликованные <span className="chip__count">{published}</span>
          </button>
          <button
            type="button"
            className={`chip ${filter === 'failed' ? 'is-active' : ''}`}
            aria-pressed={filter === 'failed'}
            onClick={() => setFilter('failed')}
          >
            С ошибкой <span className="chip__count">{failed}</span>
          </button>
        </div>
      ) : null}

      {loading ? (
        <div className="stack">
          {Array.from({ length: 2 }).map((_, i) => (
            <div className="skeleton" style={{ height: 210, borderRadius: 20 }} key={i} />
          ))}
        </div>
      ) : error && items.length === 0 ? (
        <ErrorState message={error} onRetry={() => void load('initial')} />
      ) : visible.length === 0 ? (
        <EmptyState
          icon="star"
          title={filter === 'all' ? 'Отзывов пока нет' : filter === 'failed' ? 'Проблемных отзывов нет' : 'Опубликованных отзывов нет'}
          text={
            filter === 'failed'
              ? 'Все отзывы покупателей успешно опубликованы в канале.'
              : 'Покупатель сможет оставить отзыв после подтверждённой покупки — он появится здесь и в канале отзывов.'
          }
          action={
            filter !== 'all' ? (
              <button type="button" className="btn btn-secondary" onClick={() => setFilter('all')}>
                Показать все отзывы
              </button>
            ) : undefined
          }
        />
      ) : (
        <>
          <p className="admin-list-note">
            Показано отзывов: <strong>{visible.length}</strong>
          </p>
          <div className="stack">
            {visible.map((review) => {
              const realBuyer = [review.buyerFirstName, review.buyerLastName].filter(Boolean).join(' ').trim() || buyerName({ username: review.buyerUsername });
              return (
                <article className={`review-card card ${review.status === 'failed' ? 'review-card--failed' : ''}`.trim()} key={review.id}>
                  <header className="review-card__head">
                    <div className="review-card__badges">
                      {review.status === 'published' ? (
                        <Badge tone="success" icon="check">
                          Опубликован
                        </Badge>
                      ) : (
                        <Badge tone="danger" icon="alert">
                          Не опубликован
                        </Badge>
                      )}
                      <Badge tone="muted" icon={review.isAnonymous ? 'shield' : 'user'}>
                        {review.isAnonymous ? 'Анонимно' : `@${review.username ?? 'username'}`}
                      </Badge>
                    </div>
                    <span className="review-card__date">{formatDateTime(review.createdAt)}</span>
                  </header>

                  <p className="review-card__product">
                    <strong>{review.productTitle}</strong> · заказ №{review.orderId} · отзыв #{review.id}
                  </p>
                  <p className="review-card__buyer">
                    Покупатель: {realBuyer}
                    {review.buyerUsername ? ` (@${review.buyerUsername})` : ''} · ID {review.buyerTelegramId}
                  </p>

                  <blockquote className="review-quote">{review.text}</blockquote>

                  {review.status === 'failed' && review.error ? (
                    <InfoNote tone="danger" icon="alert">
                      <strong>Ошибка публикации:</strong> {review.error}
                    </InfoNote>
                  ) : null}
                  {review.status === 'published' && review.channelMessageId ? (
                    <p className="review-card__channel">
                      <Icon name="send" size={14} /> Сообщение в канале #{review.channelMessageId}
                    </p>
                  ) : null}

                  <div className="review-card__actions">
                    {review.status === 'failed' ? (
                      <CopyButton text={channelPostText(review)} label="Скопировать текст для канала" />
                    ) : null}
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm btn-ghost--danger"
                      disabled={busyId === review.id}
                      onClick={() => void hide(review)}
                    >
                      {busyId === review.id ? <Spinner size={16} /> : <Icon name="trash" size={16} />} Скрыть из списка
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
          <p className="muted-text muted-text--center">
            Всего отзывов: {items.length} · опубликовано: {published} · с ошибкой: {failed} ·{' '}
            {plural(items.length, 'запись', 'записи', 'записей')}
          </p>
        </>
      )}
    </section>
  );
}
