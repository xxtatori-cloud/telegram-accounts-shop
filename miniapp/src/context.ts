import { createContext, useContext } from 'react';
import type { MeResponse, Route, Shop, Tab } from './types';

export type ToastTone = 'success' | 'error' | 'info';

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmText?: string;
  cancelText?: string;
  tone?: 'default' | 'danger';
}

export interface AppContextValue {
  me: MeResponse;
  shop: Shop;
  isAdmin: boolean;
  isDev: boolean;
  tab: Tab;
  stack: Route[];
  refreshMe: () => Promise<void>;
  refreshShop: () => Promise<void>;
  toast: (message: string, tone?: ToastTone) => void;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  push: (route: Route) => void;
  replace: (route: Route) => void;
  back: () => void;
  setTab: (tab: Tab) => void;
  resetDevAuth: () => void;
}

export const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) throw new Error('AppContext is not available');
  return value;
}
