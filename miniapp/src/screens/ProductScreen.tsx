import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { CoverImage, ErrorState, InfoNote } from '../components/ui';
import { useApp } from '../context';
import { Icon } from '../icons';
import { copyToClipboard, haptic, openSellerChat } from '../telegram';
import type { AdminProduct, Product } from '../types';
import { formatNumber, formatRub, purchaseMessage } from '../utils';

export function ProductScreen({ productId }: { productId: number }) {
  const { back, push, toast, isAdmin, shop } = useApp();
  const [product, setProduct] = useState<Product | AdminProduct | null>(null);
  const [favorite, setFavorite] = useState(false);
  const [favoriteBusy, setFavoriteBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [productRes, favoritesRes] = await Promise.all([
        api.get<{ product: Product | AdminProduct }>(`/api/products/${productId}`),
        api.get<{ items: Product[] }>('/api/favorites'),
      ]);
      setProduct(productRes.product);
      setFavorite(favoritesRes.items.some((p) => p.id === productId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось открыть товар.');
    } finally {
      setLoading(false);
    }
  }, [productId]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleFavorite = async () => {
    if (!product || favoriteBusy) return;
    setFavoriteBusy(true);
    try {
      if (favorite) {
        await api.delete(`/api/favorites/${product.id}`);
        setFavorite(false);
        haptic('light');
        toast('Убрано из избранного', 'info');
      } else {
        await api.post(`/api/favorites/${product.id}`);
        setFavorite(true);
        haptic('success');
        toast('Добавлено в избранное', 'success');
      }
    } catch (err) {
      haptic('error');
      toast(err instanceof Error ? err.message : 'Не удалось изменить избранное.', 'error');
    } finally {
      setFavoriteBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="page page--nested screen">
        <div className="hero-skeleton">
          <div className="skeleton" style={{ width: '100%', height: '100%' }} />
        </div>
        <div className="content-pad">
          <div className="skeleton skeleton--line" style={{ width: '72%', height: 28 }} />
          <div className="skeleton skeleton--line" style={{ width: '45%', height: 24, marginTop: 14 }} />
          <div className="skeleton skeleton--line" style={{ width: '100%', height: 120, marginTop: 22, borderRadius: 20 }} />
        </div>
      </div>
    );
  }

  if (error || !product) {
    return (
      <div className="page page--nested screen">
        <header className="product-topbar product-topbar--plain">
          <button type="button" className="icon-btn" aria-label="Назад" onClick={() => { haptic('light'); back(); }}>
            <Icon name="arrow-left" size={22} />
          </button>
          <span>Товар</span>
          <span style={{ width: 42 }} />
        </header>
        <div className="content-pad">
          <ErrorState message={error ?? 'Товар не найден.'} onRetry={() => void load()} />
          <button type="button" className="btn btn-secondary btn-block" onClick={back}>
            Вернуться в каталог
          </button>
        </div>
      </div>
    );
  }

  const buyBlocked = !product.isPublic;
  const messageText = product.purchaseMessage || purchaseMessage(product);
  const sellerUrl = shop.sellerContactUrl;

  const buy = async () => {
    haptic('medium');
    if (!sellerUrl) {
      haptic('error');
      toast('Администратор ещё не указал контакт. Написать продавцу пока нельзя.', 'error');
      return;
    }
    const opened = openSellerChat(sellerUrl, messageText);
    if (!opened) {
      const copied = await copyToClipboard(messageText);
      toast(
        copied ? 'Чат не открылся автоматически. Текст сообщения скопирован.' : 'Не удалось открыть чат с администратором. Попробуйте ещё раз.',
        copied ? 'info' : 'error',
      );
    }
  };

  return (
    <div className="page product-page screen">
      <div className="product-hero">
        <CoverImage src={product.imageUrl} alt={product.title} className="product-hero__img" />
        <div className="product-hero__shade" aria-hidden="true" />
        <div className="product-hero__top">
          <button type="button" className="icon-btn icon-btn--on-photo" aria-label="Назад" onClick={() => { haptic('light'); back(); }}>
            <Icon name="arrow-left" size={22} />
          </button>
          {product.isPublic ? (
            <button
              type="button"
              className={`icon-btn icon-btn--on-photo ${favorite ? 'is-favorite' : ''}`}
              aria-label={favorite ? 'Убрать из избранного' : 'Добавить в избранное'}
              aria-pressed={favorite}
              disabled={favoriteBusy}
              onClick={() => void toggleFavorite()}
            >
              <Icon name="heart" size={21} filled={favorite} />
            </button>
          ) : null}
        </div>
      </div>

      <div className="product-body">
        {isAdmin && buyBlocked ? (
          <InfoNote tone="warning" icon="alert">
            {product.isDeleted
              ? 'Товар удалён и не виден покупателям.'
              : !product.isPublished
                ? 'Товар скрыт: публикация отключена или остаток равен нулю.'
                : !product.isAvailable
                  ? 'Товар скрыт: выключен тумблер «В наличии».'
                  : 'Товар недоступен для покупки.'}
          </InfoNote>
        ) : null}

        <h1 className="product-title">{product.title}</h1>

        <div className="product-prices">
          {product.paymentMethods.includes('card') && product.priceRub ? (
            <span className="product-price">{formatRub(product.priceRub)}</span>
          ) : null}
          {product.paymentMethods.includes('stars') && product.priceStars ? (
            <span className="product-price product-price--stars">
              <Icon name="star" size={18} /> {formatNumber(product.priceStars)} Stars
            </span>
          ) : null}
        </div>

        <div className="product-metrics">
          <span>
            <Icon name="eye" size={16} /> {formatNumber(product.viewsCount)} {product.viewsCount === 1 ? 'просмотр' : 'просмотров'}
          </span>
          <span>
            <Icon name="bag" size={16} /> {formatNumber(product.salesCount)} {product.salesCount === 1 ? 'продажа' : 'продаж'}
          </span>
        </div>

        {product.description ? (
          <section className="text-block">
            <h2>Описание</h2>
            <p>{product.description}</p>
          </section>
        ) : null}

        {product.extraInfo ? (
          <section className="text-block">
            <h2>Дополнительная информация</h2>
            <p>{product.extraInfo}</p>
          </section>
        ) : null}

        <section className="text-block">
          <h2>Характеристики</h2>
          <dl className="spec-table">
            <div>
              <dt>Страна</dt>
              <dd>{product.country}</dd>
            </div>
            <div>
              <dt>Год регистрации</dt>
              <dd>{product.regYear}</dd>
            </div>
            <div>
              <dt>Тип аккаунта</dt>
              <dd>{product.accountType === 'new' ? 'Новорег' : 'Старорег'}</dd>
            </div>
            <div>
              <dt>Telegram Premium</dt>
              <dd className={product.hasPremium ? 'spec-good' : ''}>{product.hasPremium ? 'Есть' : 'Нет'}</dd>
            </div>
            <div>
              <dt>Спам-блок</dt>
              <dd className={product.hasSpamBlock ? 'spec-warn' : 'spec-good'}>{product.hasSpamBlock ? 'Есть' : 'Нет'}</dd>
            </div>
          </dl>
        </section>

        <div className="stock-row">
          <span className="stock-row__label">
            <span className={`dot ${buyBlocked ? 'dot--muted' : 'dot--ok'}`} />
            {buyBlocked ? 'Нет в наличии' : `В наличии: ${formatNumber(product.stock)}`}
          </span>
          {!buyBlocked ? <span className="stock-row__hint">Покупка в чате с администратором</span> : null}
        </div>

        {buyBlocked ? (
          <button type="button" className="btn btn-disabled btn-block" disabled>
            Нет в наличии
          </button>
        ) : (
          <>
            {sellerUrl ? (
              <div className="preview-block">
                <p className="preview-block__label">Сообщение администратору</p>
                <p className="preview-block__text">{messageText}</p>
              </div>
            ) : (
              <InfoNote tone="warning" icon="alert">
                Администратор ещё не указал контакт. Покупка станет доступна после настройки.
              </InfoNote>
            )}
            <button type="button" className="btn btn-primary btn-block btn-lg" onClick={() => void buy()}>
              Купить
            </button>
            <p className="sheet-footnote">
              Нажимая «Купить», вы откроете личный чат с администратором. Готовое сообщение о товаре подставится в поле ввода. Оплата
              проходит в чате, без автоматических списаний.
            </p>
          </>
        )}

        {product.isPublic ? (
          <button
            type="button"
            className={`btn btn-secondary btn-block ${favorite ? 'is-favorite' : ''}`}
            disabled={favoriteBusy}
            onClick={() => void toggleFavorite()}
          >
            <Icon name="heart" size={19} filled={favorite} />
            {favorite ? 'В избранном' : 'Добавить в избранное'}
          </button>
        ) : null}

        <button type="button" className="link-btn product-help-link" onClick={() => push({ name: 'help' })}>
          <Icon name="help" size={17} /> Как проходит покупка
        </button>
      </div>
    </div>
  );
}
