import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { ApiError, api } from '../api';
import { AccessDenied, ErrorState, InfoNote, ScreenHeader, Segmented, Spinner, Toggle } from '../components/ui';
import { useApp } from '../context';
import { Icon } from '../icons';
import { haptic } from '../telegram';
import type { AccountType, AdminProductDetail, DeliveryMode, PaymentMethod } from '../types';
import { COUNTRY_OPTIONS, digitsOnly, formatCardNumber, normalizePhoneInput, prepareImage } from '../utils';

interface FormState {
  title: string;
  description: string;
  extraInfo: string;
  imagePath: string;
  imageUrl: string;
  priceRub: string;
  priceStars: string;
  paymentMethods: PaymentMethod[];
  cardNumber: string;
  stock: string;
  isAvailable: boolean;
  hasPremium: boolean;
  hasSpamBlock: boolean;
  accountType: AccountType;
  country: string;
  customCountry: boolean;
  regYear: string;
  deliveryMode: DeliveryMode;
  loginPhone: string;
  manualPath: string;
  manualUrl: string;
  manualName: string;
}

const OTHER_COUNTRY = '__other__';
const years = Array.from({ length: new Date().getFullYear() - 1999 }, (_, i) => String(new Date().getFullYear() - i));

function initialState(): FormState {
  return {
    title: '',
    description: '',
    extraInfo: '',
    imagePath: '',
    imageUrl: '',
    priceRub: '',
    priceStars: '',
    paymentMethods: ['card'],
    cardNumber: '',
    stock: '1',
    isAvailable: true,
    hasPremium: false,
    hasSpamBlock: false,
    accountType: 'new',
    country: 'Россия',
    customCountry: false,
    regYear: String(new Date().getFullYear()),
    deliveryMode: 'auto',
    loginPhone: '',
    manualPath: '',
    manualUrl: '',
    manualName: '',
  };
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p className="field-error" role="alert">
      <Icon name="alert" size={15} /> {message}
    </p>
  );
}

function validate(form: FormState, hasExistingImage: boolean): Record<string, string> {
  const errors: Record<string, string> = {};
  const title = form.title.trim();
  if (title.length < 3 || title.length > 80) errors.title = 'Название должно быть от 3 до 80 символов.';
  if (form.description.trim().length > 2000) errors.description = 'Описание не должно превышать 2000 символов.';
  if (form.extraInfo.trim().length > 1000) errors.extraInfo = 'Дополнительная информация не должна превышать 1000 символов.';
  if (!form.imagePath && !hasExistingImage) errors.imagePath = 'Добавьте фото товара.';
  if (form.paymentMethods.length === 0) errors.paymentMethods = 'Выберите хотя бы один способ оплаты.';

  const rubFilled = form.priceRub.trim() !== '';
  if (rubFilled && (!/^\d+$/.test(form.priceRub) || Number(form.priceRub) <= 0)) {
    errors.priceRub = 'Цена должна быть целым числом больше 0.';
  }
  if (form.paymentMethods.includes('card')) {
    if (!rubFilled) errors.priceRub = errors.priceRub ?? 'Для оплаты картой укажите цену в рублях.';
    if (!/^\d{16}$/.test(form.cardNumber)) errors.cardNumber = 'Укажите номер карты из 16 цифр.';
  }
  if (form.paymentMethods.includes('stars')) {
    if (form.priceStars.trim() === '') errors.priceStars = 'Для оплаты Telegram Stars укажите цену в звёздах.';
    else if (!/^\d+$/.test(form.priceStars) || Number(form.priceStars) <= 0) errors.priceStars = 'Цена должна быть целым числом больше 0.';
  }
  if (form.priceStars.trim() !== '' && (!/^\d+$/.test(form.priceStars) || Number(form.priceStars) <= 0)) {
    errors.priceStars = 'Цена должна быть целым числом больше 0.';
  }
  if (!form.country.trim()) errors.country = 'Укажите страну регистрации.';
  if (!/^\d{4}$/.test(form.regYear) || Number(form.regYear) < 2000 || Number(form.regYear) > new Date().getFullYear()) {
    errors.regYear = 'Укажите год регистрации от 2000 до текущего года.';
  }
  const stockNum = Number(form.stock);
  if (form.stock.trim() === '' || !/^\d+$/.test(form.stock) || !Number.isInteger(stockNum) || stockNum < 0 || stockNum > 9999) {
    errors.stock = 'Укажите целое количество от 0 до 9999.';
  } else if (form.deliveryMode === 'auto' && stockNum > 1) {
    errors.stock = 'Для автоматической выдачи доступно не больше 1 шт.: один товар — один номер аккаунта.';
  }

  const phone = form.loginPhone.replace(/[\s\-()]/g, '').replace(/^\+/, '');
  if (form.deliveryMode === 'auto') {
    if (!form.loginPhone.trim()) errors.loginPhone = 'Для автоматической выдачи укажите номер аккаунта.';
    else if (!/^7\d{10}$/.test(phone)) errors.loginPhone = 'Укажите номер в формате +79991234567 или 79991234567.';
  } else if (form.loginPhone.trim() && !/^\d{7,15}$/.test(phone)) {
    errors.loginPhone = 'Укажите номер в международном формате, например +79991234567.';
  }
  return errors;
}

export function ProductFormScreen({ productId }: { productId?: number }) {
  const { back, replace, toast, confirm, isAdmin } = useApp();
  const isEdit = productId !== undefined;
  const [form, setForm] = useState<FormState>(initialState);
  const [original, setOriginal] = useState<AdminProductDetail | null>(null);
  const [loading, setLoading] = useState(isEdit);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [uploadingManual, setUploadingManual] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const manualInput = useRef<HTMLInputElement>(null);
  const previewUrlRef = useRef<string | null>(null);

  const applyProduct = (p: AdminProductDetail) => {
    setOriginal(p);
    setForm({
      title: p.title,
      description: p.description,
      extraInfo: p.extraInfo ?? '',
      imagePath: '',
      imageUrl: p.imageUrl ?? '',
      priceRub: p.priceRub !== null ? String(p.priceRub) : '',
      priceStars: p.priceStars !== null ? String(p.priceStars) : '',
      paymentMethods: p.paymentMethods.length ? p.paymentMethods : ['card'],
      cardNumber: (p.cardNumber ?? '').replace(/\D/g, ''),
      stock: String(p.stock),
      isAvailable: p.isAvailable,
      hasPremium: p.hasPremium,
      hasSpamBlock: p.hasSpamBlock,
      accountType: p.accountType,
      country: p.country,
      customCountry: !COUNTRY_OPTIONS.includes(p.country),
      regYear: String(p.regYear),
      deliveryMode: p.deliveryMode,
      loginPhone: p.loginPhone ?? '',
      manualPath: p.manualAttachmentPath ?? '',
      manualUrl: p.manualAttachmentUrl ?? '',
      manualName: p.manualAttachmentPath ? p.manualAttachmentPath.split('/').pop() ?? 'Файл' : '',
    });
  };

  const load = async () => {
    if (productId === undefined) return;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.get<{ product: AdminProductDetail }>(`/api/admin/products/${productId}`);
      applyProduct(res.product);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Не удалось загрузить товар.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    return () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => {
      if (!prev[key as string]) return prev;
      const next = { ...prev };
      delete next[key as string];
      return next;
    });
    setFormError(null);
  };

  const toggleMethod = (method: PaymentMethod) => {
    haptic('select');
    setForm((prev) => {
      const active = prev.paymentMethods.includes(method);
      const nextMethods = active ? prev.paymentMethods.filter((m) => m !== method) : [...prev.paymentMethods, method];
      if (!active && method === 'card' && !nextMethods.includes('stars') && prev.priceRub === '') {
        // просто оставляем поле пустым — валидация подскажет
      }
      return { ...prev, paymentMethods: nextMethods };
    });
    setErrors((prev) => {
      const next = { ...prev };
      delete next.paymentMethods;
      return next;
    });
  };

  const onPhotoPick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) {
      setErrors((prev) => ({ ...prev, imagePath: 'Файл слишком большой. Выберите изображение до 25 МБ.' }));
      return;
    }
    setUploadingPhoto(true);
    setErrors((prev) => {
      const next = { ...prev };
      delete next.imagePath;
      return next;
    });
    try {
      const prepared = await prepareImage(file, 1600, 0.86);
      const res = await api.upload<{ path: string; url: string }>('/api/admin/uploads', prepared.blob, 'photo.jpg');
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = prepared.previewUrl;
      setForm((prev) => ({ ...prev, imagePath: res.path, imageUrl: prepared.previewUrl }));
      toast('Фото загружено', 'success');
    } catch (err) {
      haptic('error');
      const message = err instanceof Error ? err.message : 'Не удалось загрузить фото.';
      setErrors((prev) => ({ ...prev, imagePath: message }));
      toast(message, 'error');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const onManualPick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setManualError(null);
    if (file.size > 20 * 1024 * 1024) {
      setManualError('Файл больше 20 МБ. Выберите файл меньше.');
      return;
    }
    setUploadingManual(true);
    try {
      const res = await api.upload<{ path: string; url: string; name: string; kind: 'image' | 'archive'; size: number }>(
        '/api/admin/uploads/manual',
        file,
        file.name || 'attachment',
      );
      setForm((prev) => ({ ...prev, manualPath: res.path, manualUrl: res.url, manualName: res.name || file.name }));
      toast('Файл прикреплён', 'success');
    } catch (err) {
      haptic('error');
      setManualError(err instanceof Error ? err.message : 'Не удалось загрузить файл.');
    } finally {
      setUploadingManual(false);
    }
  };

  const paymentHint = useMemo(() => {
    const parts: string[] = [];
    if (form.paymentMethods.includes('card')) parts.push('банковская карта');
    if (form.paymentMethods.includes('stars')) parts.push('Telegram Stars');
    return parts.join(' и ');
  }, [form.paymentMethods]);

  const submit = async () => {
    if (saving) return;
    const nextErrors = validate(form, !!original?.imageUrl);
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      setFormError('Проверьте выделенные поля и исправьте ошибки.');
      haptic('error');
      const firstKey = Object.keys(nextErrors)[0];
      document.querySelector(`[data-field="${firstKey}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    const payload: Record<string, unknown> = {
      title: form.title.trim(),
      description: form.description.trim(),
      extraInfo: form.extraInfo.trim() || null,
      priceRub: form.priceRub.trim() ? Number(form.priceRub) : null,
      priceStars: form.priceStars.trim() ? Number(form.priceStars) : null,
      paymentMethods: form.paymentMethods,
      cardNumber: form.paymentMethods.includes('card') ? form.cardNumber : null,
      stock: Number(form.stock),
      isAvailable: form.isAvailable,
      hasPremium: form.hasPremium,
      hasSpamBlock: form.hasSpamBlock,
      accountType: form.accountType,
      country: form.country.trim(),
      regYear: Number(form.regYear),
      deliveryMode: form.deliveryMode,
      loginPhone: form.loginPhone.trim() || null,
      manualAttachmentPath: form.deliveryMode === 'manual' && form.manualPath ? form.manualPath : null,
    };
    if (form.imagePath) payload.imagePath = form.imagePath;

    setSaving(true);
    setFormError(null);
    try {
      const res = isEdit
        ? await api.patch<{ product: AdminProductDetail }>(`/api/admin/products/${productId}`, payload)
        : await api.post<{ product: AdminProductDetail }>('/api/admin/products', payload);
      haptic('success');
      toast(isEdit ? 'Изменения сохранены' : 'Товар создан', 'success');
      replace({ name: 'admin', section: 'products', focusProductId: res.product.id });
    } catch (err) {
      haptic('error');
      if (err instanceof ApiError) {
        if (err.fields) setErrors(err.fields);
        setFormError(err.message);
      } else {
        setFormError('Не удалось сохранить товар. Попробуйте ещё раз.');
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSaving(false);
    }
  };

  const cancel = async () => {
    if (saving) return;
    const ok = await confirm({
      title: 'Выйти из формы?',
      message: 'Несохранённые изменения будут потеряны.',
      confirmText: 'Выйти',
      cancelText: 'Продолжить',
      tone: 'danger',
    });
    if (ok) back();
  };

  if (!isAdmin) return <AccessDenied />;

  if (loading) {
    return (
      <div className="page page--nested screen">
        <ScreenHeader title="Редактирование товара" onBack={back} />
        <div className="content-pad stack">
          <div className="skeleton" style={{ height: 280, borderRadius: 20 }} />
          <div className="skeleton" style={{ height: 220, borderRadius: 20 }} />
          <div className="skeleton" style={{ height: 200, borderRadius: 20 }} />
        </div>
      </div>
    );
  }

  if (loadError || (isEdit && !original)) {
    return (
      <div className="page page--nested screen">
        <ScreenHeader title="Редактирование товара" onBack={back} />
        <div className="content-pad">
          <ErrorState message={loadError ?? 'Товар не найден.'} onRetry={() => void load()} />
          <button type="button" className="btn btn-secondary btn-block" onClick={back}>
            Назад
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="page page--nested page--form screen">
      <ScreenHeader
        title={isEdit ? 'Редактирование товара' : 'Новый товар'}
        subtitle={isEdit ? `${original?.title ?? ''}` : 'Заполните поля и опубликуйте товар'}
        onBack={() => void cancel()}
      />

      <div className="content-pad stack form-stack">
        {formError ? (
          <div className="form-error form-error--block" role="alert" data-field="form">
            <Icon name="alert" size={18} />
            <span>{formError}</span>
          </div>
        ) : null}

        <section className="card form-card">
          <h2 className="form-section-title">Основное</h2>
          <div className="form-field" data-field="title">
            <label htmlFor="pf-title">Название аккаунта</label>
            <input
              id="pf-title"
              type="text"
              value={form.title}
              maxLength={80}
              onChange={(e) => set('title', e.target.value)}
              placeholder="Например, Аккаунт Россия Новорег"
              className={errors.title ? 'is-invalid' : ''}
              aria-invalid={!!errors.title}
            />
            <FieldError message={errors.title} />
          </div>

          <div className="form-field" data-field="description">
            <label htmlFor="pf-description">Описание</label>
            <textarea
              id="pf-description"
              className={`textarea ${errors.description ? 'is-invalid' : ''}`}
              rows={4}
              maxLength={2000}
              value={form.description}
              onChange={(e) => set('description', e.target.value)}
              placeholder="Что важно знать об аккаунте. Переносы строк сохраняются."
            />
            <div className="textarea-meta">
              <span>До 2000 символов</span>
              <span>{form.description.length}/2000</span>
            </div>
            <FieldError message={errors.description} />
          </div>

          <div className="form-field" data-field="extraInfo">
            <label htmlFor="pf-extra">Дополнительная информация</label>
            <textarea
              id="pf-extra"
              className={`textarea ${errors.extraInfo ? 'is-invalid' : ''}`}
              rows={3}
              maxLength={1000}
              value={form.extraInfo}
              onChange={(e) => set('extraInfo', e.target.value)}
              placeholder="Необязательно. Например, условия выдачи или примечание."
            />
            <div className="textarea-meta">
              <span>Необязательно</span>
              <span>{form.extraInfo.length}/1000</span>
            </div>
            <FieldError message={errors.extraInfo} />
          </div>

          <div className="form-field" data-field="imagePath">
            <span className="form-label">Фото товара</span>
            <input ref={photoInput} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => void onPhotoPick(e)} />
            {form.imageUrl ? (
              <div className="photo-preview">
                <img src={form.imageUrl} alt="Фото товара" />
                {uploadingPhoto ? (
                  <div className="photo-preview__loading">
                    <Spinner size={24} />
                  </div>
                ) : null}
              </div>
            ) : (
              <button type="button" className="photo-empty" onClick={() => photoInput.current?.click()} disabled={uploadingPhoto}>
                {uploadingPhoto ? <Spinner size={24} /> : <Icon name="image" size={28} />}
                <strong>{uploadingPhoto ? 'Загружаем фото…' : 'Добавить фото'}</strong>
                <span>JPEG, PNG или WebP. Сжимаем до 1600px на устройстве</span>
              </button>
            )}
            {form.imageUrl ? (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => photoInput.current?.click()} disabled={uploadingPhoto}>
                {uploadingPhoto ? <Spinner size={16} /> : <Icon name="upload" size={16} />} Заменить фото
              </button>
            ) : null}
            <p className="field-hint">Одно фото обязательно. Пропорция карточки в каталоге — 4:3.</p>
            <FieldError message={errors.imagePath} />
          </div>
        </section>

        <section className="card form-card">
          <h2 className="form-section-title">Цена и оплата</h2>
          <div className="form-grid-2">
            <div className="form-field" data-field="priceRub">
              <label htmlFor="pf-price-rub">Цена в рублях</label>
              <div className="input-suffix">
                <input
                  id="pf-price-rub"
                  type="text"
                  inputMode="numeric"
                  value={form.priceRub}
                  onChange={(e) => set('priceRub', digitsOnly(e.target.value, 7))}
                  placeholder="150"
                  className={errors.priceRub ? 'is-invalid' : ''}
                  aria-invalid={!!errors.priceRub}
                />
                <span>₽</span>
              </div>
              <FieldError message={errors.priceRub} />
            </div>
            <div className="form-field" data-field="priceStars">
              <label htmlFor="pf-price-stars">Цена в Telegram Stars</label>
              <div className="input-suffix">
                <input
                  id="pf-price-stars"
                  type="text"
                  inputMode="numeric"
                  value={form.priceStars}
                  onChange={(e) => set('priceStars', digitsOnly(e.target.value, 7))}
                  placeholder="75"
                  className={errors.priceStars ? 'is-invalid' : ''}
                  aria-invalid={!!errors.priceStars}
                />
                <span>Stars</span>
              </div>
              <p className="field-hint">Для Stars цена в рублях необязательна — её можно указать для справки.</p>
              <FieldError message={errors.priceStars} />
            </div>
          </div>

          <div className="form-field" data-field="paymentMethods">
            <span className="form-label">Способы оплаты</span>
            <div className="toggle-cards" role="group" aria-label="Способы оплаты">
              <button
                type="button"
                className={`toggle-card ${form.paymentMethods.includes('card') ? 'is-active' : ''}`}
                aria-pressed={form.paymentMethods.includes('card')}
                onClick={() => toggleMethod('card')}
              >
                <Icon name="card" size={20} />
                <span>Банковская карта</span>
                <span className="toggle-card__check">
                  <Icon name="check" size={15} strokeWidth={2.3} />
                </span>
              </button>
              <button
                type="button"
                className={`toggle-card ${form.paymentMethods.includes('stars') ? 'is-active' : ''}`}
                aria-pressed={form.paymentMethods.includes('stars')}
                onClick={() => toggleMethod('stars')}
              >
                <Icon name="star" size={20} />
                <span>Telegram Stars</span>
                <span className="toggle-card__check">
                  <Icon name="check" size={15} strokeWidth={2.3} />
                </span>
              </button>
            </div>
            <p className="field-hint">Покупатель сможет выбрать любой из отмеченных способов: {paymentHint || 'способ не выбран'}.</p>
            <FieldError message={errors.paymentMethods} />
          </div>

          {form.paymentMethods.includes('card') ? (
            <div className="form-field" data-field="cardNumber">
              <label htmlFor="pf-card">Номер банковской карты</label>
              <input
                id="pf-card"
                type="text"
                inputMode="numeric"
                value={formatCardNumber(form.cardNumber)}
                onChange={(e) => set('cardNumber', digitsOnly(e.target.value, 16))}
                placeholder="0000 0000 0000 0000"
                className={errors.cardNumber ? 'is-invalid' : ''}
                aria-invalid={!!errors.cardNumber}
                autoComplete="off"
              />
              <p className="field-hint">Виден только администраторам. Покупателю номер карты в тексте не раскрывается.</p>
              <FieldError message={errors.cardNumber} />
            </div>
          ) : null}
        </section>

        <section className="card form-card">
          <h2 className="form-section-title">Характеристики</h2>
          <div className="form-grid-2">
            <div className="form-field">
              <span className="form-label">Telegram Premium</span>
              <Segmented
                ariaLabel="Telegram Premium"
                value={form.hasPremium ? 'yes' : 'no'}
                onChange={(v) => set('hasPremium', v === 'yes')}
                options={[
                  { value: 'no', label: 'Нет' },
                  { value: 'yes', label: 'Есть' },
                ]}
              />
            </div>
            <div className="form-field">
              <span className="form-label">Спам-блок</span>
              <Segmented
                ariaLabel="Спам-блок"
                value={form.hasSpamBlock ? 'yes' : 'no'}
                onChange={(v) => set('hasSpamBlock', v === 'yes')}
                options={[
                  { value: 'no', label: 'Нет' },
                  { value: 'yes', label: 'Есть' },
                ]}
              />
            </div>
          </div>

          <div className="form-field">
            <span className="form-label">Тип аккаунта</span>
            <Segmented
              ariaLabel="Тип аккаунта"
              value={form.accountType}
              onChange={(v) => set('accountType', v)}
              options={[
                { value: 'new', label: 'Новорег' },
                { value: 'old', label: 'Старорег' },
              ]}
            />
          </div>

          <div className="form-field" data-field="country">
            <label htmlFor="pf-country-select">Страна регистрации</label>
            <div className="select-wrap">
              <select
                id="pf-country-select"
                value={form.customCountry ? OTHER_COUNTRY : form.country}
                onChange={(e) => {
                  const value = e.target.value;
                  if (value === OTHER_COUNTRY) {
                    setForm((prev) => ({ ...prev, customCountry: true, country: COUNTRY_OPTIONS.includes(prev.country) ? '' : prev.country }));
                    setErrors((prev) => {
                      const next = { ...prev };
                      delete next.country;
                      return next;
                    });
                  } else {
                    setForm((prev) => ({ ...prev, customCountry: false, country: value }));
                    setErrors((prev) => {
                      const next = { ...prev };
                      delete next.country;
                      return next;
                    });
                  }
                }}
              >
                {COUNTRY_OPTIONS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
                <option value={OTHER_COUNTRY}>Другая страна…</option>
              </select>
              <Icon name="chevron-down" size={18} />
            </div>
            {form.customCountry ? (
              <input
                type="text"
                value={form.country}
                maxLength={60}
                onChange={(e) => set('country', e.target.value)}
                placeholder="Название страны"
                className={`${errors.country ? 'is-invalid' : ''}`}
                aria-label="Название страны"
                style={{ marginTop: 10 }}
              />
            ) : null}
            <FieldError message={errors.country} />
          </div>

          <div className="form-field" data-field="regYear">
            <label htmlFor="pf-year">Год регистрации</label>
            <div className="select-wrap">
              <select
                id="pf-year"
                value={form.regYear}
                onChange={(e) => set('regYear', e.target.value)}
                className={errors.regYear ? 'is-invalid' : ''}
              >
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
              <Icon name="chevron-down" size={18} />
            </div>
            <FieldError message={errors.regYear} />
          </div>
        </section>

        <section className="card form-card">
          <h2 className="form-section-title">Выдача аккаунта</h2>
          <div className="delivery-options" role="radiogroup" aria-label="Способ выдачи">
            <button
              type="button"
              role="radio"
              aria-checked={form.deliveryMode === 'auto'}
              className={`pay-option ${form.deliveryMode === 'auto' ? 'is-active' : ''}`}
              onClick={() => {
                haptic('select');
                setForm((prev) => ({
                  ...prev,
                  deliveryMode: 'auto',
                  stock: /^\d+$/.test(prev.stock) && Number(prev.stock) > 1 ? '1' : prev.stock,
                  manualPath: prev.manualPath,
                }));
                setErrors((prev) => {
                  const next = { ...prev };
                  delete next.stock;
                  delete next.loginPhone;
                  return next;
                });
              }}
            >
              <span className="pay-option__icon">
                <Icon name="key" size={22} />
              </span>
              <span className="pay-option__text">
                <strong>Автоматически: номер и код</strong>
                <small>Программа доступа привяжет вход, бот выдаст номер и перешлёт код</small>
              </span>
              <span className="radio-dot" aria-hidden="true" />
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={form.deliveryMode === 'manual'}
              className={`pay-option ${form.deliveryMode === 'manual' ? 'is-active' : ''}`}
              onClick={() => {
                haptic('select');
                set('deliveryMode', 'manual');
                setErrors((prev) => {
                  const next = { ...prev };
                  delete next.loginPhone;
                  return next;
                });
              }}
            >
              <span className="pay-option__icon">
                <Icon name="send" size={22} />
              </span>
              <span className="pay-option__text">
                <strong>Вручную: QR-код или TData</strong>
                <small>Выдаёте аккаунт сами в личном чате, автоматика не запускается</small>
              </span>
              <span className="radio-dot" aria-hidden="true" />
            </button>
          </div>

          <div className="form-field" data-field="loginPhone">
            <label htmlFor="pf-phone">Номер аккаунта {form.deliveryMode === 'manual' ? <span className="label-optional">(необязательно)</span> : null}</label>
            <div className="input-with-icon">
              <Icon name="phone" size={18} />
              <input
                id="pf-phone"
                type="tel"
                inputMode="tel"
                value={form.loginPhone}
                onChange={(e) => set('loginPhone', normalizePhoneInput(e.target.value))}
                placeholder="+79991234567"
                className={errors.loginPhone ? 'is-invalid' : ''}
                aria-invalid={!!errors.loginPhone}
                autoComplete="off"
              />
            </div>
            <p className="field-hint">
              {form.deliveryMode === 'auto'
                ? 'На этот номер придёт код входа при привязке. Номер увидит покупатель только после подтверждения заказа.'
                : 'Можно сохранить для себя. Для ручной выдачи номер не обязателен.'}
            </p>
            <FieldError message={errors.loginPhone} />
          </div>

          {form.deliveryMode === 'manual' ? (
            <div className="form-field">
              <span className="form-label">QR-код или архив TData <span className="label-optional">(необязательно)</span></span>
              <input
                ref={manualInput}
                type="file"
                accept=".zip,application/zip,image/png,image/jpeg,image/webp"
                hidden
                onChange={(e) => void onManualPick(e)}
              />
              {form.manualPath ? (
                <div className="file-chip">
                  <span className="file-chip__icon">
                    <Icon name={form.manualPath.endsWith('.zip') ? 'package' : 'image'} size={20} />
                  </span>
                  <span className="file-chip__text">
                    <strong>{form.manualName || 'Файл'}</strong>
                    <small>{form.manualPath.endsWith('.zip') ? 'Архив TData' : 'Изображение QR-кода'}</small>
                  </span>
                  {form.manualUrl ? (
                    <a href={form.manualUrl} target="_blank" rel="noreferrer" className="icon-btn icon-btn--small" aria-label="Открыть файл">
                      <Icon name="external" size={17} />
                    </a>
                  ) : null}
                  <button
                    type="button"
                    className="icon-btn icon-btn--small"
                    aria-label="Убрать файл"
                    onClick={() => setForm((prev) => ({ ...prev, manualPath: '', manualUrl: '', manualName: '' }))}
                  >
                    <Icon name="x" size={17} />
                  </button>
                </div>
              ) : (
                <button type="button" className="upload-box" onClick={() => manualInput.current?.click()} disabled={uploadingManual}>
                  {uploadingManual ? <Spinner size={22} /> : <Icon name="upload" size={22} />}
                  <span>
                    <strong>{uploadingManual ? 'Загружаем файл…' : 'Прикрепить файл'}</strong>
                    <small>PNG, JPEG, WebP или ZIP с TData. До 20 МБ.</small>
                  </span>
                </button>
              )}
              {form.manualPath ? (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => manualInput.current?.click()} disabled={uploadingManual}>
                  {uploadingManual ? <Spinner size={16} /> : <Icon name="upload" size={16} />} Заменить файл
                </button>
              ) : null}
              <p className="field-hint">Файл видят только администраторы. Автоматическая выдача для ручного способа не запускается.</p>
              {manualError ? (
                <p className="field-error" role="alert">
                  <Icon name="alert" size={15} /> {manualError}
                </p>
              ) : null}
            </div>
          ) : (
            <InfoNote tone="neutral" icon="key">
              После сохранения откроется карточка товара в админ-панели. Нажмите там «Запросить код», введите код из Telegram и нажмите
              «Войти» — вход будет привязан. Пока вход не привязан, подтверждать заказы на этот товар нельзя.
            </InfoNote>
          )}

          {isEdit && original?.deliveryMode === 'auto' && original.accessState !== 'empty' && original.accessState !== 'sold' ? (
            <InfoNote tone="warning" icon="alert">
              Вход уже привязан. Изменение номера аккаунта или способа выдачи сбросит привязку — код придётся запросить заново.
            </InfoNote>
          ) : null}
        </section>

        <section className="card form-card">
          <h2 className="form-section-title">Наличие</h2>
          <div className="form-field" data-field="stock">
            <label htmlFor="pf-stock">Количество в наличии</label>
            <input
              id="pf-stock"
              type="text"
              inputMode="numeric"
              value={form.stock}
              onChange={(e) => {
                const raw = digitsOnly(e.target.value, 4);
                const next = form.deliveryMode === 'auto' && raw !== '' ? String(Math.min(1, Number(raw))) : raw;
                set('stock', next);
              }}
              placeholder="1"
              className={errors.stock ? 'is-invalid' : ''}
              aria-invalid={!!errors.stock}
            />
            <p className="field-hint">
              {form.deliveryMode === 'auto'
                ? 'Для автоматической выдачи — 0 или 1 шт.: один товар соответствует одному номеру аккаунта.'
                : 'От 0 до 9999. При остатке 0 товар автоматически скрывается из каталога.'}
            </p>
            <FieldError message={errors.stock} />
          </div>
          <div className="switch-row">
            <div>
              <strong>В наличии</strong>
              <p>Если выключить, товар будет скрыт из каталога, но останется в админке.</p>
            </div>
            <Toggle checked={form.isAvailable} onChange={(v) => set('isAvailable', v)} label="В наличии" />
          </div>
        </section>
      </div>

      <div className="form-footer">
        <div className="form-footer__inner">
          <button type="button" className="btn btn-secondary" onClick={() => void cancel()} disabled={saving}>
            Отмена
          </button>
          <button type="button" className="btn btn-primary form-footer__submit" onClick={() => void submit()} disabled={saving || uploadingPhoto || uploadingManual}>
            {saving ? <Spinner size={20} /> : <Icon name={isEdit ? 'check' : 'upload'} size={19} />}
            {saving ? 'Сохраняем…' : isEdit ? 'Сохранить изменения' : 'Опубликовать'}
          </button>
        </div>
      </div>
    </div>
  );
}
