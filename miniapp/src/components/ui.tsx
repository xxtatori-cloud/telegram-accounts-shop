import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from '../icons';
import type { Product } from '../types';
import { formatNumber, formatRub, productPriceSummary, type Tone } from '../utils';
import { copyToClipboard, haptic } from '../telegram';
import { useApp } from '../context';

export function Spinner({ size = 20, className = '' }: { size?: number; className?: string }) {
  return <Icon name="loader" size={size} className={`spin ${className}`.trim()} />;
}

export function Badge({
  tone = 'neutral',
  children,
  icon,
  className = '',
}: {
  tone?: Tone;
  children: ReactNode;
  icon?: IconName;
  className?: string;
}) {
  return (
    <span className={`badge badge--${tone} ${className}`.trim()}>
      {icon ? <Icon name={icon} size={13} strokeWidth={2} /> : null}
      {children}
    </span>
  );
}

export function ScreenHeader({
  title,
  subtitle,
  onBack,
  right,
}: {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  right?: ReactNode;
}) {
  return (
    <header className="screen-header">
      {onBack ? (
        <button
          type="button"
          className="icon-btn"
          aria-label="Назад"
          onClick={() => {
            haptic('light');
            onBack();
          }}
        >
          <Icon name="arrow-left" size={22} />
        </button>
      ) : null}
      <div className="screen-header__titles">
        <h1>{title}</h1>
        {subtitle ? <p>{subtitle}</p> : null}
      </div>
      {right ? <div className="screen-header__right">{right}</div> : null}
    </header>
  );
}

export function EmptyState({
  icon,
  title,
  text,
  action,
}: {
  icon: IconName;
  title: string;
  text?: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="empty-state__icon">
        <Icon name={icon} size={30} />
      </div>
      <h3>{title}</h3>
      {text ? <p>{text}</p> : null}
      {action ? <div className="empty-state__action">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="error-state" role="alert">
      <div className="error-state__icon">
        <Icon name="alert" size={22} />
      </div>
      <div>
        <p>{message}</p>
        {onRetry ? (
          <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
            Повторить
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`switch ${checked ? 'switch--on' : ''}`}
      onClick={() => {
        haptic('select');
        onChange(!checked);
      }}
    >
      <span className="switch__knob" />
    </button>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (next: T) => void;
  ariaLabel?: string;
}) {
  return (
    <div className="segmented" role="group" aria-label={ariaLabel}>
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          className={`segmented__item ${value === opt.value ? 'is-active' : ''}`}
          aria-pressed={value === opt.value}
          onClick={() => {
            haptic('select');
            onChange(opt.value);
          }}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

export function Chip({
  active,
  children,
  onClick,
  count,
}: {
  active: boolean;
  children: ReactNode;
  onClick: () => void;
  count?: number;
}) {
  return (
    <button
      type="button"
      className={`chip ${active ? 'is-active' : ''}`}
      aria-pressed={active}
      onClick={() => {
        haptic('select');
        onClick();
      }}
    >
      {children}
      {count !== undefined ? <span className="chip__count">{count}</span> : null}
    </button>
  );
}

export function CoverImage({ src, alt, className = '' }: { src: string | null; alt: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);
  if (!src || failed) {
    return (
      <div className={`cover-fallback ${className}`.trim()} role="img" aria-label={alt}>
        <Icon name="image" size={28} />
      </div>
    );
  }
  return <img className={className} src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} />;
}

export function ProductCard({
  product,
  onClick,
  action,
}: {
  product: Product;
  onClick: () => void;
  action?: ReactNode;
}) {
  return (
    <article className="product-card">
      <button
        type="button"
        className="product-card__main"
        onClick={() => {
          haptic('light');
          onClick();
        }}
      >
        <div className="product-card__cover">
          <CoverImage src={product.imageUrl} alt={product.title} className="product-card__img" />
          <span className="stock-pill">
            <span className="stock-pill__dot" />В наличии: {formatNumber(product.stock)}
          </span>
        </div>
        <div className="product-card__body">
          <h3 className="product-card__title">{product.title}</h3>
          <div className="product-card__prices">
            {product.paymentMethods.includes('card') && product.priceRub ? (
              <span className="price price--main">{formatRub(product.priceRub)}</span>
            ) : null}
            {product.paymentMethods.includes('stars') && product.priceStars ? (
              <span className="price price--stars">
                <Icon name="star" size={14} filled /> {formatNumber(product.priceStars)}
              </span>
            ) : null}
            {product.paymentMethods.length === 0 ? <span className="price price--main">{productPriceSummary(product)}</span> : null}
          </div>
          <p className="product-card__meta">
            {product.country} · {product.accountType === 'new' ? 'Новорег' : 'Старорег'} · {product.regYear}
          </p>
          {product.hasPremium || !product.hasSpamBlock ? (
            <div className="product-card__flags">
              {product.hasPremium ? <span className="flag">Premium</span> : null}
              {!product.hasSpamBlock ? <span className="flag">Без спам-блока</span> : null}
            </div>
          ) : null}
        </div>
      </button>
      {action ? <div className="product-card__action">{action}</div> : null}
    </article>
  );
}

export function ProductSkeleton() {
  return (
    <div className="product-card product-card--skeleton" aria-hidden="true">
      <div className="skeleton skeleton--cover" />
      <div className="product-card__body">
        <div className="skeleton skeleton--line" style={{ width: '78%', height: 18 }} />
        <div className="skeleton skeleton--line" style={{ width: '42%', height: 20, marginTop: 12 }} />
        <div className="skeleton skeleton--line" style={{ width: '64%', marginTop: 10 }} />
      </div>
    </div>
  );
}

export function CopyButton({ text, label = 'Скопировать', small = false }: { text: string; label?: string; small?: boolean }) {
  const { toast } = useApp();
  return (
    <button
      type="button"
      className={`btn btn-secondary btn-sm ${small ? 'btn-icon-only' : ''}`.trim()}
      aria-label={label}
      onClick={async (e) => {
        e.stopPropagation();
        const ok = await copyToClipboard(text);
        haptic(ok ? 'success' : 'error');
        toast(ok ? 'Скопировано' : 'Не удалось скопировать. Выделите текст вручную.', ok ? 'success' : 'error');
      }}
    >
      <Icon name="copy" size={16} />
      {small ? null : <span>{label}</span>}
    </button>
  );
}

export function BottomSheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  if (!open) return null;
  return createPortal(
    <div className="sheet-backdrop" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="sheet" role="dialog" aria-modal="true" aria-label={title ?? 'Нижний лист'}>
        <div className="sheet__handle" aria-hidden="true" />
        {title ? (
          <div className="sheet__header">
            <h2>{title}</h2>
            <button type="button" className="icon-btn icon-btn--small" aria-label="Закрыть" onClick={onClose}>
              <Icon name="x" size={20} />
            </button>
          </div>
        ) : null}
        {children}
      </section>
    </div>,
    document.body,
  );
}

export function FullScreenLoader({ text = 'Загрузка…' }: { text?: string }) {
  return (
    <div className="full-loader" role="status">
      <Spinner size={26} />
      <span>{text}</span>
    </div>
  );
}

export function InfoNote({ children, tone = 'neutral', icon = 'info' }: { children: ReactNode; tone?: 'neutral' | 'warning' | 'danger' | 'success'; icon?: IconName }) {
  return (
    <div className={`info-note info-note--${tone}`}>
      <Icon name={icon} size={18} />
      <div>{children}</div>
    </div>
  );
}

export function AccessDenied() {
  const { back } = useApp();
  return (
    <div className="page page--nested screen">
      <ScreenHeader title="Доступ ограничен" onBack={back} />
      <div className="content-pad">
        <EmptyState icon="shield" title="Только для администраторов" text="Этот раздел доступен только администраторам магазина." />
      </div>
    </div>
  );
}
