import { useState } from 'react';
import { useApp } from '../context';
import { Icon, type IconName } from '../icons';
import { copyToClipboard, haptic, openTelegramUrl } from '../telegram';
import { initials } from '../utils';

export function ProfileScreen() {
  const { me, shop, isAdmin, isDev, setTab, push, resetDevAuth, toast } = useApp();
  const user = me.user;
  const [avatarFailed, setAvatarFailed] = useState(false);
  const name = [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || (user.username ? `@${user.username}` : 'Покупатель');

  const openLink = async (url: string | null, label: string) => {
    if (!url) {
      toast(`${label}: контакт не настроен.`, 'info');
      return;
    }
    if (!openTelegramUrl(url)) {
      const copied = await copyToClipboard(url);
      toast(copied ? 'Ссылка скопирована.' : 'Не удалось открыть ссылку.', copied ? 'info' : 'error');
    }
  };

  const menuItems: Array<{ icon: IconName; title: string; subtitle: string; onClick: () => void; accentIcon?: boolean }> = [
    {
      icon: 'bag',
      title: 'Мои покупки',
      subtitle: 'Заказы, коды входа и отзывы',
      onClick: () => setTab('purchases'),
    },
    {
      icon: 'heart',
      title: 'Избранное',
      subtitle: 'Товары, которые вы сохранили',
      onClick: () => push({ name: 'favorites' }),
    },
    {
      icon: 'help',
      title: 'Помощь',
      subtitle: 'Правила покупки, выдачи и контакты',
      onClick: () => push({ name: 'help' }),
    },
  ];

  return (
    <div className="page tab-page screen">
      <div className="profile-head">
        <div className="avatar">
          {user.photoUrl && !avatarFailed ? (
            <img src={user.photoUrl} alt={name} onError={() => setAvatarFailed(true)} />
          ) : (
            <span>{initials(user.firstName, user.lastName)}</span>
          )}
        </div>
        <div className="profile-head__info">
          <h1>{name}</h1>
          <p className="profile-username">{user.username ? `@${user.username}` : 'username не указан'}</p>
          <p className="profile-id">Telegram ID: {user.telegramId}</p>
        </div>
      </div>

      <div className="profile-stats">
        <button type="button" className="profile-stat" onClick={() => setTab('purchases')}>
          <strong>{me.stats.purchases}</strong>
          <span>Покупки</span>
        </button>
        <button type="button" className="profile-stat" onClick={() => push({ name: 'favorites' })}>
          <strong>{me.stats.favorites}</strong>
          <span>В избранном</span>
        </button>
        <div className="profile-stat profile-stat--static">
          <strong>{me.stats.confirmedPurchases}</strong>
          <span>Подтверждено</span>
        </div>
      </div>

      {isAdmin ? (
        <button
          type="button"
          className="admin-entry"
          onClick={() => {
            haptic('medium');
            push({ name: 'admin', section: 'moderation' });
          }}
        >
          <span className="admin-entry__icon">
            <Icon name="shield" size={23} />
          </span>
          <span className="admin-entry__text">
            <strong>Админ-панель</strong>
            <small>Товары, заказы, выдачи, отзывы и статистика</small>
          </span>
          <Icon name="chevron-right" size={20} />
        </button>
      ) : null}

      <nav className="menu-list" aria-label="Разделы профиля">
        {menuItems.map((item) => (
          <button key={item.title} type="button" className="menu-item" onClick={item.onClick}>
            <span className="menu-item__icon">
              <Icon name={item.icon} size={21} />
            </span>
            <span className="menu-item__text">
              <strong>{item.title}</strong>
              <small>{item.subtitle}</small>
            </span>
            <Icon name="chevron-right" size={19} />
          </button>
        ))}
      </nav>

      <div className="profile-links">
        {shop.reviewChannelUrl ? (
          <button type="button" className="link-btn" onClick={() => void openLink(shop.reviewChannelUrl, 'Канал отзывов')}>
            <Icon name="star" size={17} /> Канал отзывов {shop.reviewChannel}
            <Icon name="external" size={15} />
          </button>
        ) : null}
        {shop.supportContactUrl ? (
          <button type="button" className="link-btn" onClick={() => void openLink(shop.supportContactUrl, 'Поддержка')}>
            <Icon name="help" size={17} /> Связаться с поддержкой
          </button>
        ) : null}
      </div>

      <div className="profile-footer">
        <p>Версия приложения 1.0.0</p>
        <p>{shop.shopName} · аккаунты Telegram</p>
        {isDev ? (
          <button type="button" className="link-btn link-btn--muted" onClick={resetDevAuth}>
            Сменить режим входа (локальная отладка)
          </button>
        ) : null}
      </div>
    </div>
  );
}
