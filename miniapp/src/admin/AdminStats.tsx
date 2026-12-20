import { useCallback, useEffect, useState } from 'react';
import { api, downloadOrdersCsv } from '../api';
import { ErrorState, InfoNote, Spinner } from '../components/ui';
import { useApp } from '../context';
import { useRefreshOnFocus } from '../hooks';
import { Icon } from '../icons';
import type { Stats } from '../types';
import { formatNumber, formatRub, plural } from '../utils';

function SalesChart({ days }: { days: Stats['salesByDay'] }) {
  const W = 640;
  const H = 210;
  const PAD_L = 34;
  const PAD_R = 10;
  const PAD_T = 14;
  const PAD_B = 28;
  const plotW = W - PAD_L - PAD_R;
  const plotH = H - PAD_T - PAD_B;
  const max = Math.max(1, ...days.map((d) => d.count));
  const slot = plotW / Math.max(1, days.length);
  const barW = Math.max(3, slot * 0.58);
  const labelEvery = Math.max(1, Math.ceil(days.length / 6));

  const yFor = (count: number) => PAD_T + plotH - (count / max) * plotH;

  return (
    <div className="sales-chart-wrap">
      <svg className="sales-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="График продаж за последние 30 дней">
        {[0, 0.5, 1].map((t) => {
          const y = PAD_T + plotH * (1 - t);
          return (
            <g key={t}>
              <line x1={PAD_L} x2={W - PAD_R} y1={y} y2={y} className="chart-grid" />
              <text x={PAD_L - 7} y={y + 3.5} textAnchor="end" className="chart-axis">
                {Math.round(max * t)}
              </text>
            </g>
          );
        })}
        {days.map((d, i) => {
          const x = PAD_L + i * slot + (slot - barW) / 2;
          const height = d.count > 0 ? Math.max(3, (d.count / max) * plotH) : 1.5;
          const y = PAD_T + plotH - height;
          const showLabel = i === 0 || i === days.length - 1 || i % labelEvery === 0;
          return (
            <g key={d.date}>
              <rect x={x} y={y} width={barW} height={height} rx={Math.min(3, barW / 2)} className={d.count > 0 ? 'chart-bar' : 'chart-bar chart-bar--zero'}>
                <title>
                  {d.label}: {d.count} продаж{d.rub > 0 ? `, ${formatRub(d.rub)}` : ''}
                </title>
              </rect>
              {showLabel ? (
                <text x={x + barW / 2} y={H - 8} textAnchor="middle" className="chart-axis">
                  {d.label.slice(0, 5)}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function TopList({
  title,
  subtitle,
  items,
  mode,
}: {
  title: string;
  subtitle: string;
  items: Stats['topBySales'];
  mode: 'sales' | 'views';
}) {
  return (
    <section className="card top-list-card">
      <h3>{title}</h3>
      <p className="muted-text top-list-card__sub">{subtitle}</p>
      {items.length === 0 ? (
        <p className="muted-text top-list-empty">Пока нет данных для рейтинга.</p>
      ) : (
        <ol className="top-list">
          {items.map((p, i) => (
            <li key={p.id}>
              <span className={`top-list__rank ${i === 0 ? 'is-first' : ''}`}>{i + 1}</span>
              <span className="top-list__text">
                <strong>{p.title}</strong>
                <small>
                  {p.priceRub !== null ? formatRub(p.priceRub) : '—'}
                  {p.priceStars !== null ? ` · ${formatNumber(p.priceStars)} Stars` : ''}
                </small>
              </span>
              <span className="top-list__value">
                <strong>{formatNumber(mode === 'sales' ? p.salesCount : p.viewsCount)}</strong>
                <small>{mode === 'sales' ? 'продаж' : 'просмотров'}</small>
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function AdminStats() {
  const { push, toast } = useApp();
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async (mode: 'initial' | 'silent' | 'manual' = 'silent') => {
    if (mode === 'initial') {
      setLoading(true);
      setError(null);
    }
    if (mode === 'manual') setRefreshing(true);
    try {
      const res = await api.get<Stats>('/api/admin/stats');
      setStats(res);
      setError(null);
    } catch (err) {
      if (mode !== 'silent') setError(err instanceof Error ? err.message : 'Не удалось загрузить статистику.');
    } finally {
      if (mode === 'initial') setLoading(false);
      if (mode === 'manual') setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load('initial');
  }, [load]);

  useRefreshOnFocus(() => void load('silent'));

  const exportCsv = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      await downloadOrdersCsv();
      toast('Файл CSV скачан', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Не удалось выгрузить заказы.', 'error');
    } finally {
      setExporting(false);
    }
  };

  if (loading && !stats) {
    return (
      <section className="admin-section">
        <div className="admin-section-head">
          <div>
            <h2>Статистика</h2>
            <p>Продажи, выручка, конверсия и рейтинг товаров.</p>
          </div>
        </div>
        <div className="stats-kpi-grid">
          {Array.from({ length: 4 }).map((_, i) => (
            <div className="skeleton" style={{ height: 108, borderRadius: 18 }} key={i} />
          ))}
        </div>
        <div className="skeleton" style={{ height: 280, borderRadius: 20, marginTop: 16 }} />
        <div className="stats-two-col" style={{ marginTop: 16 }}>
          <div className="skeleton" style={{ height: 260, borderRadius: 20 }} />
          <div className="skeleton" style={{ height: 260, borderRadius: 20 }} />
        </div>
      </section>
    );
  }

  if (error && !stats) {
    return (
      <section className="admin-section">
        <div className="admin-section-head">
          <div>
            <h2>Статистика</h2>
            <p>Продажи, выручка, конверсия и рейтинг товаров.</p>
          </div>
        </div>
        <ErrorState message={error} onRetry={() => void load('initial')} />
      </section>
    );
  }

  if (!stats) return null;

  const sales30 = stats.salesByDay.reduce((acc, d) => acc + d.count, 0);
  const rub30 = stats.salesByDay.reduce((acc, d) => acc + d.rub, 0);

  return (
    <section className="admin-section">
      <div className="admin-section-head">
        <div>
          <h2>Статистика</h2>
          <p>Продажи, выручка, конверсия и рейтинг товаров за всё время.</p>
        </div>
        <div className="admin-section-head__actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void exportCsv()} disabled={exporting}>
            {exporting ? <Spinner size={16} /> : <Icon name="download" size={16} />} CSV заказов
          </button>
          <button type="button" className="icon-btn" aria-label="Обновить статистику" disabled={refreshing} onClick={() => void load('manual')}>
            {refreshing ? <Spinner size={20} /> : <Icon name="refresh" size={20} />}
          </button>
        </div>
      </div>

      <div className="stats-kpi-grid">
        <article className="kpi-card">
          <span className="kpi-card__label">Выручка в рублях</span>
          <strong className="kpi-card__value">{formatRub(stats.revenueRub)}</strong>
          <span className="kpi-card__sub">
            {stats.revenueStars > 0
              ? `+ ${formatNumber(stats.revenueStars)} Stars (≈ ${formatRub(stats.revenueStarsRubEquivalent)})`
              : 'подтверждённые заказы'}
          </span>
        </article>
        <article className="kpi-card">
          <span className="kpi-card__label">Продаж</span>
          <strong className="kpi-card__value">{formatNumber(stats.salesCount)}</strong>
          <span className="kpi-card__sub">уникальных покупателей: {formatNumber(stats.uniqueBuyers)}</span>
        </article>
        <article className="kpi-card">
          <span className="kpi-card__label">Средний чек</span>
          <strong className="kpi-card__value">{formatRub(stats.averageCheckRub)}</strong>
          <span className="kpi-card__sub">
            {stats.averageCheckBase > 0
              ? `по ${formatNumber(stats.averageCheckBase)} ${plural(stats.averageCheckBase, 'заказу', 'заказам', 'заказам')} с ценой в рублях`
              : 'по подтверждённым заказам'}
            {stats.revenueStars > 0 ? ' · Stars не входят' : ''}
          </span>
        </article>
        <article className="kpi-card">
          <span className="kpi-card__label">Конверсия просмотров в заказы</span>
          <strong className="kpi-card__value">{formatNumber(stats.conversionPercent)}%</strong>
          <span className="kpi-card__sub">
            {formatNumber(stats.ordersTotal)} {plural(stats.ordersTotal, 'заказ', 'заказа', 'заказов')} на {formatNumber(stats.viewsTotal)}{' '}
            {plural(stats.viewsTotal, 'просмотр', 'просмотра', 'просмотров')}
          </span>
        </article>
      </div>

      <div className="stats-mini-grid">
        <article className="mini-stat">
          <span className="mini-stat__icon">
            <Icon name="bag" size={19} />
          </span>
          <div>
            <strong>{formatNumber(stats.availableProducts)}</strong>
            <span>товаров в наличии</span>
          </div>
        </article>
        <article className="mini-stat">
          <span className="mini-stat__icon">
            <Icon name="clock" size={19} />
          </span>
          <div>
            <strong>{formatNumber(stats.pendingOrders)}</strong>
            <span>ожидают подтверждения</span>
          </div>
        </article>
        <article className="mini-stat">
          <span className="mini-stat__icon">
            <Icon name="star" size={19} />
          </span>
          <div>
            <strong>
              {formatNumber(stats.reviews.published)} / {formatNumber(stats.reviews.total)}
            </strong>
            <span>отзывов опубликовано</span>
          </div>
        </article>
      </div>

      {stats.pendingOrders > 0 ? (
        <InfoNote tone="warning" icon="clock">
          Есть заказы, ожидающие подтверждения: {stats.pendingOrders}.{' '}
          <button type="button" className="link-btn" onClick={() => push({ name: 'admin', section: 'moderation' })}>
            Перейти к модерации
          </button>
        </InfoNote>
      ) : null}

      <section className="card chart-card">
        <div className="chart-card__head">
          <div>
            <h3>Продажи за 30 дней</h3>
            <p className="muted-text">Количество подтверждённых покупок по дням</p>
          </div>
          <div className="chart-card__summary">
            <strong>{formatNumber(sales30)}</strong>
            <span>продаж · {formatRub(rub30)}</span>
          </div>
        </div>
        <SalesChart days={stats.salesByDay} />
      </section>

      <div className="stats-two-col">
        <TopList title="Топ-5 по продажам" subtitle="Товары, которые покупают чаще всего" items={stats.topBySales} mode="sales" />
        <TopList title="Топ-5 по просмотрам" subtitle="Товары, которые чаще всего открывают" items={stats.topByViews} mode="views" />
      </div>

      <section className="card stats-reviews">
        <div>
          <h3>Отзывы</h3>
          <p className="muted-text">
            Всего: {stats.reviews.total} · опубликовано: {stats.reviews.published} · с ошибкой: {stats.reviews.failed}
          </p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => push({ name: 'admin', section: 'reviews' })}>
          {stats.reviews.failed > 0 ? `Проблемные отзывы (${stats.reviews.failed})` : 'Открыть отзывы'}
        </button>
      </section>

      <p className="stats-generated">
        <Icon name="refresh" size={14} /> Данные на {new Date(stats.generatedAt).toLocaleString('ru-RU')}
      </p>
    </section>
  );
}
