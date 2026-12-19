import { db } from '@/src/db';
import { sql, type SQL } from 'drizzle-orm';
import { getColomboDateString, getColomboDayRange } from '@/src/lib/dates';
import Decimal from 'decimal.js';

/**
 * Runs a raw SQL statement and returns its rows. The mysql2 driver resolves
 * raw queries to `[rows, fields]`.
 */
async function query<T>(statement: SQL): Promise<T[]> {
  const [rows] = (await db.execute(statement)) as unknown as [T[], unknown];
  return rows;
}

/** DATETIME(3) literal in UTC, e.g. "2026-10-14 15:04:05.123". */
function toSqlDateTime(date: Date): string {
  return date.toISOString().replace('T', ' ').replace('Z', '');
}

export interface MetricWithComparison {
  value: string; // Formatted or raw string
  displayValue: string; // Formatted with currency or count
  rawNumber: number;
  lastWeekValue: string;
  lastWeekDisplayValue: string;
  diffAmount: string; // positive or negative
  diffPercentage: number | null; // null if last week was 0 and today is 0
  isIncrease: boolean;
  isNeutral: boolean;
}

export interface DashboardMetricsSummary {
  todayDateStr: string;
  lastWeekDateStr: string;
  lastWeekDayName: string;
  salesCount: MetricWithComparison;
  revenue: MetricWithComparison;
  grossProfit: MetricWithComparison;
  averageSale: MetricWithComparison;
}

export interface DailyRevenueChartPoint {
  date: string; // YYYY-MM-DD
  dayLabel: string; // e.g., "06 Oct"
  revenue: number; // for recharts rendering
  revenueDisplay: string; // e.g. "Rs. 64,022.00"
  salesCount: number;
}

export interface TopPartItem {
  productId: number;
  sku: string;
  partNumber: string;
  productName: string;
  totalQuantity: number;
  totalRevenue: string; // e.g. "29600.00"
}

export interface CashierPerformanceItem {
  cashierId: string;
  cashierName: string;
  cashierEmail: string;
  salesCount: number;
  totalRevenue: string;
  cashRevenue: string;
  cardRevenue: string;
  chequeRevenue: string;
  creditRevenue: string;
  grossProfit: string;
}

export interface DailySalesReportItem {
  saleDate: string;
  salesCount: number;
  revenue: string;
  discount: string;
  /** Customer refunds given that day; revenue, profit, cash, card and credit are already net of them. */
  refunds: string;
  profit: string;
  cash: string;
  card: string;
  cheque: string;
  credit: string;
}

export interface StockValuationCategoryItem {
  categoryId: number;
  categoryName: string;
  itemsCount: number;
  totalUnits: number;
  valuation: string;
}

export interface StockValuationReport {
  categories: StockValuationCategoryItem[];
  totalItemsCount: number;
  totalUnits: number;
  totalValuation: string;
}

export interface DeadStockItem {
  id: number;
  sku: string;
  partNumber: string;
  name: string;
  categoryName: string;
  brandName: string | null;
  stockQty: number;
  costPrice: string;
  sellingPrice: string;
  tiedUpCapital: string;
  lastSoldAt: string | null;
}

/**
 * Customer refunds count on the day of the return (the sale itself is never changed).
 * profitLoss is what a return takes off profit: the refund, less the cost of goods that
 * went back on the shelf (damaged goods stay a loss).
 * Grouped by Colombo day of the return, or by the cashier of the original sale.
 */
interface RefundTotals {
  refunds: Decimal;
  cash: Decimal;
  card: Decimal;
  /** Taken off a credit customer's balance instead of paid out. */
  credit: Decimal;
  profitLoss: Decimal;
}

async function getRefunds(startUtc: Date, endUtc: Date, by: 'day' | 'cashier'): Promise<Map<string, RefundTotals>> {
  const key =
    by === 'day' ? sql`DATE_FORMAT(CONVERT_TZ(r.created_at, '+00:00', '+05:30'), '%Y-%m-%d')` : sql`s.cashier_id`;
  const rows = await query<{ k: string; refunds: string; cash: string; card: string; credit: string; profit_loss: string }>(sql`
    SELECT
      ${key} AS k,
      COALESCE(SUM(ri.refund_amount), 0) AS refunds,
      COALESCE(SUM(CASE WHEN r.refund_method = 'cash' THEN ri.refund_amount ELSE 0 END), 0) AS cash,
      COALESCE(SUM(CASE WHEN r.refund_method = 'card' THEN ri.refund_amount ELSE 0 END), 0) AS card,
      COALESCE(SUM(CASE WHEN r.refund_method = 'credit' THEN ri.refund_amount ELSE 0 END), 0) AS credit,
      COALESCE(SUM(ri.refund_amount - CASE WHEN ri.restocked THEN ri.unit_cost * ri.quantity ELSE 0 END), 0) AS profit_loss
    FROM sale_return_items ri
    JOIN sale_returns r ON r.id = ri.return_id
    JOIN sales s ON s.id = r.sale_id
    WHERE r.created_at >= ${toSqlDateTime(startUtc)}
      AND r.created_at <= ${toSqlDateTime(endUtc)}
    GROUP BY k;
  `);
  return new Map(
    rows.map((r) => [
      r.k,
      {
        refunds: new Decimal(r.refunds),
        cash: new Decimal(r.cash),
        card: new Decimal(r.card),
        credit: new Decimal(r.credit),
        profitLoss: new Decimal(r.profit_loss),
      },
    ]),
  );
}

const NO_REFUNDS: RefundTotals = {
  refunds: new Decimal(0),
  cash: new Decimal(0),
  card: new Decimal(0),
  credit: new Decimal(0),
  profitLoss: new Decimal(0),
};

/** a - b as a 2-decimal money string. */
const minus = (a: string | undefined, b: Decimal) => new Decimal(a || 0).minus(b).toFixed(2);

/**
 * Helper to compute comparison stats between today and last week's same weekday
 */
function computeComparison(
  currentStr: string,
  lastWeekStr: string,
  isCurrency: boolean = false,
): MetricWithComparison {
  const currentDec = new Decimal(currentStr || '0');
  const lastWeekDec = new Decimal(lastWeekStr || '0');
  const diffDec = currentDec.minus(lastWeekDec);

  let diffPercentage: number | null = null;
  if (!lastWeekDec.isZero()) {
    diffPercentage = diffDec
      .dividedBy(lastWeekDec.abs())
      .times(100)
      .toDecimalPlaces(1)
      .toNumber();
  } else if (!currentDec.isZero()) {
    diffPercentage = 100;
  } else {
    diffPercentage = 0;
  }

  const formatVal = (dec: Decimal) => {
    if (!isCurrency) return dec.toString();
    const absStr = dec.abs().toFixed(2);
    const [intP, decP] = absStr.split('.');
    const formatted = intP.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return dec.isNegative() ? `-Rs. ${formatted}.${decP}` : `Rs. ${formatted}.${decP}`;
  };

  return {
    value: currentDec.toFixed(isCurrency ? 2 : 0),
    displayValue: formatVal(currentDec),
    rawNumber: currentDec.toNumber(),
    lastWeekValue: lastWeekDec.toFixed(isCurrency ? 2 : 0),
    lastWeekDisplayValue: formatVal(lastWeekDec),
    diffAmount: diffDec.toFixed(isCurrency ? 2 : 0),
    diffPercentage,
    isIncrease: diffDec.isPositive() && !diffDec.isZero(),
    isNeutral: diffDec.isZero(),
  };
}

/**
 * 1. Today's Dashboard Metrics:
 * - Number of sales
 * - Revenue
 * - Gross profit: SUM((unit_price - unit_cost) * quantity) - discount
 * - Average sale: Revenue / Count
 * Each compared with the same weekday last week.
 * Voided sales excluded everywhere.
 */
export async function getDashboardSummaryMetrics(): Promise<DashboardMetricsSummary> {
  const todayStr = getColomboDateString(new Date());

  // Calculate same weekday last week (exactly 7 calendar days prior in Colombo)
  const [y, m, d] = todayStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - 7);
  const lastWeekStr = dt.toISOString().slice(0, 10);

  const todayRange = getColomboDayRange(todayStr);
  const lastWeekRange = getColomboDayRange(lastWeekStr);

  const weekdayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const lastWeekDayName = weekdayNames[new Date(`${lastWeekStr}T12:00:00+05:30`).getDay()];

  // Single query for today and last week aggregates in SQL
  const querySingleDay = async (startUtc: Date, endUtc: Date) => {
    const res = await query<{
      sales_count: string;
      total_revenue: string;
      total_discount: string;
      gross_profit: string;
      average_sale: string;
    }>(sql`
      SELECT
        CAST(COUNT(s.id) AS SIGNED) AS sales_count,
        CAST(COALESCE(SUM(s.total), 0) AS DECIMAL(12,2)) AS total_revenue,
        CAST(COALESCE(SUM(s.discount), 0) AS DECIMAL(12,2)) AS total_discount,
        CAST((COALESCE(SUM(items.items_margin), 0) - COALESCE(SUM(s.discount), 0)) AS DECIMAL(12,2)) AS gross_profit,
        CASE
          WHEN COUNT(s.id) > 0 THEN CAST((SUM(s.total) / COUNT(s.id)) AS DECIMAL(12,2))
          ELSE CAST(0 AS DECIMAL(12,2))
        END AS average_sale
      FROM sales s
      LEFT JOIN (
        SELECT
          si.sale_id,
          SUM((si.unit_price - si.unit_cost) * si.quantity) AS items_margin
        FROM sale_items si
        GROUP BY si.sale_id
      ) items ON items.sale_id = s.id
      WHERE s.status != 'voided'
        AND s.created_at >= ${toSqlDateTime(startUtc)}
        AND s.created_at <= ${toSqlDateTime(endUtc)};
    `);

    return res[0] ?? {
      sales_count: '0',
      total_revenue: '0.00',
      total_discount: '0.00',
      gross_profit: '0.00',
      average_sale: '0.00',
    };
  };

  const [todayData, lastWeekData, todayRefunds, lastWeekRefunds] = await Promise.all([
    querySingleDay(todayRange.startUtc, todayRange.endUtc),
    querySingleDay(lastWeekRange.startUtc, lastWeekRange.endUtc),
    getRefunds(todayRange.startUtc, todayRange.endUtc, 'day'),
    getRefunds(lastWeekRange.startUtc, lastWeekRange.endUtc, 'day'),
  ]);
  // Revenue and profit are net of refunds given that day
  for (const [data, refunds] of [
    [todayData, todayRefunds.get(todayStr) ?? NO_REFUNDS],
    [lastWeekData, lastWeekRefunds.get(lastWeekStr) ?? NO_REFUNDS],
  ] as const) {
    data.total_revenue = minus(data.total_revenue, refunds.refunds);
    data.gross_profit = minus(data.gross_profit, refunds.profitLoss);
  }

  return {
    todayDateStr: todayStr,
    lastWeekDateStr: lastWeekStr,
    lastWeekDayName,
    salesCount: computeComparison(todayData.sales_count, lastWeekData.sales_count, false),
    revenue: computeComparison(todayData.total_revenue, lastWeekData.total_revenue, true),
    grossProfit: computeComparison(todayData.gross_profit, lastWeekData.gross_profit, true),
    averageSale: computeComparison(todayData.average_sale, lastWeekData.average_sale, true),
  };
}

/**
 * 2. Revenue per day for the last 30 days as a bar chart (shadcn charts)
 * Calendar days in Asia/Colombo. Excludes voided sales.
 */
export async function getLast30DaysRevenue(): Promise<DailyRevenueChartPoint[]> {
  const todayStr = getColomboDateString(new Date());
  const [y, m, d] = todayStr.split('-').map(Number);

  // 30 days window: from (today - 29 days) to today
  const startDateObj = new Date(Date.UTC(y, m - 1, d));
  startDateObj.setUTCDate(startDateObj.getUTCDate() - 29);
  const startDayStr = startDateObj.toISOString().slice(0, 10);

  const startRange = getColomboDayRange(startDayStr);
  const endRange = getColomboDayRange(todayStr);

  const res = await query<{
    day: string;
    revenue: string;
    sales_count: string;
  }>(sql`
    SELECT
      DATE_FORMAT(CONVERT_TZ(created_at, '+00:00', '+05:30'), '%Y-%m-%d') AS day,
      CAST(COALESCE(SUM(total), 0) AS DECIMAL(12,2)) AS revenue,
      CAST(COUNT(id) AS SIGNED) AS sales_count
    FROM sales
    WHERE status != 'voided'
      AND created_at >= ${toSqlDateTime(startRange.startUtc)}
      AND created_at <= ${toSqlDateTime(endRange.endUtc)}
    GROUP BY day
    ORDER BY day ASC;
  `);

  const refunds = await getRefunds(startRange.startUtc, endRange.endUtc, 'day');
  const resultMap = new Map<string, { revenue: string; count: number }>();
  for (const row of res) {
    resultMap.set(row.day, {
      revenue: row.revenue,
      count: Number(row.sales_count),
    });
  }
  for (const [day, r] of refunds) {
    const cur = resultMap.get(day);
    resultMap.set(day, { revenue: minus(cur?.revenue, r.refunds), count: cur?.count ?? 0 });
  }

  // Build continuous 30-day array so days with 0 sales are rendered cleanly
  const chartPoints: DailyRevenueChartPoint[] = [];
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  for (let i = 0; i < 30; i++) {
    const cur = new Date(Date.UTC(y, m - 1, d));
    cur.setUTCDate(cur.getUTCDate() - (29 - i));
    const dayStr = cur.toISOString().slice(0, 10);
    const [, curM, curD] = dayStr.split('-').map(Number);
    const dayLabel = `${curD.toString().padStart(2, '0')} ${monthNames[curM - 1]}`;

    const data = resultMap.get(dayStr);
    const revStr = data?.revenue ?? '0.00';
    const revNum = parseFloat(revStr);

    const intPart = Math.floor(revNum).toLocaleString('en-US');
    const decPart = revNum.toFixed(2).split('.')[1] || '00';

    chartPoints.push({
      date: dayStr,
      dayLabel,
      revenue: revNum,
      revenueDisplay: `Rs. ${intPart}.${decPart}`,
      salesCount: data?.count ?? 0,
    });
  }

  return chartPoints;
}

/**
 * 3. Top 10 parts by quantity and by revenue for a chosen date range.
 * Excludes voided sales.
 */
export async function getTopParts(
  startDateStr?: string,
  endDateStr?: string,
): Promise<{
  byQuantity: TopPartItem[];
  byRevenue: TopPartItem[];
}> {
  const startRange = getColomboDayRange(startDateStr || getColomboDateString(new Date()));
  const endRange = getColomboDayRange(endDateStr || startDateStr || getColomboDateString(new Date()));

  const [resQty, resRev] = await Promise.all([
    query<{
      product_id: number;
      sku: string;
      part_number: string;
      product_name: string;
      total_quantity: string;
      total_revenue: string;
    }>(sql`
      SELECT
        p.id AS product_id,
        p.sku AS sku,
        si.part_number AS part_number,
        si.product_name AS product_name,
        CAST(SUM(si.quantity) AS SIGNED) AS total_quantity,
        CAST(COALESCE(SUM(si.line_total), 0) AS DECIMAL(12,2)) AS total_revenue
      FROM sale_items si
      JOIN sales s ON s.id = si.sale_id
      JOIN products p ON p.id = si.product_id
      WHERE s.status != 'voided'
        AND s.created_at >= ${toSqlDateTime(startRange.startUtc)}
        AND s.created_at <= ${toSqlDateTime(endRange.endUtc)}
      GROUP BY p.id, p.sku, si.part_number, si.product_name
      ORDER BY total_quantity DESC, total_revenue DESC
      LIMIT 10;
    `),
    query<{
      product_id: number;
      sku: string;
      part_number: string;
      product_name: string;
      total_quantity: string;
      total_revenue: string;
    }>(sql`
      SELECT
        p.id AS product_id,
        p.sku AS sku,
        si.part_number AS part_number,
        si.product_name AS product_name,
        CAST(SUM(si.quantity) AS SIGNED) AS total_quantity,
        CAST(COALESCE(SUM(si.line_total), 0) AS DECIMAL(12,2)) AS total_revenue
      FROM sale_items si
      JOIN sales s ON s.id = si.sale_id
      JOIN products p ON p.id = si.product_id
      WHERE s.status != 'voided'
        AND s.created_at >= ${toSqlDateTime(startRange.startUtc)}
        AND s.created_at <= ${toSqlDateTime(endRange.endUtc)}
      GROUP BY p.id, p.sku, si.part_number, si.product_name
      ORDER BY total_revenue DESC, total_quantity DESC
      LIMIT 10;
    `),
  ]);

  return {
    byQuantity: resQty.map((r) => ({
      productId: Number(r.product_id),
      sku: r.sku,
      partNumber: r.part_number,
      productName: r.product_name,
      totalQuantity: Number(r.total_quantity),
      totalRevenue: r.total_revenue,
    })),
    byRevenue: resRev.map((r) => ({
      productId: Number(r.product_id),
      sku: r.sku,
      partNumber: r.part_number,
      productName: r.product_name,
      totalQuantity: Number(r.total_quantity),
      totalRevenue: r.total_revenue,
    })),
  };
}

/**
 * 4. Low stock count: active products with stock_qty <= reorder_level
 */
export async function getLowStockCount(): Promise<number> {
  const res = await query<{ count: string }>(sql`
    SELECT CAST(COUNT(*) AS SIGNED) AS count
    FROM products
    WHERE is_active = true AND stock_qty <= reorder_level;
  `);

  return Number(res[0]?.count ?? 0);
}

/**
 * 5. Sales by cashier for the date range
 * Excludes voided sales.
 */
export async function getSalesByCashier(
  startDateStr?: string,
  endDateStr?: string,
): Promise<CashierPerformanceItem[]> {
  const startRange = getColomboDayRange(startDateStr || getColomboDateString(new Date()));
  const endRange = getColomboDayRange(endDateStr || startDateStr || getColomboDateString(new Date()));

  const res = await query<{
    cashier_id: string;
    cashier_name: string | null;
    cashier_email: string | null;
    sales_count: string;
    total_revenue: string;
    cash_revenue: string;
    card_revenue: string;
    cheque_revenue: string;
    credit_revenue: string;
    gross_profit: string;
  }>(sql`
    SELECT
      s.cashier_id,
      u.name AS cashier_name,
      u.email AS cashier_email,
      CAST(COUNT(s.id) AS SIGNED) AS sales_count,
      CAST(COALESCE(SUM(s.total), 0) AS DECIMAL(12,2)) AS total_revenue,
      CAST(COALESCE(SUM(CASE WHEN s.payment_method = 'cash' THEN s.total ELSE 0 END), 0) AS DECIMAL(12,2)) AS cash_revenue,
      CAST(COALESCE(SUM(CASE WHEN s.payment_method = 'card' THEN s.total ELSE 0 END), 0) AS DECIMAL(12,2)) AS card_revenue,
      CAST(COALESCE(SUM(CASE WHEN s.payment_method = 'cheque' THEN s.total ELSE 0 END), 0) AS DECIMAL(12,2)) AS cheque_revenue,
      CAST(COALESCE(SUM(CASE WHEN s.payment_method = 'credit' THEN s.total ELSE 0 END), 0) AS DECIMAL(12,2)) AS credit_revenue,
      CAST((COALESCE(SUM(items.items_margin), 0) - COALESCE(SUM(s.discount), 0)) AS DECIMAL(12,2)) AS gross_profit
    FROM sales s
    LEFT JOIN \`user\` u ON u.id = s.cashier_id
    LEFT JOIN (
      SELECT
        si.sale_id,
        SUM((si.unit_price - si.unit_cost) * si.quantity) AS items_margin
      FROM sale_items si
      GROUP BY si.sale_id
    ) items ON items.sale_id = s.id
    WHERE s.status != 'voided'
      AND s.created_at >= ${toSqlDateTime(startRange.startUtc)}
      AND s.created_at <= ${toSqlDateTime(endRange.endUtc)}
    GROUP BY s.cashier_id, u.name, u.email
    ORDER BY total_revenue DESC;
  `);

  // Refunds come off the cashier who made the original sale, on the day of the return
  const refunds = await getRefunds(startRange.startUtc, endRange.endUtc, 'cashier');
  const missing = [...refunds.keys()].filter((id) => !res.some((r) => r.cashier_id === id));
  if (missing.length > 0) {
    const names = await query<{ id: string; name: string; email: string }>(
      sql`SELECT id, name, email FROM \`user\` WHERE id IN (${sql.join(missing.map((id) => sql`${id}`), sql`, `)})`,
    );
    for (const id of missing) {
      const u = names.find((n) => n.id === id);
      res.push({
        cashier_id: id,
        cashier_name: u?.name ?? null,
        cashier_email: u?.email ?? null,
        sales_count: '0',
        total_revenue: '0',
        cash_revenue: '0',
        card_revenue: '0',
        cheque_revenue: '0',
        credit_revenue: '0',
        gross_profit: '0',
      });
    }
  }

  return res
    .map((r) => {
      const ref = refunds.get(r.cashier_id) ?? NO_REFUNDS;
      return {
        cashierId: r.cashier_id,
        cashierName: r.cashier_name || 'Unknown Cashier',
        cashierEmail: r.cashier_email || '-',
        salesCount: Number(r.sales_count),
        totalRevenue: minus(r.total_revenue, ref.refunds),
        cashRevenue: minus(r.cash_revenue, ref.cash),
        cardRevenue: minus(r.card_revenue, ref.card),
        chequeRevenue: r.cheque_revenue,
        creditRevenue: minus(r.credit_revenue, ref.credit),
        grossProfit: minus(r.gross_profit, ref.profitLoss),
      };
    })
    .sort((a, b) => Number(b.totalRevenue) - Number(a.totalRevenue));
}

/**
 * 6. Daily sales report for a date range:
 * count, revenue, discount, profit, cash, card
 * Grouped by Colombo calendar day. Excludes voided sales.
 */
export async function getDailySalesReport(
  startDateStr?: string,
  endDateStr?: string,
): Promise<DailySalesReportItem[]> {
  const startRange = getColomboDayRange(startDateStr || getColomboDateString(new Date()));
  const endRange = getColomboDayRange(endDateStr || startDateStr || getColomboDateString(new Date()));

  const res = await query<{
    sale_date: string;
    sales_count: string;
    revenue: string;
    discount: string;
    profit: string;
    cash: string;
    card: string;
    cheque: string;
    credit: string;
  }>(sql`
    SELECT
      DATE_FORMAT(CONVERT_TZ(s.created_at, '+00:00', '+05:30'), '%Y-%m-%d') AS sale_date,
      CAST(COUNT(s.id) AS SIGNED) AS sales_count,
      CAST(COALESCE(SUM(s.total), 0) AS DECIMAL(12,2)) AS revenue,
      CAST(COALESCE(SUM(s.discount), 0) AS DECIMAL(12,2)) AS discount,
      CAST((COALESCE(SUM(items.items_margin), 0) - COALESCE(SUM(s.discount), 0)) AS DECIMAL(12,2)) AS profit,
      CAST(COALESCE(SUM(CASE WHEN s.payment_method = 'cash' THEN s.total ELSE 0 END), 0) AS DECIMAL(12,2)) AS cash,
      CAST(COALESCE(SUM(CASE WHEN s.payment_method = 'card' THEN s.total ELSE 0 END), 0) AS DECIMAL(12,2)) AS card,
      CAST(COALESCE(SUM(CASE WHEN s.payment_method = 'cheque' THEN s.total ELSE 0 END), 0) AS DECIMAL(12,2)) AS cheque,
      CAST(COALESCE(SUM(CASE WHEN s.payment_method = 'credit' THEN s.total ELSE 0 END), 0) AS DECIMAL(12,2)) AS credit
    FROM sales s
    LEFT JOIN (
      SELECT
        si.sale_id,
        SUM((si.unit_price - si.unit_cost) * si.quantity) AS items_margin
      FROM sale_items si
      GROUP BY si.sale_id
    ) items ON items.sale_id = s.id
    WHERE s.status != 'voided'
      AND s.created_at >= ${toSqlDateTime(startRange.startUtc)}
      AND s.created_at <= ${toSqlDateTime(endRange.endUtc)}
    GROUP BY sale_date
    ORDER BY sale_date DESC;
  `);

  const refunds = await getRefunds(startRange.startUtc, endRange.endUtc, 'day');
  const days = [...new Set([...res.map((r) => r.sale_date), ...refunds.keys()])].sort().reverse();

  return days.map((day) => {
    const r = res.find((row) => row.sale_date === day);
    const ref = refunds.get(day) ?? NO_REFUNDS;
    return {
      saleDate: day,
      salesCount: Number(r?.sales_count ?? 0),
      revenue: minus(r?.revenue, ref.refunds),
      discount: minus(r?.discount, new Decimal(0)),
      refunds: ref.refunds.toFixed(2),
      profit: minus(r?.profit, ref.profitLoss),
      cash: minus(r?.cash, ref.cash),
      card: minus(r?.card, ref.card),
      cheque: minus(r?.cheque, new Decimal(0)),
      credit: minus(r?.credit, ref.credit),
    };
  });
}

/**
 * 7. Stock valuation:
 * sum of stock_qty * cost_price per category, plus total.
 * Active products only.
 */
export async function getStockValuationReport(): Promise<StockValuationReport> {
  const [catRes, totalRes] = await Promise.all([
    query<{
      category_id: number;
      category_name: string;
      items_count: string;
      total_units: string;
      valuation: string;
    }>(sql`
      SELECT
        c.id AS category_id,
        c.name AS category_name,
        CAST(COUNT(p.id) AS SIGNED) AS items_count,
        CAST(COALESCE(SUM(p.stock_qty), 0) AS SIGNED) AS total_units,
        CAST(COALESCE(SUM(p.stock_qty * p.cost_price), 0) AS DECIMAL(12,2)) AS valuation
      FROM categories c
      LEFT JOIN products p ON p.category_id = c.id AND p.is_active = true
      GROUP BY c.id, c.name
      ORDER BY valuation DESC, c.name ASC;
    `),
    query<{
      total_items: string;
      total_units: string;
      total_valuation: string;
    }>(sql`
      SELECT
        CAST(COUNT(p.id) AS SIGNED) AS total_items,
        CAST(COALESCE(SUM(p.stock_qty), 0) AS SIGNED) AS total_units,
        CAST(COALESCE(SUM(p.stock_qty * p.cost_price), 0) AS DECIMAL(12,2)) AS total_valuation
      FROM products p
      WHERE p.is_active = true;
    `),
  ]);

  const categories = catRes.map((r) => ({
    categoryId: Number(r.category_id),
    categoryName: r.category_name,
    itemsCount: Number(r.items_count),
    totalUnits: Number(r.total_units),
    valuation: r.valuation,
  }));

  const totalRow = totalRes[0];

  return {
    categories,
    totalItemsCount: Number(totalRow?.total_items ?? 0),
    totalUnits: Number(totalRow?.total_units ?? 0),
    totalValuation: totalRow?.total_valuation ?? '0.00',
  };
}

/**
 * 8. Dead stock:
 * Active parts with stock > 0 and no sales in the last 90 days.
 * Excludes voided sales.
 */
export async function getDeadStockReport(): Promise<DeadStockItem[]> {
  const res = await query<{
    id: number;
    sku: string;
    part_number: string;
    name: string;
    category_name: string;
    brand_name: string | null;
    stock_qty: number;
    cost_price: string;
    selling_price: string;
    tied_up_capital: string;
    last_sold_at: string | null;
  }>(sql`
    SELECT
      p.id,
      p.sku,
      p.part_number,
      p.name,
      c.name AS category_name,
      b.name AS brand_name,
      p.stock_qty,
      CAST(p.cost_price AS DECIMAL(12,2)) AS cost_price,
      CAST(p.price AS DECIMAL(12,2)) AS selling_price,
      CAST((p.stock_qty * p.cost_price) AS DECIMAL(12,2)) AS tied_up_capital,
      (
        SELECT DATE_FORMAT(CONVERT_TZ(MAX(s.created_at), '+00:00', '+05:30'), '%Y-%m-%d %H:%i')
        FROM sale_items si
        JOIN sales s ON s.id = si.sale_id
        WHERE si.product_id = p.id AND s.status != 'voided'
      ) AS last_sold_at
    FROM products p
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN brands b ON b.id = p.brand_id
    WHERE p.is_active = true
      AND p.stock_qty > 0
      AND NOT EXISTS (
        SELECT 1
        FROM sale_items si
        JOIN sales s ON s.id = si.sale_id
        WHERE si.product_id = p.id
          AND s.status != 'voided'
          AND s.created_at >= UTC_TIMESTAMP(3) - INTERVAL 90 DAY
      )
    ORDER BY tied_up_capital DESC, p.name ASC;
  `);

  return res.map((r) => ({
    id: Number(r.id),
    sku: r.sku,
    partNumber: r.part_number,
    name: r.name,
    categoryName: r.category_name,
    brandName: r.brand_name,
    stockQty: Number(r.stock_qty),
    costPrice: r.cost_price,
    sellingPrice: r.selling_price,
    tiedUpCapital: r.tied_up_capital,
    lastSoldAt: r.last_sold_at,
  }));
}
