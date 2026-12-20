import { useState } from 'react';
import { Spinner } from '../components/ui';
import { Icon } from '../icons';
import type { DevStatus } from '../types';

export function BootLoading({ text = 'Загружаем магазин…' }: { text?: string }) {
  return (
    <div className="boot-screen" role="status">
      <div className="boot-brand">
        <div className="brand-mark">
          <Icon name="bag" size={28} />
        </div>
        <p className="eyebrow">Telegram-магазин аккаунтов</p>
        <h1>Boley Store</h1>
      </div>
      <div className="boot-loading">
        <Spinner size={24} />
        <span>{text}</span>
      </div>
    </div>
  );
}

export function BootError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="boot-screen">
      <div className="boot-error">
        <div className="boot-error__icon">
          <Icon name="alert" size={28} />
        </div>
        <h1>Не удалось открыть приложение</h1>
        <p>{message}</p>
        <button type="button" className="btn btn-primary btn-block" onClick={onRetry}>
          <Icon name="refresh" size={19} /> Повторить
        </button>
        <p className="boot-error__hint">
          Если вы открыли сайт вне Telegram, откройте бота и нажмите кнопку меню. Вход в Mini App возможен только по подписи Telegram
          initData.
        </p>
      </div>
    </div>
  );
}

export function DevLoginScreen({
  dev,
  onLogin,
}: {
  dev: DevStatus;
  onLogin: (role: 'buyer' | 'admin', adminId?: string) => Promise<void>;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const login = async (key: string, role: 'buyer' | 'admin', adminId?: string) => {
    if (busy) return;
    setBusy(key);
    setError(null);
    try {
      await onLogin(role, adminId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось выполнить локальный вход.');
      setBusy(null);
    }
  };

  return (
    <div className="boot-screen boot-screen--dev">
      <div className="dev-login">
        <div className="brand-mark">
          <Icon name="bag" size={28} />
        </div>
        <p className="eyebrow">Локальная отладка Mini App</p>
        <h1>Вход в приложение</h1>
        <p className="dev-login__lead">
          Telegram не передал initData. Выберите роль — сервер выдаст подписанный тестовый initData, и приложение откроется так же, как
          внутри Telegram.
        </p>

        {error ? (
          <div className="form-error form-error--block" role="alert">
            <Icon name="alert" size={18} />
            <span>{error}</span>
          </div>
        ) : null}

        <div className="dev-roles">
          <button type="button" className="dev-role dev-role--primary" disabled={busy !== null} onClick={() => void login('buyer', 'buyer')}>
            <span className="dev-role__icon">
              {busy === 'buyer' ? <Spinner size={21} /> : <Icon name="user" size={22} />}
            </span>
            <span className="dev-role__text">
              <strong>Войти как покупатель</strong>
              <small>ID {dev.buyerId} · test_buyer · витрина без админ-прав</small>
            </span>
            <Icon name="chevron-right" size={19} />
          </button>

          <p className="dev-login__or">или</p>

          {dev.admins.map((adminId) => (
            <button
              key={adminId}
              type="button"
              className="dev-role"
              disabled={busy !== null}
              onClick={() => void login(`admin:${adminId}`, 'admin', adminId)}
            >
              <span className="dev-role__icon">
                {busy === `admin:${adminId}` ? <Spinner size={21} /> : <Icon name="shield" size={22} />}
              </span>
              <span className="dev-role__text">
                <strong>Войти как администратор</strong>
                <small>ID {adminId} · shop_admin · полный доступ к панели</small>
              </span>
              <Icon name="chevron-right" size={19} />
            </button>
          ))}
        </div>

        <div className="dev-login__note">
          <Icon name="info" size={18} />
          <p>
            Dev-вход работает только при <code>ALLOW_DEV_AUTH=true</code> и отключён в продакшене. В Telegram вход происходит
            автоматически по подписи initData. Сменить роль можно в профиле.
          </p>
        </div>
      </div>
    </div>
  );
}
