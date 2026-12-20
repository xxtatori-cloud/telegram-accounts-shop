import type { CSSProperties, ReactNode } from 'react';

export type IconName =
  | 'home'
  | 'search'
  | 'plus'
  | 'bag'
  | 'user'
  | 'heart'
  | 'star'
  | 'card'
  | 'shield'
  | 'eye'
  | 'eye-off'
  | 'login'
  | 'note'
  | 'download'
  | 'arrow-left'
  | 'chevron-right'
  | 'chevron-down'
  | 'chevron-up'
  | 'loader'
  | 'x'
  | 'settings'
  | 'chart'
  | 'list'
  | 'trash'
  | 'edit'
  | 'refresh'
  | 'copy'
  | 'check'
  | 'clock'
  | 'alert'
  | 'image'
  | 'upload'
  | 'lock'
  | 'phone'
  | 'key'
  | 'send'
  | 'help'
  | 'globe'
  | 'users'
  | 'wallet'
  | 'tag'
  | 'package'
  | 'external'
  | 'info'
  | 'filter'
  | 'sparkles'
  | 'grid'
  | 'file'
  | 'menu';

const paths: Record<IconName, ReactNode> = {
  home: (
    <>
      <path d="M3.5 10.8 12 3.8l8.5 7" />
      <path d="M5.5 9.5v9.2a1.3 1.3 0 0 0 1.3 1.3h10.4a1.3 1.3 0 0 0 1.3-1.3V9.5" />
      <path d="M9.8 20v-5.6h4.4V20" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4.2 4.2" />
    </>
  ),
  plus: (
    <>
      <path d="M12 5v14M5 12h14" />
    </>
  ),
  bag: (
    <>
      <path d="M5 8.5h14l-1 11.2a1.4 1.4 0 0 1-1.4 1.3H7.4A1.4 1.4 0 0 1 6 19.7L5 8.5Z" />
      <path d="M8.5 9V7.2a3.5 3.5 0 0 1 7 0V9" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8.2" r="3.7" />
      <path d="M4.8 20.2a7.2 7.2 0 0 1 14.4 0" />
    </>
  ),
  heart: (
    <path d="M12 20.2S4.2 15.6 4.2 9.7a4.2 4.2 0 0 1 7.8-2.3 4.2 4.2 0 0 1 7.8 2.3c0 5.9-7.8 10.5-7.8 10.5Z" />
  ),
  star: <path d="m12 3.6 2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8L12 3.6Z" />,
  card: (
    <>
      <rect x="3" y="5.5" width="18" height="13" rx="2.4" />
      <path d="M3 9.8h18" />
      <path d="M6.5 15h4" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3.2 19 6v5.6c0 4.3-2.9 7.4-7 9.2-4.1-1.8-7-4.9-7-9.2V6l7-2.8Z" />
      <path d="m8.8 12 2.2 2.2 4.2-4.4" />
    </>
  ),
  eye: (
    <>
      <path d="M2.8 12S6.2 5.8 12 5.8 21.2 12 21.2 12 17.8 18.2 12 18.2 2.8 12 2.8 12Z" />
      <circle cx="12" cy="12" r="2.7" />
    </>
  ),
  'arrow-left': (
    <>
      <path d="M19 12H5" />
      <path d="m11 6-6 6 6 6" />
    </>
  ),
  'chevron-right': <path d="m9 5.5 6.5 6.5L9 18.5" />,
  'chevron-down': <path d="m5.5 9 6.5 6.5L18.5 9" />,
  'chevron-up': <path d="m5.5 15 6.5-6.5L18.5 15" />,
  'eye-off': (
    <>
      <path d="M4 4.5 20 20.5" />
      <path d="M9.5 6.3A9.6 9.6 0 0 1 12 6c5.8 0 9.2 6 9.2 6a15.2 15.2 0 0 1-3 3.8M6.3 8A15.6 15.6 0 0 0 2.8 12s3.4 6 9.2 6c1.2 0 2.3-.2 3.3-.6" />
      <path d="M9.9 10.2a2.9 2.9 0 0 0 4 4" />
    </>
  ),
  login: (
    <>
      <path d="M13.5 4.5h4.3a1.7 1.7 0 0 1 1.7 1.7v11.6a1.7 1.7 0 0 1-1.7 1.7h-4.3" />
      <path d="M4.5 12h10M11 8.2 14.8 12 11 15.8" />
    </>
  ),
  note: (
    <>
      <path d="M6 3.8h8.5L18.5 8v11.2a1.5 1.5 0 0 1-1.5 1.5H6a1.5 1.5 0 0 1-1.5-1.5V5.3A1.5 1.5 0 0 1 6 3.8Z" />
      <path d="M14 3.8V8h4.3M8 12h7M8 15.7h5" />
    </>
  ),
  download: (
    <>
      <path d="M12 4v11M7.8 11.2 12 15.4l4.2-4.2" />
      <path d="M4.5 16v2.3a1.7 1.7 0 0 0 1.7 1.7h11.6a1.7 1.7 0 0 0 1.7-1.7V16" />
    </>
  ),
  loader: <path d="M12 3.5a8.5 8.5 0 1 0 8.5 8.5" />,
  x: <path d="m6 6 12 12M18 6 6 18" />,
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 13.5a7.7 7.7 0 0 0 0-3l2-1.5-2-3.4-2.3.9a7.7 7.7 0 0 0-2.6-1.5L14.1 2h-4l-.4 2.5A7.7 7.7 0 0 0 7 6l-2.3-.9-2 3.4 2 1.5a7.7 7.7 0 0 0 0 3l-2 1.5 2 3.4 2.3-.9a7.7 7.7 0 0 0 2.6 1.5l.4 2.5h4l.4-2.5a7.7 7.7 0 0 0 2.6-1.5l2.3.9 2-3.4-1.9-1.5Z" />
    </>
  ),
  chart: (
    <>
      <path d="M4 20V4" />
      <path d="M4 20h16" />
      <path d="M8 16v-5M12.5 16V7.5M17 16v-8" />
    </>
  ),
  list: (
    <>
      <path d="M8.5 6.5h11M8.5 12h11M8.5 17.5h11" />
      <path d="M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01" />
    </>
  ),
  trash: (
    <>
      <path d="M4.5 7h15M9.5 7V4.8h5V7M6.5 7l.8 12.3a1.4 1.4 0 0 0 1.4 1.3h6.6a1.4 1.4 0 0 0 1.4-1.3L17.5 7" />
      <path d="M10.2 11v5.5M13.8 11v5.5" />
    </>
  ),
  edit: (
    <>
      <path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3Z" />
      <path d="m13.8 7.2 3 3" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 11a8 8 0 0 0-14.5-4.6L4 8.2" />
      <path d="M4 4v4.2h4.2" />
      <path d="M4 13a8 8 0 0 0 14.5 4.6L20 15.8" />
      <path d="M20 20v-4.2h-4.2" />
    </>
  ),
  copy: (
    <>
      <rect x="8.5" y="8.5" width="11" height="11.5" rx="2" />
      <path d="M15.5 8.5V6.2a2 2 0 0 0-2-2H6.2a2 2 0 0 0-2 2v7.3a2 2 0 0 0 2 2h2.3" />
    </>
  ),
  check: <path d="m5 12.8 4.4 4.4L19 7.2" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 1.8" />
    </>
  ),
  alert: (
    <>
      <path d="M12 4.2 21 19.5H3L12 4.2Z" />
      <path d="M12 9.7v4.4M12 16.8h.01" />
    </>
  ),
  image: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <circle cx="8.6" cy="9.4" r="1.5" />
      <path d="m4.5 17 4.7-4.6 3.3 3.2 2.4-2.2 4.6 4.2" />
    </>
  ),
  upload: (
    <>
      <path d="M12 15.5V4.8M7.5 9 12 4.5 16.5 9" />
      <path d="M4.5 15.5v2.7a1.8 1.8 0 0 0 1.8 1.8h11.4a1.8 1.8 0 0 0 1.8-1.8v-2.7" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10.5" width="14" height="10" rx="2.4" />
      <path d="M8.2 10.5V7.8a3.8 3.8 0 0 1 7.6 0v2.7" />
      <path d="M12 14.5v2.3" />
    </>
  ),
  phone: <path d="M7.2 3.8 9.8 8l-2 2.3a12.7 12.7 0 0 0 5.9 5.9l2.3-2 4.2 2.6a1.2 1.2 0 0 1 .4 1.7l-1.3 1.7a2.6 2.6 0 0 1-2.7 1C10.3 20 4 13.7 2.8 7.4a2.6 2.6 0 0 1 1-2.7l1.7-1.3a1.2 1.2 0 0 1 1.7.4Z" />,
  key: (
    <>
      <circle cx="8" cy="15.8" r="4" />
      <path d="m11 13 8.5-8.5M16 8l2.5 2.5M13.5 10.5 16 13" />
    </>
  ),
  send: (
    <>
      <path d="M20.5 3.5 3.8 10.2l6 2.4 2.4 6 8.3-15.1Z" />
      <path d="m9.8 12.6 5.3-5.3" />
    </>
  ),
  help: (
    <>
      <circle cx="12" cy="12" r="8.7" />
      <path d="M9.5 9.3a2.6 2.6 0 1 1 3.7 2.3c-.8.4-1.2 1-1.2 1.8" />
      <path d="M12 16.7h.01" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="8.7" />
      <path d="M3.5 12h17M12 3.3c2.5 2.4 3.8 5.3 3.8 8.7s-1.3 6.3-3.8 8.7c-2.5-2.4-3.8-5.3-3.8-8.7S9.5 5.7 12 3.3Z" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8.5" r="3.2" />
      <path d="M2.8 19.5a6.2 6.2 0 0 1 12.4 0" />
      <path d="M16 5.6a3.2 3.2 0 0 1 0 5.9M17.8 14.2a5.8 5.8 0 0 1 3.4 5.3" />
    </>
  ),
  wallet: (
    <>
      <path d="M4 7.5A2.5 2.5 0 0 1 6.5 5h11A2.5 2.5 0 0 1 20 7.5v10a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5v-10Z" />
      <path d="M4 8.5h16" />
      <path d="M15.5 13.5h4" />
    </>
  ),
  tag: (
    <>
      <path d="M3.8 12.2V5.5a1.7 1.7 0 0 1 1.7-1.7h6.7l8 8a1.7 1.7 0 0 1 0 2.4l-6.3 6.3a1.7 1.7 0 0 1-2.4 0l-8-8Z" />
      <circle cx="8.2" cy="8.2" r="1.2" />
    </>
  ),
  package: (
    <>
      <path d="m12 3.3 8 4.4v8.6l-8 4.4-8-4.4V7.7l8-4.4Z" />
      <path d="m4.3 7.9 7.7 4.3 7.7-4.3M12 12.2v8.2" />
    </>
  ),
  external: (
    <>
      <path d="M13.5 4.5H19.5V10.5" />
      <path d="m19.5 4.5-8 8" />
      <path d="M18 13.5v4.3a1.7 1.7 0 0 1-1.7 1.7H6.2a1.7 1.7 0 0 1-1.7-1.7V7.7A1.7 1.7 0 0 1 6.2 6h4.3" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="8.7" />
      <path d="M12 11v5.2M12 7.8h.01" />
    </>
  ),
  filter: (
    <>
      <path d="M4 6h16M7 12h10M10 18h4" />
    </>
  ),
  sparkles: (
    <>
      <path d="m12 3.5 1.7 4.8 4.8 1.7-4.8 1.7L12 16.5l-1.7-4.8L5.5 10l4.8-1.7L12 3.5Z" />
      <path d="m18.5 15.5.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z" />
    </>
  ),
  grid: (
    <>
      <rect x="4" y="4" width="6.5" height="6.5" rx="1.6" />
      <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6" />
      <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6" />
    </>
  ),
  file: (
    <>
      <path d="M6 3.5h7.5l4.5 4.5v11a1.5 1.5 0 0 1-1.5 1.5H6a1.5 1.5 0 0 1-1.5-1.5V5A1.5 1.5 0 0 1 6 3.5Z" />
      <path d="M13.5 3.5V8H18" />
    </>
  ),
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
};

interface IconProps {
  name: IconName;
  size?: number;
  className?: string;
  filled?: boolean;
  strokeWidth?: number;
  style?: CSSProperties;
}

export function Icon({ name, size = 22, className, filled = false, strokeWidth = 1.75, style }: IconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={style}
      aria-hidden="true"
      focusable="false"
    >
      {paths[name]}
    </svg>
  );
}
