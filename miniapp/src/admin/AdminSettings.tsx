import { useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '../api';
import { ErrorState, InfoNote, Spinner, Toggle } from '../components/ui';
import { useApp } from '../context';
import { Icon } from '../icons';
import { haptic } from '../telegram';
import type { AdminSettings as AdminSettingsDto, ChannelCheck } from '../types';
import { settingsToForm, type SettingsFormState } from '../utils';

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p className="field-error" role="alert">
      <Icon name="alert" size={15} /> {message}
    </p>
  );
}

function validate(form: SettingsFormState): Record<string, string> {
  const errors: Record<string, string> = {};
  if (form.shopName.trim().length < 1 || form.shopName.trim().length > 80) errors.shopName = 'Укажите название магазина (до 80 символов).';
  if (form.welcomeText.trim().length > 600) errors.welcomeText = 'Текст приветствия не должен превышать 600 символов.';
  const contactOk = (v: string) => v.trim() === '' || /^(@?[A-Za-z0-9_]{3,64}|https?:\/\/t\.me\/[A-Za-z0-9_]{3,64}\/?)$/.test(v.trim());
  if (!contactOk(form.sellerContact)) errors.sellerContact = 'Укажите username, @username или ссылку https://t.me/username.';
  if (!contactOk(form.sellerContactSecondary)) errors.sellerContactSecondary = 'Укажите username, @username или ссылку https://t.me/username.';
  if (!contactOk(form.supportContact)) errors.supportContact = 'Укажите username, @username или ссылку https://t.me/username.';
  const channel = form.reviewChannel.trim();
  if (!channel) errors.reviewChannel = 'Укажите канал отзывов.';
  else if (!/^(@[A-Za-z0-9_]{4,64}|https?:\/\/t\.me\/[A-Za-z0-9_]{4,64}\/?|-\d{5,})$/.test(channel)) {
    errors.reviewChannel = 'Укажите @username канала, ссылку https://t.me/username или числовой ID вида -100…';
  }
  if (form.reviewChannelId.trim() && !/^-?\d{5,}$/.test(form.reviewChannelId.trim())) {
    errors.reviewChannelId = 'Числовой ID канала должен состоять из цифр, например -1001234567890.';
  }
  return errors;
}

export function AdminSettings() {
  const { toast, refreshShop } = useApp();
  const [form, setForm] = useState<SettingsFormState | null>(null);
  const [original, setOriginal] = useState<AdminSettingsDto | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [check, setCheck] = useState<ChannelCheck | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.get<{ settings: AdminSettingsDto }>('/api/admin/settings');
      setOriginal(res.settings);
      setForm(settingsToForm(res.settings));
      setErrors({});
      setCheck(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Не удалось загрузить настройки.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const dirty = !!form && !!original && JSON.stringify(settingsToForm(original)) !== JSON.stringify(form);

  const set = <K extends keyof SettingsFormState>(key: K, value: SettingsFormState[K]) => {
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev));
    setErrors((prev) => {
      if (!prev[key as string]) return prev;
      const next = { ...prev };
      delete next[key as string];
      return next;
    });
    setFormError(null);
  };

  const save = async (showToast = true): Promise<boolean> => {
    if (!form || saving) return false;
    const nextErrors = validate(form);
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      setFormError('Проверьте выделенные поля и исправьте ошибки.');
      haptic('error');
      const firstKey = Object.keys(nextErrors)[0];
      document.querySelector(`[data-field="${firstKey}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return false;
    }
    setSaving(true);
    setFormError(null);
    try {
      const res = await api.patch<{ settings: AdminSettingsDto }>('/api/admin/settings', {
        shopName: form.shopName.trim(),
        welcomeText: form.welcomeText.trim(),
        sellerContact: form.sellerContact.trim(),
        sellerContactSecondary: form.sellerContactSecondary.trim(),
        supportContact: form.supportContact.trim(),
        reviewChannel: form.reviewChannel.trim(),
        reviewChannelId: form.reviewChannelId.trim(),
        reviewsEnabled: form.reviewsEnabled,
      });
      setOriginal(res.settings);
      setForm(settingsToForm(res.settings));
      setErrors({});
      setCheck(null);
      haptic('success');
      if (showToast) toast('Настройки сохранены', 'success');
      await refreshShop();
      return true;
    } catch (err) {
      haptic('error');
      if (err instanceof ApiError) {
        if (err.fields) setErrors(err.fields);
        setFormError(err.message);
        if (showToast) toast(err.message, 'error');
      } else {
        setFormError('Не удалось сохранить настройки. Попробуйте ещё раз.');
        if (showToast) toast('Не удалось сохранить настройки.', 'error');
      }
      return false;
    } finally {
      setSaving(false);
    }
  };

  const checkChannel = async () => {
    if (!form || checking || saving) return;
    setChecking(true);
    setCheck(null);
    try {
      // Проверка всегда использует сохранённые настройки — сначала сохраняем изменения.
      if (dirty) {
        const ok = await save(false);
        if (!ok) return;
      }
      const res = await api.post<{ check: ChannelCheck; settings: AdminSettingsDto }>('/api/admin/settings/check-channel');
      setCheck(res.check);
      setOriginal(res.settings);
      setForm(settingsToForm(res.settings));
      haptic(res.check.ok ? 'success' : 'warning');
      toast(res.check.ok ? 'Канал доступен для публикации' : 'Канал пока недоступен', res.check.ok ? 'success' : 'error');
      await refreshShop();
    } catch (err) {
      haptic('error');
      toast(err instanceof Error ? err.message : 'Не удалось проверить канал.', 'error');
    } finally {
      setChecking(false);
    }
  };

  if (loading) {
    return (
      <section className="admin-section">
        <div className="admin-section-head">
          <div>
            <h2>Настройки</h2>
            <p>Магазин, контакты продавца и канал отзывов.</p>
          </div>
        </div>
        <div className="stack">
          <div className="skeleton" style={{ height: 200, borderRadius: 20 }} />
          <div className="skeleton" style={{ height: 240, borderRadius: 20 }} />
          <div className="skeleton" style={{ height: 240, borderRadius: 20 }} />
        </div>
      </section>
    );
  }

  if (loadError || !form) {
    return (
      <section className="admin-section">
        <div className="admin-section-head">
          <div>
            <h2>Настройки</h2>
            <p>Магазин, контакты продавца и канал отзывов.</p>
          </div>
        </div>
        <ErrorState message={loadError ?? 'Настройки не загружены.'} onRetry={() => void load()} />
      </section>
    );
  }

  return (
    <section className="admin-section">
      <div className="admin-section-head">
        <div>
          <h2>Настройки</h2>
          <p>Магазин, контакты продавца и канал отзывов. Изменения видны покупателям сразу после сохранения.</p>
        </div>
      </div>

      {formError ? (
        <div className="form-error form-error--block" role="alert" data-field="form">
          <Icon name="alert" size={18} />
          <span>{formError}</span>
        </div>
      ) : null}

      <div className="stack form-stack settings-stack">
        <section className="card form-card">
          <h2 className="form-section-title">Магазин</h2>
          <div className="form-field" data-field="shopName">
            <label htmlFor="set-shop-name">Название магазина</label>
            <input
              id="set-shop-name"
              type="text"
              value={form.shopName}
              maxLength={80}
              onChange={(e) => set('shopName', e.target.value)}
              className={errors.shopName ? 'is-invalid' : ''}
              aria-invalid={!!errors.shopName}
              placeholder="BOLEY SHOP"
            />
            <FieldError message={errors.shopName} />
          </div>
          <div className="form-field" data-field="welcomeText">
            <label htmlFor="set-welcome">Текст приветствия на главной</label>
            <textarea
              id="set-welcome"
              className={`textarea ${errors.welcomeText ? 'is-invalid' : ''}`}
              rows={3}
              maxLength={600}
              value={form.welcomeText}
              onChange={(e) => set('welcomeText', e.target.value)}
              placeholder="Кратко опишите магазин и как проходит покупка."
            />
            <div className="textarea-meta">
              <span>Показывается под заголовком на главной</span>
              <span>{form.welcomeText.length}/600</span>
            </div>
            <FieldError message={errors.welcomeText} />
          </div>
        </section>

        <section className="card form-card">
          <h2 className="form-section-title">Контакты продавца</h2>
          {!form.sellerContact.trim() ? (
            <InfoNote tone="warning" icon="alert">
              Основной контакт не указан. Без него кнопка «Перейти к администратору» не сможет открыть чат с продавцом, и покупка будет
              недоступна.
            </InfoNote>
          ) : null}
          <div className="form-field" data-field="sellerContact">
            <label htmlFor="set-seller">Основной контакт</label>
            <input
              id="set-seller"
              type="text"
              value={form.sellerContact}
              maxLength={120}
              onChange={(e) => set('sellerContact', e.target.value)}
              className={errors.sellerContact ? 'is-invalid' : ''}
              aria-invalid={!!errors.sellerContact}
              placeholder="@username или https://t.me/username"
              autoCapitalize="off"
              autoCorrect="off"
            />
            <p className="field-hint">Открывается по кнопке «Перейти к администратору» с готовым текстом о заказе.</p>
            <FieldError message={errors.sellerContact} />
          </div>
          <div className="form-field" data-field="sellerContactSecondary">
            <label htmlFor="set-seller2">
              Дополнительный контакт <span className="label-optional">(необязательно)</span>
            </label>
            <input
              id="set-seller2"
              type="text"
              value={form.sellerContactSecondary}
              maxLength={120}
              onChange={(e) => set('sellerContactSecondary', e.target.value)}
              className={errors.sellerContactSecondary ? 'is-invalid' : ''}
              aria-invalid={!!errors.sellerContactSecondary}
              placeholder="@username или https://t.me/username"
              autoCapitalize="off"
              autoCorrect="off"
            />
            <FieldError message={errors.sellerContactSecondary} />
          </div>
          <div className="form-field" data-field="supportContact">
            <label htmlFor="set-support">
              Поддержка <span className="label-optional">(необязательно)</span>
            </label>
            <input
              id="set-support"
              type="text"
              value={form.supportContact}
              maxLength={120}
              onChange={(e) => set('supportContact', e.target.value)}
              className={errors.supportContact ? 'is-invalid' : ''}
              aria-invalid={!!errors.supportContact}
              placeholder="@username или https://t.me/username"
              autoCapitalize="off"
              autoCorrect="off"
            />
            <p className="field-hint">Показывается в разделе «Помощь» и в подсказках, если нужна помощь с заказом.</p>
            <FieldError message={errors.supportContact} />
          </div>
        </section>

        <section className="card form-card">
          <h2 className="form-section-title">Канал отзывов</h2>
          <div className="form-field" data-field="reviewChannel">
            <label htmlFor="set-channel">Канал</label>
            <input
              id="set-channel"
              type="text"
              value={form.reviewChannel}
              maxLength={150}
              onChange={(e) => set('reviewChannel', e.target.value)}
              className={errors.reviewChannel ? 'is-invalid' : ''}
              aria-invalid={!!errors.reviewChannel}
              placeholder="@otz_boley или https://t.me/otz_boley"
              autoCapitalize="off"
              autoCorrect="off"
            />
            <p className="field-hint">
              Отзывы публикуются от имени бота. Бот должен быть администратором канала с правом публикации сообщений.
            </p>
            <FieldError message={errors.reviewChannel} />
          </div>
          <div className="form-field" data-field="reviewChannelId">
            <label htmlFor="set-channel-id">
              Числовой ID канала <span className="label-optional">(можно не заполнять)</span>
            </label>
            <input
              id="set-channel-id"
              type="text"
              inputMode="numeric"
              value={form.reviewChannelId}
              maxLength={30}
              onChange={(e) => set('reviewChannelId', e.target.value.replace(/[^\d-]/g, ''))}
              className={errors.reviewChannelId ? 'is-invalid' : ''}
              aria-invalid={!!errors.reviewChannelId}
              placeholder="-1001234567890"
              autoCapitalize="off"
              autoCorrect="off"
            />
            <p className="field-hint">
              Если оставить пустым, бот определит ID сам через getChat при первой публикации и сохранит его. Заполните вручную, только если
              хотите указать ID сразу.
            </p>
            <FieldError message={errors.reviewChannelId} />
          </div>

          <div className="channel-actions">
            <button type="button" className="btn btn-secondary" onClick={() => void checkChannel()} disabled={checking || saving}>
              {checking ? <Spinner size={18} /> : <Icon name="shield" size={18} />}
              {checking ? 'Проверяем канал…' : 'Проверить канал'}
            </button>
            <p className="field-hint">
              Бот проверит, что он администратор канала и может публиковать сообщения. Несохранённые изменения сначала будут сохранены.
            </p>
          </div>

          {check ? (
            <div className={`channel-check ${check.ok ? 'channel-check--ok' : 'channel-check--fail'}`} role="status">
              <span className="channel-check__icon">
                <Icon name={check.ok ? 'check' : 'alert'} size={20} />
              </span>
              <div>
                <strong>{check.ok ? 'Канал доступен для публикации' : 'Канал пока не готов'}</strong>
                <p>{check.message}</p>
                {check.channelId ? (
                  <p className="channel-check__meta">
                    {check.title ? `«${check.title}» · ` : ''}ID канала: <code>{check.channelId}</code>
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="switch-row">
            <div>
              <strong>Отзывы включены</strong>
              <p>Если выключить, покупатели увидят «Отзывы сейчас отключены администратором» и не смогут отправить отзыв.</p>
            </div>
            <Toggle checked={form.reviewsEnabled} onChange={(v) => set('reviewsEnabled', v)} label="Отзывы включены" />
          </div>

          <InfoNote tone="neutral" icon="info">
            Если бот не добавлен администратором в канал {form.reviewChannel || '@otz_boley'}, публикация завершится понятной ошибкой, а отзыв
            сохранится в админ-панели в разделе «Отзывы». Добавьте бота администратором канала с правом публикации сообщений и нажмите
            «Проверить канал».
          </InfoNote>
        </section>
      </div>

      <div className="form-footer form-footer--admin">
        <div className="form-footer__inner">
          <button type="button" className="btn btn-secondary" disabled={!dirty || saving || checking} onClick={() => original && (setForm(settingsToForm(original)), setErrors({}), setFormError(null), setCheck(null))}>
            Сбросить
          </button>
          <button type="button" className="btn btn-primary form-footer__submit" disabled={saving || checking || !dirty} onClick={() => void save(true)}>
            {saving ? <Spinner size={20} /> : <Icon name="check" size={19} />}
            {saving ? 'Сохраняем…' : dirty ? 'Сохранить настройки' : 'Изменений нет'}
          </button>
        </div>
      </div>
    </section>
  );
}
