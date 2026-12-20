import { useCallback, useEffect, useRef, useState } from 'react';
import { api, publicRequest, setAuthInitData } from './api';
import { Shell } from './Shell';
import { BootError, BootLoading, DevLoginScreen } from './screens/BootScreens';
import { getTelegramInitData, initTelegramChrome } from './telegram';
import type { DevStatus, MeResponse, Shop } from './types';

const DEV_STORAGE_KEY = 'tgshop_dev_init_data';

type BootState =
  | { status: 'loading' }
  | { status: 'dev'; dev: DevStatus }
  | { status: 'error'; message: string }
  | { status: 'ready'; me: MeResponse; shop: Shop; isDev: boolean };

async function fetchShop(): Promise<Shop> {
  const res = await api.get<{ shop: Shop; reviewChannelUrl?: string }>('/api/shop');
  return {
    ...res.shop,
    reviewChannelUrl: res.shop.reviewChannelUrl || res.reviewChannelUrl || '',
  };
}

export function App() {
  const [boot, setBoot] = useState<BootState>({ status: 'loading' });
  const bootSeq = useRef(0);

  const start = useCallback(async () => {
    const seq = ++bootSeq.current;
    setBoot({ status: 'loading' });
    initTelegramChrome();

    const tgInit = getTelegramInitData();
    let initData = '';
    let usingDev = false;

    if (tgInit) {
      initData = tgInit;
    } else {
      const saved = localStorage.getItem(DEV_STORAGE_KEY);
      if (saved) {
        initData = saved;
        usingDev = true;
      } else {
        try {
          const dev = await publicRequest<DevStatus>('GET', '/api/dev/status');
          if (seq !== bootSeq.current) return;
          if (dev.enabled) {
            setBoot({ status: 'dev', dev });
            return;
          }
          setBoot({
            status: 'error',
            message: 'Вход в Mini App возможен только из Telegram: сервер не получил подпись initData. Откройте бота и нажмите кнопку меню.',
          });
          return;
        } catch (err) {
          if (seq !== bootSeq.current) return;
          setBoot({ status: 'error', message: err instanceof Error ? err.message : 'Сервер недоступен. Попробуйте позже.' });
          return;
        }
      }
    }

    setAuthInitData(initData);
    try {
      const [me, shop] = await Promise.all([api.get<MeResponse>('/api/me'), fetchShop()]);
      if (seq !== bootSeq.current) return;
      setBoot({ status: 'ready', me, shop, isDev: usingDev });
    } catch (err) {
      if (seq !== bootSeq.current) return;
      if (usingDev) {
        // Сохранённый dev-initData мог устареть — возвращаемся к выбору роли.
        localStorage.removeItem(DEV_STORAGE_KEY);
        setAuthInitData('');
        try {
          const dev = await publicRequest<DevStatus>('GET', '/api/dev/status');
          if (seq !== bootSeq.current) return;
          if (dev.enabled) {
            setBoot({ status: 'dev', dev });
            return;
          }
        } catch {
          // покажем общую ошибку ниже
        }
      }
      setBoot({ status: 'error', message: err instanceof Error ? err.message : 'Не удалось загрузить данные магазина.' });
    }
  }, []);

  useEffect(() => {
    void start();
  }, [start]);

  const devLogin = useCallback(async (role: 'buyer' | 'admin', adminId?: string) => {
    const res = await publicRequest<{ initData: string }>('POST', '/api/dev/auth', { as: role, adminId });
    localStorage.setItem(DEV_STORAGE_KEY, res.initData);
    setAuthInitData(res.initData);
    try {
      const [me, shop] = await Promise.all([api.get<MeResponse>('/api/me'), fetchShop()]);
      setBoot({ status: 'ready', me, shop, isDev: true });
    } catch (err) {
      localStorage.removeItem(DEV_STORAGE_KEY);
      setAuthInitData('');
      throw err;
    }
  }, []);

  const resetDevAuth = useCallback(() => {
    localStorage.removeItem(DEV_STORAGE_KEY);
    setAuthInitData('');
    void start();
  }, [start]);

  if (boot.status === 'loading') return <BootLoading />;
  if (boot.status === 'dev') return <DevLoginScreen dev={boot.dev} onLogin={devLogin} />;
  if (boot.status === 'error') return <BootError message={boot.message} onRetry={() => void start()} />;
  return <Shell initialMe={boot.me} initialShop={boot.shop} isDev={boot.isDev} onResetDevAuth={resetDevAuth} />;
}
