import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from './api';
import { AppContext, type AppContextValue, type ConfirmOptions, type ToastTone } from './context';
import { Icon, type IconName } from './icons';
import { AdminScreen } from './admin/AdminScreen';
import { FavoritesScreen } from './screens/FavoritesScreen';
import { HelpScreen } from './screens/HelpScreen';
import { HomeScreen } from './screens/HomeScreen';
import { OrderDetailScreen } from './screens/OrderDetailScreen';
import { ProductFormScreen } from './screens/ProductFormScreen';
import { ProductScreen } from './screens/ProductScreen';
import { ProfileScreen } from './screens/ProfileScreen';
import { PurchasesScreen } from './screens/PurchasesScreen';
import { ReviewScreen } from './screens/ReviewScreen';
import { SearchScreen } from './screens/SearchScreen';
import { getStartParam, getWebApp, haptic } from './telegram';
import type { AdminSection, MeResponse, Route, Shop, Tab } from './types';

const ADMIN_SECTIONS: AdminSection[] = ['moderation', 'orders', 'payments', 'stats', 'products', 'reviews', 'settings'];

/** Разбирает startapp-параметр глубокой ссылки в маршрут Mini App. */
export function routeFromStartParam(raw: string | null | undefined): { route?: Route; tab?: Tab } | null {
  if (!raw) return null;
  const value = raw.trim().replace(/^\/+/, '');
  if (!value) return null;
  const lower = value.toLowerCase();

  const productMatch = lower.match(/^product_(\d+)$/);
  if (productMatch) return { route: { name: 'product', productId: Number(productMatch[1]) } };

  const orderMatch = lower.match(/^order_(\d+)$/);
  if (orderMatch) return { route: { name: 'order', orderId: Number(orderMatch[1]) } };

  const reviewMatch = lower.match(/^review_(\d+)$/);
  if (reviewMatch) return { route: { name: 'review', orderId: Number(reviewMatch[1]) } };

  const adminProductMatch = lower.match(/^admin_product_(\d+)$/);
  if (adminProductMatch) return { route: { name: 'admin', section: 'products', focusProductId: Number(adminProductMatch[1]) } };

  if (lower === 'admin') return { route: { name: 'admin', section: 'moderation' } };
  if (lower.startsWith('admin_')) {
    const section = lower.slice('admin_'.length) as AdminSection;
    if (ADMIN_SECTIONS.includes(section)) return { route: { name: 'admin', section } };
  }

  if (lower === 'favorites') return { route: { name: 'favorites' } };
  if (lower === 'help') return { route: { name: 'help' } };
  if (lower === 'purchases' || lower === 'orders') return { tab: 'purchases' };
  if (lower === 'profile') return { tab: 'profile' };
  if (lower === 'search') return { tab: 'search' };
  if (lower === 'catalog' || lower === 'home' || lower === 'products' || lower === 'shop') return { tab: 'home' };
  return null;
}

interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

interface ConfirmState {
  options: ConfirmOptions;
}

function BottomNav({
  tab,
  onChange,
  pendingCount,
  isAdmin,
  onAdd,
}: {
  tab: Tab;
  onChange: (tab: Tab) => void;
  pendingCount: number;
  isAdmin: boolean;
  onAdd: () => void;
}) {
  const items: Array<{ id: Tab; label: string; icon: IconName }> = [
    { id: 'home', label: 'Каталог', icon: 'home' },
    { id: 'search', label: 'Поиск', icon: 'search' },
    { id: 'purchases', label: 'Покупки', icon: 'bag' },
    { id: 'profile', label: 'Профиль', icon: 'user' },
  ];
  const renderItem = (item: { id: Tab; label: string; icon: IconName }) => {
    const active = tab === item.id;
    return (
      <button
        key={item.id}
        type="button"
        className={`bottom-nav__item ${active ? 'is-active' : ''}`}
        aria-current={active ? 'page' : undefined}
        onClick={() => {
          if (!active) haptic('select');
          onChange(item.id);
        }}
      >
        <span className="bottom-nav__icon">
          <Icon name={item.icon} size={22} strokeWidth={active ? 2 : 1.75} />
          {item.id === 'purchases' && pendingCount > 0 ? <span className="bottom-nav__badge">{pendingCount > 9 ? '9+' : pendingCount}</span> : null}
        </span>
        <span>{item.label}</span>
      </button>
    );
  };
  return (
    <nav className={`bottom-nav ${isAdmin ? 'bottom-nav--admin' : ''}`} aria-label="Основная навигация">
      {items.slice(0, 2).map(renderItem)}
      {isAdmin ? (
        <button
          type="button"
          className="bottom-nav__fab"
          aria-label="Выставить аккаунт"
          onClick={() => {
            haptic('medium');
            onAdd();
          }}
        >
          <Icon name="plus" size={26} strokeWidth={2} />
        </button>
      ) : null}
      {items.slice(2).map(renderItem)}
    </nav>
  );
}

function ConfirmDialog({ state, onClose }: { state: ConfirmState | null; onClose: (result: boolean) => void }) {
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!state) return;
    confirmRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose(false);
      }
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [state, onClose]);

  if (!state) return null;
  const { options } = state;
  const danger = options.tone === 'danger';

  return createPortal(
    <div
      className="confirm-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose(false);
      }}
    >
      <div className="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby={options.message ? 'confirm-desc' : undefined}>
        <div className={`confirm-dialog__icon ${danger ? 'is-danger' : ''}`}>
          <Icon name={danger ? 'alert' : 'info'} size={23} />
        </div>
        <h2 id="confirm-title">{options.title}</h2>
        {options.message ? <p id="confirm-desc">{options.message}</p> : null}
        <div className="confirm-dialog__actions">
          <button type="button" className="btn btn-secondary" onClick={() => onClose(false)}>
            {options.cancelText ?? 'Отмена'}
          </button>
          <button ref={confirmRef} type="button" className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} onClick={() => onClose(true)}>
            {options.confirmText ?? 'Подтвердить'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function Shell({
  initialMe,
  initialShop,
  isDev,
  onResetDevAuth,
}: {
  initialMe: MeResponse;
  initialShop: Shop;
  isDev: boolean;
  onResetDevAuth: () => void;
}) {
  const [me, setMe] = useState<MeResponse>(initialMe);
  const [shop, setShop] = useState<Shop>(initialShop);
  const [tab, setTabState] = useState<Tab>('home');
  const [stack, setStack] = useState<Route[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const stackRef = useRef<Route[]>([]);
  const tabRef = useRef<Tab>('home');
  const confirmResolver = useRef<((value: boolean) => void) | null>(null);
  const toastId = useRef(0);
  const deepLinkApplied = useRef(false);

  const isAdmin = me.isAdmin;

  const commitStack = useCallback((next: Route[]) => {
    stackRef.current = next;
    setStack(next);
  }, []);

  const refreshMe = useCallback(async () => {
    try {
      const res = await api.get<MeResponse>('/api/me');
      setMe(res);
    } catch {
      // тихо игнорируем: следующие действия покажут ошибку
    }
  }, []);

  const refreshShop = useCallback(async () => {
    try {
      const res = await api.get<{ shop: Shop; reviewChannelUrl?: string }>('/api/shop');
      setShop((prev) => ({
        ...res.shop,
        reviewChannelUrl: res.shop.reviewChannelUrl || res.reviewChannelUrl || prev.reviewChannelUrl,
      }));
    } catch {
      // тихо игнорируем
    }
  }, []);

  const toast = useCallback((message: string, tone: ToastTone = 'info') => {
    const id = ++toastId.current;
    setToasts((prev) => [...prev.slice(-2), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, tone === 'error' ? 4800 : 3400);
  }, []);

  const confirm = useCallback((options: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      if (confirmResolver.current) confirmResolver.current(false);
      confirmResolver.current = resolve;
      setConfirmState({ options });
    });
  }, []);

  const closeConfirm = useCallback((result: boolean) => {
    setConfirmState(null);
    const resolve = confirmResolver.current;
    confirmResolver.current = null;
    resolve?.(result);
  }, []);

  const push = useCallback(
    (route: Route) => {
      const next = [...stackRef.current, route];
      commitStack(next);
      try {
        window.history.pushState({ shopDepth: next.length }, '');
      } catch {
        // history может быть недоступна в песочнице
      }
    },
    [commitStack],
  );

  const replace = useCallback(
    (route: Route) => {
      const prev = stackRef.current;
      if (prev.length === 0) {
        commitStack([route]);
        try {
          window.history.pushState({ shopDepth: 1 }, '');
        } catch {
          // ignore
        }
      } else {
        commitStack([...prev.slice(0, -1), route]);
      }
    },
    [commitStack],
  );

  const back = useCallback(() => {
    if (stackRef.current.length === 0) return;
    const state = window.history.state as { shopDepth?: number } | null;
    if (state?.shopDepth && state.shopDepth > 0) {
      window.history.back();
    } else {
      commitStack(stackRef.current.slice(0, -1));
    }
  }, [commitStack]);

  const setTab = useCallback(
    (next: Tab) => {
      tabRef.current = next;
      setTabState(next);
      if (stackRef.current.length > 0) commitStack([]);
      try {
        window.history.replaceState({ shopDepth: 0 }, '');
      } catch {
        // ignore
      }
    },
    [commitStack],
  );

  // Начальное состояние истории и обработка кнопки «Назад» браузера / Telegram.
  useEffect(() => {
    try {
      window.history.replaceState({ shopDepth: stackRef.current.length }, '');
    } catch {
      // ignore
    }
    const onPop = () => {
      if (stackRef.current.length > 0) {
        commitStack(stackRef.current.slice(0, -1));
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [commitStack]);

  // Глубокая ссылка из startapp (из Telegram или из адресной строки при отладке).
  useEffect(() => {
    if (deepLinkApplied.current) return;
    deepLinkApplied.current = true;
    const raw = initialMe.startParam || getStartParam();
    const target = routeFromStartParam(raw);
    if (!target) return;
    if (target.tab) {
      tabRef.current = target.tab;
      setTabState(target.tab);
    } else if (target.route) {
      commitStack([target.route]);
      try {
        window.history.pushState({ shopDepth: 1 }, '');
      } catch {
        // ignore
      }
    }
  }, [initialMe.startParam, commitStack]);

  // Кнопка «Назад» в шапке Telegram: показываем её только когда есть куда вернуться внутри Mini App.
  useEffect(() => {
    const bb = getWebApp()?.BackButton;
    if (!bb) return;
    const onBack = () => {
      if (stackRef.current.length > 0) back();
    };
    if (stack.length > 0) {
      bb.onClick(onBack);
      bb.show();
    } else {
      bb.hide();
    }
    return () => {
      bb.offClick(onBack);
    };
  }, [stack.length, back]);

  // Прокрутка вверх при смене вкладки или открытии вложенного экрана.
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [tab]);
  useEffect(() => {
    if (stack.length > 0) window.scrollTo({ top: 0, behavior: 'auto' });
  }, [stack.length]);

  // Обновляем счётчики профиля при переходе на вкладки, где они видны.
  useEffect(() => {
    if (tab === 'purchases' || tab === 'profile') void refreshMe();
  }, [tab, refreshMe]);

  const value: AppContextValue = useMemo(
    () => ({
      me,
      shop,
      isAdmin,
      isDev,
      tab,
      stack,
      refreshMe,
      refreshShop,
      toast,
      confirm,
      push,
      replace,
      back,
      setTab,
      resetDevAuth: onResetDevAuth,
    }),
    [me, shop, isAdmin, isDev, tab, stack, refreshMe, refreshShop, toast, confirm, push, replace, back, setTab, onResetDevAuth],
  );

  const current = stack.length > 0 ? stack[stack.length - 1]! : null;

  const renderTab = () => {
    switch (tab) {
      case 'home':
        return <HomeScreen />;
      case 'search':
        return <SearchScreen />;
      case 'purchases':
        return <PurchasesScreen />;
      case 'profile':
        return <ProfileScreen />;
    }
  };

  const renderRoute = (route: Route) => {
    switch (route.name) {
      case 'product':
        return <ProductScreen productId={route.productId} />;
      case 'order':
        return <OrderDetailScreen orderId={route.orderId} />;
      case 'favorites':
        return <FavoritesScreen />;
      case 'help':
        return <HelpScreen />;
      case 'review':
        return <ReviewScreen orderId={route.orderId} />;
      case 'product-form':
        return <ProductFormScreen productId={route.productId} />;
      case 'admin':
        return <AdminScreen section={route.section} focusProductId={route.focusProductId} />;
    }
  };

  return (
    <AppContext.Provider value={value}>
      <div className="app-root">
        <div className="app-shell">
          <main className="app-main">
            <div hidden={!!current}>{renderTab()}</div>
            {current ? <div className="stack-view">{renderRoute(current)}</div> : null}
          </main>
          {!current ? (
            <BottomNav tab={tab} onChange={setTab} pendingCount={me.stats.pendingOrders} isAdmin={isAdmin} onAdd={() => push({ name: 'product-form' })} />
          ) : null}
        </div>

        <div className="toast-stack" aria-live="polite" aria-atomic="false">
          {toasts.map((t) => (
            <div key={t.id} className={`toast toast--${t.tone}`} role="status">
              <Icon name={t.tone === 'success' ? 'check' : t.tone === 'error' ? 'alert' : 'info'} size={18} />
              <span>{t.message}</span>
            </div>
          ))}
        </div>

        <ConfirmDialog state={confirmState} onClose={closeConfirm} />
      </div>
    </AppContext.Provider>
  );
}
