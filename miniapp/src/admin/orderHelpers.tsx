import { useEffect, useState } from 'react';
import { api } from '../api';
import { BottomSheet, Badge, CopyButton, InfoNote, Spinner } from '../components/ui';
import { useApp } from '../context';
import { Icon } from '../icons';
import { copyToClipboard, haptic, openTelegramUrl } from '../telegram';
import type { AdminOrder } from '../types';
import {
  DELIVERY_MODE_LABELS,
  PAYMENT_LABELS,
  accessStateBadge,
  adminStatusBadge,
  buyerName,
  formatDate,
  formatDateTime,
  formatRub,
  formatStars,
  orderPriceShort,
  plural,
} from '../utils';

type Changed = () => void | Promise<void>;

export function useOrderActions(onChanged: Changed) {
  const { toast, confirm } = useApp();
  const [busy, setBusy] = useState<string | null>(null);

  const confirmOrder = async (order: AdminOrder): Promise<boolean> => {
    const message =
      order.deliveryMode === 'auto'
        ? 'Бот отправит покупателю номер аккаунта и инструкцию по входу. Подтвердите, что оплата получена.'
        : 'Покупатель получит сообщение о подтверждении. Выдайте аккаунт в личном чате (QR-код или TData).';
    const ok = await confirm({
      title: `Подтвердить покупку №${order.id}?`,
      message,
      confirmText: 'Подтвердить покупку',
    });
    if (!ok) return false;
    setBusy(`confirm:${order.id}`);
    try {
      await api.post(`/api/admin/orders/${order.id}/confirm`);
      haptic('success');
      toast('Покупка подтверждена', 'success');
      await onChanged();
      return true;
    } catch (err) {
      haptic('error');
      toast(err instanceof Error ? err.message : 'Не удалось подтвердить покупку.', 'error');
      await onChanged();
      return false;
    } finally {
      setBusy(null);
    }
  };

  const rejectOrder = async (order: AdminOrder, reason: string): Promise<boolean> => {
    setBusy(`reject:${order.id}`);
    try {
      await api.post(`/api/admin/orders/${order.id}/reject`, { reason: reason.trim() || undefined });
      haptic('success');
      toast('Заказ отклонён', 'success');
      await onChanged();
      return true;
    } catch (err) {
      haptic('error');
      toast(err instanceof Error ? err.message : 'Не удалось отклонить заказ.', 'error');
      await onChanged();
      return false;
    } finally {
      setBusy(null);
    }
  };

  const resendNumber = async (order: AdminOrder): Promise<void> => {
    setBusy(`resend:${order.id}`);
    try {
      await api.post(`/api/admin/orders/${order.id}/resend-number`);
      haptic('success');
      toast('Номер отправлен покупателю повторно', 'success');
      await onChanged();
    } catch (err) {
      haptic('error');
      toast(err instanceof Error ? err.message : 'Не удалось отправить номер повторно.', 'error');
      await onChanged();
    } finally {
      setBusy(null);
    }
  };

  const manualDeliver = async (order: AdminOrder): Promise<void> => {
    const ok = await confirm({
      title: 'Отметить заказ как выданный?',
      message: 'Покупатель получит сообщение о завершении выдачи и сможет оставить отзыв. Используйте, если аккаунт уже передан вручную.',
      confirmText: 'Отметить выданным',
    });
    if (!ok) return;
    setBusy(`manual:${order.id}`);
    try {
      await api.post(`/api/admin/orders/${order.id}/manual-deliver`);
      haptic('success');
      toast('Заказ отмечен как выданный', 'success');
      await onChanged();
    } catch (err) {
      haptic('error');
      toast(err instanceof Error ? err.message : 'Не удалось отметить заказ выданным.', 'error');
      await onChanged();
    } finally {
      setBusy(null);
    }
  };

  return { busy, confirmOrder, rejectOrder, resendNumber, manualDeliver };
}

export async function openBuyerChat(order: AdminOrder, toast: (message: string, tone?: 'success' | 'error' | 'info') => void) {
  if (!order.writeBuyerUrl) {
    toast('Username покупателя не указан — напишите ему в боте по кнопке из уведомления.', 'info');
    return;
  }
  if (!openTelegramUrl(order.writeBuyerUrl)) {
    const copied = await copyToClipboard(order.messageText);
    toast(copied ? 'Чат не открылся. Текст сообщения скопирован.' : 'Не удалось открыть чат с покупателем.', copied ? 'info' : 'error');
  }
}

export function pendingBlockReason(order: AdminOrder): string | null {
  if (order.canConfirm) return null;
  if (order.productIsDeleted) return 'Товар удалён. Подтвердить заказ нельзя — отклоните его и свяжитесь с покупателем.';
  if (order.deliveryMode === 'auto') {
    if (order.productAccessState === 'empty') {
      return 'Вход в аккаунт не привязан. Откройте раздел «Товары», в карточке товара нажмите «Запросить код» и завершите привязку входа.';
    }
    if (order.productAccessState === 'sold') return 'Аккаунт этого товара уже продан по другому заказу. Автоматически подтвердить заказ нельзя.';
    if (order.productAccessState === 'reserved') return 'Аккаунт зарезервирован под другой заказ. Автоматически подтвердить заказ нельзя.';
  }
  return 'Подтвердить заказ сейчас нельзя: товар снят с продажи, скрыт или закончился.';
}

export function RejectSheet({
  order,
  busy,
  onClose,
  onSubmit,
}: {
  order: AdminOrder | null;
  busy: string | null;
  onClose: () => void;
  onSubmit: (order: AdminOrder, reason: string) => Promise<boolean>;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (order) {
      setReason('');
      setError(null);
    }
  }, [order]);

  if (!order) return null;
  const isBusy = busy === `reject:${order.id}`;

  const submit = async () => {
    if (isBusy) return;
    if (reason.trim().length > 1000) {
      setError('Причина не должна превышать 1000 символов.');
      return;
    }
    setError(null);
    const ok = await onSubmit(order, reason);
    if (ok) onClose();
  };

  return (
    <BottomSheet open onClose={() => (!isBusy ? onClose() : undefined)} title={`Отклонить заказ №${order.id}`}>
      <div className="sheet__body">
        <p className="sheet-lead">
          Покупатель получит сообщение об отклонении. Причина необязательна — она сохранится в заметке к заказу и поможет при
          обращении.
        </p>
        <label className="form-label" htmlFor="reject-reason">
          Причина отклонения <span className="label-optional">(необязательно)</span>
        </label>
        <textarea
          id="reject-reason"
          className={`textarea ${error ? 'is-invalid' : ''}`}
          rows={4}
          maxLength={1000}
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            if (error) setError(null);
          }}
          placeholder="Например: оплата не поступила"
        />
        <div className="textarea-meta">
          <span>До 1000 символов</span>
          <span>{reason.length}/1000</span>
        </div>
        {error ? (
          <p className="field-error" role="alert">
            <Icon name="alert" size={15} /> {error}
          </p>
        ) : null}
        <div className="sheet__actions">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={isBusy}>
            Назад
          </button>
          <button type="button" className="btn btn-danger" onClick={() => void submit()} disabled={isBusy}>
            {isBusy ? <Spinner size={18} /> : <Icon name="x" size={18} />}
            {isBusy ? 'Отклоняем…' : 'Отклонить заказ'}
          </button>
        </div>
      </div>
    </BottomSheet>
  );
}

export function AdminOrderSheet({
  order,
  onClose,
  onChanged,
}: {
  order: AdminOrder | null;
  onClose: () => void;
  onChanged: Changed;
}) {
  const { toast } = useApp();
  const actions = useOrderActions(onChanged);
  const { busy } = actions;
  const [rejectMode, setRejectMode] = useState(false);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  const orderId = order?.id;
  useEffect(() => {
    setRejectMode(false);
    setReason('');
    if (order) setNote(order.note ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId]);

  useEffect(() => {
    if (!order) setRejectMode(false);
  }, [order]);

  if (!order) return null;
  const badge = adminStatusBadge(order);
  const accessBadge = accessStateBadge(order.productAccessState);
  const reasonBlock = pendingBlockReason(order);
  const isConfirmBusy = busy === `confirm:${order.id}`;
  const isRejectBusy = busy === `reject:${order.id}`;
  const isResendBusy = busy === `resend:${order.id}`;
  const isManualBusy = busy === `manual:${order.id}`;
  const anyBusy = !!busy;

  const saveNote = async () => {
    if (savingNote) return;
    setSavingNote(true);
    try {
      await api.post(`/api/admin/orders/${order.id}/note`, { note: note.trim() || null });
      haptic('success');
      toast('Заметка сохранена', 'success');
      await onChanged();
    } catch (err) {
      haptic('error');
      toast(err instanceof Error ? err.message : 'Не удалось сохранить заметку.', 'error');
    } finally {
      setSavingNote(false);
    }
  };

  const submitReject = async () => {
    const ok = await actions.rejectOrder(order, reason);
    if (ok) {
      setRejectMode(false);
      setReason('');
    }
  };

  return (
    <BottomSheet open onClose={onClose} title={`Заказ №${order.id}`}>
      <div className="sheet__body">
        <div className="order-sheet__badges">
          <Badge tone={badge.tone}>{badge.label}</Badge>
          {order.status === 'confirmed' && order.deliveryMode === 'auto' ? <Badge tone={accessBadge.tone}>{accessBadge.label}</Badge> : null}
          {order.reviewLeft ? (
            <Badge tone="muted" icon="star">
              Отзыв оставлен
            </Badge>
          ) : null}
        </div>

        <div className="admin-order-row">
          <div className="admin-order-row__main">
            <p className="admin-order-row__num">Покупатель</p>
            <strong>{buyerName(order.buyer)}</strong>
            <p className="muted-text">
              {order.buyer.username ? `@${order.buyer.username} · ` : ''}ID {order.buyer.telegramId}
            </p>
          </div>
          {order.writeBuyerUrl ? (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void openBuyerChat(order, toast)}>
              <Icon name="send" size={16} /> Написать покупателю
            </button>
          ) : null}
        </div>

        {order.deliveryMode === 'auto' && order.lastCode ? (
          <div className="code-box">
            <div className="code-box__top">
              <span className="copy-row__label">Последний код входа</span>
              <CopyButton text={order.lastCode} label="Копировать" small />
            </div>
            <p className="code-box__code">{order.lastCode}</p>
            {order.cloudPassword ? (
              <div className="cloud-password">
                <div>
                  <p className="copy-row__label">Облачный пароль</p>
                  <p className="cloud-password__value">{order.cloudPassword}</p>
                </div>
                <CopyButton text={order.cloudPassword} label="Копировать" small />
              </div>
            ) : null}
          </div>
        ) : null}

        {order.status === 'pending' ? (
          reasonBlock ? (
            <InfoNote tone="warning" icon="alert">
              {reasonBlock}
            </InfoNote>
          ) : order.deliveryMode === 'auto' && order.productAccessState === 'reserved' ? (
            <InfoNote tone="neutral" icon="key">
              После подтверждения бот сразу отправит покупателю номер аккаунта и инструкцию по входу.
            </InfoNote>
          ) : null
        ) : null}

        {order.status === 'pending' ? (
          rejectMode ? (
            <div className="reject-inline">
              <label className="form-label" htmlFor="sheet-reject-reason">
                Причина отклонения <span className="label-optional">(необязательно)</span>
              </label>
              <textarea
                id="sheet-reject-reason"
                className="textarea"
                rows={3}
                maxLength={1000}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Например: оплата не поступила"
              />
              <div className="sheet__actions">
                <button type="button" className="btn btn-secondary" onClick={() => setRejectMode(false)} disabled={isRejectBusy}>
                  Назад
                </button>
                <button type="button" className="btn btn-danger" onClick={() => void submitReject()} disabled={isRejectBusy}>
                  {isRejectBusy ? <Spinner size={18} /> : null}
                  {isRejectBusy ? 'Отклоняем…' : 'Отклонить заказ'}
                </button>
              </div>
            </div>
          ) : (
            <div className="order-sheet__actions">
              <button
                type="button"
                className="btn btn-primary btn-block"
                disabled={anyBusy || !order.canConfirm}
                onClick={() => void actions.confirmOrder(order)}
              >
                {isConfirmBusy ? <Spinner size={19} /> : <Icon name="check" size={19} />}
                {isConfirmBusy ? 'Подтверждаем…' : 'Подтвердить покупку'}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-block btn-secondary--danger"
                disabled={anyBusy || !order.canReject}
                onClick={() => setRejectMode(true)}
              >
                <Icon name="x" size={18} /> Отклонить
              </button>
            </div>
          )
        ) : null}

        {order.status === 'confirmed' && order.deliveryMode === 'auto' && (order.canResendNumber || order.canManualDeliver) ? (
          <div className="order-sheet__actions">
            {order.canResendNumber ? (
              <button type="button" className="btn btn-secondary btn-block" disabled={anyBusy} onClick={() => void actions.resendNumber(order)}>
                {isResendBusy ? <Spinner size={18} /> : <Icon name="send" size={18} />}
                {isResendBusy ? 'Отправляем…' : 'Отправить номер повторно'}
              </button>
            ) : null}
            {order.canManualDeliver ? (
              <button type="button" className="btn btn-secondary btn-block" disabled={anyBusy} onClick={() => void actions.manualDeliver(order)}>
                {isManualBusy ? <Spinner size={18} /> : <Icon name="check" size={18} />}
                {isManualBusy ? 'Отмечаем…' : 'Отметить как выданный вручную'}
              </button>
            ) : null}
          </div>
        ) : null}

        {order.status === 'confirmed' && order.deliveryMode === 'manual' ? (
          <InfoNote tone="neutral" icon="send">
            Ручная выдача: отправьте покупателю QR-код или архив TData в личном чате. Автоматика для этого заказа не запускается.
          </InfoNote>
        ) : null}

        <section className="order-sheet__section">
          <h3>Товар и оплата</h3>
          <dl className="spec-table spec-table--compact">
            <div>
              <dt>Товар</dt>
              <dd>
                {order.productTitle}
                {order.productCurrentTitle && order.productCurrentTitle !== order.productTitle ? (
                  <span className="spec-table__sub">Сейчас: {order.productCurrentTitle}</span>
                ) : null}
              </dd>
            </div>
            <div>
              <dt>Стоимость</dt>
              <dd>
                {orderPriceShort(order)} · {PAYMENT_LABELS[order.paymentMethod]}
              </dd>
            </div>
            {order.priceRub !== null || order.priceStars !== null ? (
              <div>
                <dt>Цены товара</dt>
                <dd>
                  {[order.priceRub !== null ? formatRub(order.priceRub) : null, order.priceStars !== null ? formatStars(order.priceStars) : null]
                    .filter(Boolean)
                    .join(' · ')}
                </dd>
              </div>
            ) : null}
            <div>
              <dt>Выдача</dt>
              <dd>{DELIVERY_MODE_LABELS[order.deliveryMode]}</dd>
            </div>
            <div>
              <dt>Создан</dt>
              <dd>{formatDateTime(order.createdAt)}</dd>
            </div>
            {order.confirmedAt ? (
              <div>
                <dt>Подтверждён</dt>
                <dd>
                  {formatDateTime(order.confirmedAt)}
                  {order.confirmedBy ? <span className="spec-table__sub">Админ ID {order.confirmedBy}</span> : null}
                </dd>
              </div>
            ) : null}
            {order.rejectedAt ? (
              <div>
                <dt>Отклонён</dt>
                <dd>
                  {formatDateTime(order.rejectedAt)}
                  {order.rejectedBy ? <span className="spec-table__sub">Админ ID {order.rejectedBy}</span> : null}
                </dd>
              </div>
            ) : null}
            {order.status === 'confirmed' && order.deliveryMode === 'auto' ? (
              <>
                <div>
                  <dt>Запросов кода</dt>
                  <dd>
                    {order.codeRequestsCount} из 5{order.codeRequestPending ? ' · запрос обрабатывается' : ''}
                  </dd>
                </div>
                {order.deliveryDeadlineAt ? (
                  <div>
                    <dt>Ждём вход до</dt>
                    <dd>{formatDate(order.deliveryDeadlineAt)}</dd>
                  </div>
                ) : null}
              </>
            ) : null}
          </dl>
        </section>

        <section className="order-sheet__section">
          <h3>Заметка администратора</h3>
          <textarea
            className="textarea"
            rows={3}
            maxLength={1000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Видна только администраторам. Например: оплата получена в 14:20"
            aria-label="Заметка администратора"
          />
          <div className="textarea-meta">
            <span>Видна только администраторам</span>
            <span>{note.length}/1000</span>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={savingNote || note.trim() === (order.note ?? '')}
            onClick={() => void saveNote()}
          >
            {savingNote ? <Spinner size={16} /> : <Icon name="check" size={16} />} Сохранить заметку
          </button>
          {order.note && note.trim() === (order.note ?? '') ? (
            <p className="field-hint">Сохранено: {plural(order.note.length, 'символ', 'символа', 'символов')}</p>
          ) : null}
        </section>
      </div>
    </BottomSheet>
  );
}
