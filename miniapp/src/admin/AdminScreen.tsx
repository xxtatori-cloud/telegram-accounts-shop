import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { AccessDenied, ScreenHeader, Spinner } from '../components/ui';
import { useApp } from '../context';
import { Icon } from '../icons';
import type { AdminSection, Stats } from '../types';
import { formatNumber, formatRub } from '../utils';
import { AdminModeration } from './AdminModeration';
import { AdminOrders } from './AdminOrders';
import { AdminPayments } from './AdminPayments';
import { AdminProducts } from './AdminProducts';
import { AdminReviews } from './AdminReviews';
import { AdminSettings } from './AdminSettings';
import { AdminStats } from './AdminStats';

const TABS: Array<{ id: AdminSection; label: string }> = [
  { id: 'moderation', label: 'Модерация' },
  { id: 'orders', label: 'Заказы' },
  { id: 'payments', label: 'Платежи' },
  { id: 'stats', label: 'Статистика' },
  { id: 'products', label: 'Товары' },
  { id: 'reviews', label: 'Отзывы' },
  { id: 'settings', label: 'Настройки' },
];

export function AdminScreen({ section = 'moderation', focusProductId }: { section?: AdminSection; focusProductId?: number }) {
  const { isAdmin, back, replace } = useApp();
  const [stats, setStats] = useState<Stats | null>(null);
  const [statsLoading, setStatsLoading] = useState(true);

  const loadStats = useCallback(async () => {
    try {
      const res = await api.get<Stats>('/api/admin/stats');
      setStats(res);
    } catch {
      // сводка не критична для работы разделов
    } finally {
      setStatsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    void loadStats();
  }, [isAdmin, section, loadStats]);

  if (!isAdmin) return <AccessDenied />;

  return (
    <div className="page page--nested admin-page screen">
      <ScreenHeader title="Админ-панель" subtitle="Управление магазином" onBack={back} />

      <div className="content-pad admin-content">
        <div className="admin-kpis" aria-label="Сводка магазина">
          <div className="admin-kpi">
            <span className="admin-kpi__label">Ожидают</span>
            <strong className={`admin-kpi__value ${stats && stats.pendingOrders > 0 ? 'is-warning' : ''}`}>
              {statsLoading && !stats ? '—' : formatNumber(stats?.pendingOrders ?? 0)}
            </strong>
            <span className="admin-kpi__sub">заказов на модерации</span>
          </div>
          <div className="admin-kpi">
            <span className="admin-kpi__label">В наличии</span>
            <strong className="admin-kpi__value">{statsLoading && !stats ? '—' : formatNumber(stats?.availableProducts ?? 0)}</strong>
            <span className="admin-kpi__sub">товаров в каталоге</span>
          </div>
          <div className="admin-kpi">
            <span className="admin-kpi__label">Продаж</span>
            <strong className="admin-kpi__value">{statsLoading && !stats ? '—' : formatNumber(stats?.salesCount ?? 0)}</strong>
            <span className="admin-kpi__sub">подтверждённых заказов</span>
          </div>
          <div className="admin-kpi">
            <span className="admin-kpi__label">Выручка</span>
            <strong className="admin-kpi__value admin-kpi__value--small">
              {statsLoading && !stats ? '—' : formatRub(stats?.revenueRub ?? 0)}
            </strong>
            <span className="admin-kpi__sub">
              {stats && stats.revenueStars > 0 ? `+ ${formatNumber(stats.revenueStars)} Stars` : 'в рублях'}
            </span>
          </div>
        </div>

        <div className="admin-tabs-wrap">
          <div className="admin-tabs" role="tablist" aria-label="Разделы админ-панели">
            {TABS.map((tab) => {
              const active = tab.id === section;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`admin-tab ${active ? 'is-active' : ''}`}
                  onClick={() => {
                    if (!active) replace({ name: 'admin', section: tab.id });
                  }}
                >
                  {tab.label}
                  {tab.id === 'moderation' && stats && stats.pendingOrders > 0 ? (
                    <span className="admin-tab__badge">{stats.pendingOrders}</span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>

        {statsLoading && !stats ? (
          <div className="admin-section-loading" aria-hidden="true">
            <Spinner size={22} />
          </div>
        ) : null}

        {section === 'moderation' ? <AdminModeration onChanged={loadStats} /> : null}
        {section === 'orders' ? <AdminOrders onChanged={loadStats} /> : null}
        {section === 'payments' ? <AdminPayments onChanged={loadStats} /> : null}
        {section === 'stats' ? <AdminStats /> : null}
        {section === 'products' ? <AdminProducts focusProductId={focusProductId} onChanged={loadStats} /> : null}
        {section === 'reviews' ? <AdminReviews /> : null}
        {section === 'settings' ? <AdminSettings /> : null}

        <p className="admin-foot">
          <Icon name="shield" size={14} /> Права администратора проверяются на сервере по подписи Telegram initData. Действия обоих
          администраторов равноправны.
        </p>
      </div>
    </div>
  );
}
