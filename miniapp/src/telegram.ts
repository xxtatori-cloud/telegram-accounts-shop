export interface TelegramWebApp {
  initData: string;
  initDataUnsafe?: {
    start_param?: string;
    user?: { id: number };
  };
  ready: () => void;
  expand: () => void;
  openTelegramLink?: (url: string) => void;
  openLink?: (url: string, options?: { try_instant_view?: boolean }) => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  BackButton?: {
    isVisible?: boolean;
    show: () => void;
    hide: () => void;
    onClick: (cb: () => void) => void;
    offClick: (cb: () => void) => void;
  };
  HapticFeedback?: {
    impactOccurred: (style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft') => void;
    notificationOccurred: (type: 'error' | 'success' | 'warning') => void;
    selectionChanged: () => void;
  };
}

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp };
  }
}

export function getWebApp(): TelegramWebApp | null {
  return window.Telegram?.WebApp ?? null;
}

export function getTelegramInitData(): string {
  return getWebApp()?.initData || '';
}

/** Параметр startapp из Telegram или из адресной строки (для локальной отладки). */
export function getStartParam(): string | null {
  const fromTelegram = getWebApp()?.initDataUnsafe?.start_param;
  if (fromTelegram) return fromTelegram;
  const params = new URLSearchParams(window.location.search);
  return params.get('startapp') || params.get('start') || null;
}

export function initTelegramChrome(): void {
  const tma = getWebApp();
  if (!tma) return;
  try {
    tma.ready();
    tma.expand();
    tma.setHeaderColor?.('#0E0F11');
    tma.setBackgroundColor?.('#0E0F11');
  } catch {
    // В некоторых клиентах часть методов может быть недоступна.
  }
}

export function haptic(type: 'light' | 'medium' | 'success' | 'error' | 'warning' | 'select' = 'light'): void {
  const h = getWebApp()?.HapticFeedback;
  if (!h) return;
  try {
    if (type === 'success' || type === 'error' || type === 'warning') h.notificationOccurred(type);
    else if (type === 'select') h.selectionChanged();
    else h.impactOccurred(type);
  } catch {
    // ignore
  }
}

export function openTelegramUrl(url: string): boolean {
  const tma = getWebApp();
  if (tma?.openTelegramLink && /^https:\/\/t\.me\//i.test(url)) {
    try {
      tma.openTelegramLink(url);
      return true;
    } catch {
      // fallback ниже
    }
  }
  if (tma?.openLink) {
    try {
      tma.openLink(url);
      return true;
    } catch {
      // fallback ниже
    }
  }
  const opened = window.open(url, '_blank');
  if (opened) {
    try {
      opened.opener = null;
    } catch {
      // некоторые браузеры запрещают доступ к opener — это нормально
    }
    return true;
  }
  return false;
}

/** Открывает чат с продавцом и подставляет готовый текст сообщения. */
export function openSellerChat(contactUrl: string, messageText: string): boolean {
  const separator = contactUrl.includes('?') ? '&' : '?';
  const url = `${contactUrl}${separator}text=${encodeURIComponent(messageText)}`;
  return openTelegramUrl(url);
}

export function openTgUser(userId: number | string): void {
  const url = `tg://user?id=${userId}`;
  const tma = getWebApp();
  if (tma?.openLink) {
    try {
      tma.openLink(url);
      return;
    } catch {
      // fallback
    }
  }
  window.open(url, '_blank');
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback ниже
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', 'true');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}
