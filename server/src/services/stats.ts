import type { Database } from '../db.js';

export interface StatsDto {
  revenueRub: number;
  revenueStars: number;
  revenueStarsRubEquivalent: number;
  salesCount: number;
  uniqueBuyers: number;
  pendingOrders: number;
  availableProducts: number;
  ordersTotal: number;
  viewsTotal: number;
  conversionPercent: number;
  averageCheckRub: number;
  averageCheckBase: number;
  salesByDay: Array<{ date: string; label: string; count: number; rub: number }>;
  topBySales: Array<{ id: number; title: string; salesCount: number; viewsCount: number; priceRub: number | null; priceStars: number | null }>;
  topByViews: Array<{ id: number; title: string; salesCount: number; viewsCount: number; priceRub: number | null; priceStars: number | null }>;
  reviews: { total: number; published: number; failed: number };
  generatedAt: string;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export class StatsService {
  constructor(private readonly db: Database) {}

  getStats(): StatsDto {
    const cardRevenue = this.db.get<{ rub: number }>(
      `SELECT COALESCE(SUM(price_rub_snapshot), 0) AS rub FROM orders WHERE status = 'confirmed' AND payment_method = 'card'`,
    );
    const starsRevenue = this.db.get<{ stars: number; rub: number }>(
      `SELECT COALESCE(SUM(price_stars_snapshot), 0) AS stars,
              COALESCE(SUM(CASE WHEN price_rub_snapshot IS NOT NULL AND price_rub_snapshot > 0 THEN price_rub_snapshot ELSE 0 END), 0) AS rub
       FROM orders WHERE status = 'confirmed' AND payment_method = 'stars'`,
    );
    const sales = this.db.get<{ c: number; buyers: number }>(
      `SELECT COUNT(*) AS c, COUNT(DISTINCT user_id) AS buyers FROM orders WHERE status = 'confirmed'`,
    );
    const pending = this.db.get<{ c: number }>(`SELECT COUNT(*) AS c FROM orders WHERE status = 'pending'`);
    const available = this.db.get<{ c: number }>(
      `SELECT COUNT(*) AS c FROM products WHERE is_deleted = 0 AND is_published = 1 AND is_available = 1 AND stock > 0`,
    );
    const totals = this.db.get<{ orders: number; views: number }>(
      `SELECT (SELECT COUNT(*) FROM orders) AS orders, (SELECT COALESCE(SUM(views_count), 0) FROM products) AS views`,
    );
    const avg = this.db.get<{ total: number; c: number }>(
      `SELECT COALESCE(SUM(price_rub_snapshot), 0) AS total, COUNT(*) AS c FROM orders
       WHERE status = 'confirmed' AND price_rub_snapshot IS NOT NULL AND price_rub_snapshot > 0`,
    );
    const reviewStats = this.db.get<{ total: number; published: number; failed: number }>(
      `SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN status = 'published' THEN 1 ELSE 0 END), 0) AS published,
              COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) AS failed
       FROM reviews WHERE hidden_from_admin = 0`,
    );

    const ordersTotal = totals?.orders ?? 0;
    const viewsTotal = totals?.views ?? 0;
    const conversionPercent = viewsTotal > 0 ? round2((ordersTotal / viewsTotal) * 100) : 0;
    const averageCheckRub = avg && avg.c > 0 ? Math.round(avg.total / avg.c) : 0;

    // Продажи по дням за последние 30 дней (включая сегодня), даты в UTC.
    const days: Array<{ date: string; label: string; count: number; rub: number }> = [];
    const dayIndex = new Map<string, number>();
    const now = new Date();
    for (let i = 29; i >= 0; i--) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
      const date = d.toISOString().slice(0, 10);
      const [, mm, dd] = date.split('-');
      dayIndex.set(date, days.length);
      days.push({ date, label: `${dd}.${mm}`, count: 0, rub: 0 });
    }
    const confirmed = this.db.all<{ confirmed_at: string | null; price_rub_snapshot: number | null }>(
      `SELECT confirmed_at, price_rub_snapshot FROM orders WHERE status = 'confirmed' AND confirmed_at IS NOT NULL`,
    );
    for (const row of confirmed) {
      const date = (row.confirmed_at ?? '').slice(0, 10);
      const idx = dayIndex.get(date);
      if (idx === undefined) continue;
      days[idx]!.count += 1;
      days[idx]!.rub += row.price_rub_snapshot ?? 0;
    }

    const topRows = (orderBy: string) =>
      this.db.all<{ id: number; title: string; sales_count: number; views_count: number; price_rub: number | null; price_stars: number | null }>(
        `SELECT id, title, sales_count, views_count, price_rub, price_stars FROM products
         WHERE is_deleted = 0 AND ${orderBy.startsWith('sales_count') ? 'sales_count > 0' : 'views_count > 0'}
         ORDER BY ${orderBy}, id DESC LIMIT 5`,
      );
    const mapTop = (rows: ReturnType<typeof topRows>) =>
      rows.map((r) => ({
        id: r.id,
        title: r.title,
        salesCount: r.sales_count,
        viewsCount: r.views_count,
        priceRub: r.price_rub,
        priceStars: r.price_stars,
      }));

    return {
      revenueRub: cardRevenue?.rub ?? 0,
      revenueStars: starsRevenue?.stars ?? 0,
      revenueStarsRubEquivalent: starsRevenue?.rub ?? 0,
      salesCount: sales?.c ?? 0,
      uniqueBuyers: sales?.buyers ?? 0,
      pendingOrders: pending?.c ?? 0,
      availableProducts: available?.c ?? 0,
      ordersTotal,
      viewsTotal,
      conversionPercent,
      averageCheckRub,
      averageCheckBase: avg?.c ?? 0,
      salesByDay: days,
      topBySales: mapTop(topRows('sales_count DESC')),
      topByViews: mapTop(topRows('views_count DESC')),
      reviews: {
        total: reviewStats?.total ?? 0,
        published: reviewStats?.published ?? 0,
        failed: reviewStats?.failed ?? 0,
      },
      generatedAt: new Date().toISOString(),
    };
  }
}
