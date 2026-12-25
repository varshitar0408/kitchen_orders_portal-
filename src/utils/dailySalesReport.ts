import {
  getIstDateKey,
  isOrderPaid,
  MEAL_META,
  ORDER_TYPE_META,
} from '../data/initialData.ts';
import type { MealTime, Order, OrderType } from '../types.ts';

export type SalesReportScope = 'date' | 'week' | 'month' | 'all';

export interface DailySalesBucket {
  count: number;
  amount: number;
}

export interface DailySalesDishEntry {
  name: string;
  qty: number;
  revenue: number;
}

export interface PeriodDayEntry {
  dateKey: string;
  label: string;
  orders: number;
  received: number;
}

export interface DailySalesSnapshot {
  dateKey: string;
  readableDate: string;
  periodType?: SalesReportScope;
  totalReceived: number;
  totalSubtotal: number;
  totalDeliveryFees: number;
  totalOrders: number;
  paidOrdersCount: number;
  avgOrderValue: number;
  readyCount: number;
  preparingCount: number;
  queuedCount: number;
  grossAllAmount: number;
  byMode: Record<OrderType, DailySalesBucket>;
  byMeal: Record<MealTime, DailySalesBucket>;
  topDishes: DailySalesDishEntry[];
  dayBreakdown?: PeriodDayEntry[];
  updatedAt: string;
}

export interface DailySalesChannelResult {
  target: string;
  status: 'sent' | 'failed' | 'unconfigured';
  error?: string;
  sentAt?: string;
}

export interface DailySalesSendResult {
  sentAt: string;
  dateKey: string;
  emails: DailySalesChannelResult[];
  whatsapps: DailySalesChannelResult[];
  summaryStatus: 'sent' | 'partial' | 'failed' | 'unconfigured';
}

export interface DailySalesReportConfigResponse {
  recipientEmails: string[];
  recipientPhones: string[];
  autoEnabled: boolean;
  sendTimeLabel: string;
  sendMinutesIst: number;
  lastSentDateIst?: string;
  lastSentAt?: string;
  lastResult?: DailySalesSendResult;
  hasSnapshotForToday: boolean;
  snapshotUpdatedAt?: string;
}

export function formatReadableDateKey(dateKey: string): string {
  if (!dateKey) return 'Unknown Date';
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  return new Date(y, m - 1, d).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function getIstWeekStartKey(dateKey: string = getIstDateKey()): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  const dt = new Date(Date.UTC(y, m - 1, d));
  const utcDay = dt.getUTCDay(); // 0 = Sun, 1 = Mon, ...
  const diffFromMonday = utcDay === 0 ? -6 : 1 - utcDay;
  return addDaysToDateKey(dateKey, diffFromMonday);
}

export function getIstWeekEndKey(weekStartKey: string): string {
  return addDaysToDateKey(weekStartKey, 6);
}

export function formatWeekRangeLabel(weekStartKey: string): string {
  const endKey = getIstWeekEndKey(weekStartKey);
  const [sy, sm, sd] = weekStartKey.split('-').map(Number);
  const [ey, em, ed] = endKey.split('-').map(Number);
  if (!sy || !sm || !sd || !ey || !em || !ed) return weekStartKey;
  const startLabel = new Date(sy, sm - 1, sd).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
  });
  const endLabel = new Date(ey, em - 1, ed).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  return `${startLabel} – ${endLabel}`;
}

export function getIstMonthKey(dateKey: string = getIstDateKey()): string {
  return dateKey.slice(0, 7);
}

export function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return monthKey;
  return new Date(y, m - 1, 1).toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
  });
}

export function getRecentWeekStartKeys(count = 12, todayKey: string = getIstDateKey()): string[] {
  const currentStart = getIstWeekStartKey(todayKey);
  const list: string[] = [];
  for (let i = 0; i < count; i += 1) {
    list.push(addDaysToDateKey(currentStart, -7 * i));
  }
  return list;
}

export function getRecentMonthKeys(count = 12, todayKey: string = getIstDateKey()): string[] {
  const [y, m] = todayKey.split('-').map(Number);
  if (!y || !m) return [getIstMonthKey(todayKey)];
  const list: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const dt = new Date(Date.UTC(y, m - 1 - i, 1));
    const yy = dt.getUTCFullYear();
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    list.push(`${yy}-${mm}`);
  }
  return list;
}

export function getDateRangeBounds(
  scope: SalesReportScope,
  key: string
): { start: Date; end: Date } | null {
  if (scope === 'all') return null;
  if (scope === 'date') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
    return {
      start: new Date(`${key}T00:00:00+05:30`),
      end: new Date(`${key}T23:59:59.999+05:30`),
    };
  }
  if (scope === 'week') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
    const endKey = getIstWeekEndKey(key);
    return {
      start: new Date(`${key}T00:00:00+05:30`),
      end: new Date(`${endKey}T23:59:59.999+05:30`),
    };
  }
  if (scope === 'month') {
    if (!/^\d{4}-\d{2}$/.test(key)) return null;
    const [y, m] = key.split('-').map(Number);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const endKey = `${key}-${String(lastDay).padStart(2, '0')}`;
    return {
      start: new Date(`${key}-01T00:00:00+05:30`),
      end: new Date(`${endKey}T23:59:59.999+05:30`),
    };
  }
  return null;
}

export function filterOrdersByPeriod(
  orders: Order[],
  scope: SalesReportScope,
  key: string
): Order[] {
  if (scope === 'all') return orders;
  if (scope === 'date') {
    return orders.filter((o) => getIstDateKey(o.createdAt) === key);
  }
  if (scope === 'week') {
    const endKey = getIstWeekEndKey(key);
    return orders.filter((o) => {
      const dKey = getIstDateKey(o.createdAt);
      return dKey >= key && dKey <= endKey;
    });
  }
  if (scope === 'month') {
    return orders.filter((o) => getIstMonthKey(getIstDateKey(o.createdAt)) === key);
  }
  return orders;
}

export function parseEmailList(raw: string | string[] | undefined): string[] {
  const parts = Array.isArray(raw) ? raw : String(raw ?? '').split(/[,;\n]+/);
  const seen = new Set<string>();
  const valid: string[] = [];
  for (const part of parts) {
    const clean = String(part ?? '').trim().toLowerCase();
    if (!clean) continue;
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean) && !seen.has(clean)) {
      seen.add(clean);
      valid.push(clean);
    }
  }
  return valid.slice(0, 10);
}

export function parsePhoneList(raw: string | string[] | undefined): string[] {
  const parts = Array.isArray(raw) ? raw : String(raw ?? '').split(/[,;\n]+/);
  const seen = new Set<string>();
  const valid: string[] = [];
  for (const part of parts) {
    const digits = String(part ?? '').replace(/\D/g, '');
    let normalized = '';
    if (digits.length === 10) {
      normalized = digits;
    } else if (digits.length === 12 && digits.startsWith('91')) {
      normalized = digits.slice(2);
    } else if (digits.length >= 10 && digits.length <= 15) {
      normalized = digits;
    }
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      valid.push(normalized);
    }
  }
  return valid.slice(0, 10);
}

export function buildDailySalesSnapshot(
  orders: Order[],
  periodKey: string = getIstDateKey(),
  scope: SalesReportScope = 'date'
): DailySalesSnapshot {
  const filtered = filterOrdersByPeriod(orders, scope, periodKey);

  let totalReceived = 0;
  let totalSubtotal = 0;
  let totalDeliveryFees = 0;
  let paidOrdersCount = 0;
  let readyCount = 0;
  let preparingCount = 0;
  let queuedCount = 0;
  let grossAllAmount = 0;

  const byMode: Record<OrderType, DailySalesBucket> = {
    delivery: { count: 0, amount: 0 },
    self_pickup: { count: 0, amount: 0 },
    dine_in: { count: 0, amount: 0 },
  };

  const byMeal: Record<MealTime, DailySalesBucket> = {
    breakfast: { count: 0, amount: 0 },
    lunch: { count: 0, amount: 0 },
    dinner: { count: 0, amount: 0 },
    extras: { count: 0, amount: 0 },
  };

  const dishMap = new Map<string, DailySalesDishEntry>();
  const dayMap = new Map<string, { orders: number; received: number }>();

  for (const o of filtered) {
    const paid = isOrderPaid(o);
    const delivery = o.deliveryFee ?? (o.orderType === 'delivery' ? 49 : 0);
    const sub = o.subtotal ?? Math.max(0, o.total - delivery);
    grossAllAmount += o.total;

    const dKey = getIstDateKey(o.createdAt);
    if (dKey) {
      const bucket = dayMap.get(dKey) || { orders: 0, received: 0 };
      bucket.orders += 1;
      if (paid) bucket.received += o.total;
      dayMap.set(dKey, bucket);
    }

    if (paid) {
      totalReceived += o.total;
      totalSubtotal += sub;
      totalDeliveryFees += delivery;
      paidOrdersCount += 1;
    }

    if (o.status === 'ready') readyCount += 1;
    else if (o.status === 'queued') queuedCount += 1;
    else preparingCount += 1;

    if (byMode[o.orderType]) {
      byMode[o.orderType].count += 1;
      byMode[o.orderType].amount += o.total;
    }

    const mealKey: MealTime =
      o.mealSlot === 'breakfast' ||
      o.mealSlot === 'lunch' ||
      o.mealSlot === 'dinner' ||
      o.mealSlot === 'extras'
        ? o.mealSlot
        : 'lunch';
    byMeal[mealKey].count += 1;
    byMeal[mealKey].amount += o.total;

    for (const item of o.items) {
      const key = item.name.trim().toLowerCase();
      const existing = dishMap.get(key);
      if (existing) {
        existing.qty += item.qty;
        existing.revenue += item.lineTotal;
      } else {
        dishMap.set(key, {
          name: item.name,
          qty: item.qty,
          revenue: item.lineTotal,
        });
      }
    }
  }

  const totalOrders = filtered.length;
  const avgOrderValue =
    paidOrdersCount > 0 ? Math.round(totalReceived / paidOrdersCount) : 0;

  const topDishes = Array.from(dishMap.values()).sort(
    (a, b) => b.revenue - a.revenue || b.qty - a.qty
  );

  let readableDate = formatReadableDateKey(periodKey);
  let dayBreakdown: PeriodDayEntry[] | undefined;

  if (scope === 'week') {
    readableDate = formatWeekRangeLabel(periodKey);
    dayBreakdown = Array.from({ length: 7 }, (_, i) => {
      const dk = addDaysToDateKey(periodKey, i);
      const entry = dayMap.get(dk) || { orders: 0, received: 0 };
      const [y, m, d] = dk.split('-').map(Number);
      const label = new Date(y, m - 1, d).toLocaleDateString('en-IN', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
      });
      return { dateKey: dk, label, orders: entry.orders, received: entry.received };
    });
  } else if (scope === 'month') {
    readableDate = formatMonthLabel(periodKey);
    dayBreakdown = Array.from(dayMap.entries())
      .sort(([a], [b]) => (a < b ? 1 : -1))
      .map(([dk, entry]) => ({
        dateKey: dk,
        label: formatReadableDateKey(dk),
        orders: entry.orders,
        received: entry.received,
      }));
  } else if (scope === 'all') {
    readableDate = 'All Loaded Orders';
  }

  const safeDateKey = /^\d{4}-\d{2}-\d{2}$/.test(periodKey) ? periodKey : getIstDateKey();

  return {
    dateKey: safeDateKey,
    readableDate,
    periodType: scope,
    totalReceived,
    totalSubtotal,
    totalDeliveryFees,
    totalOrders,
    paidOrdersCount,
    avgOrderValue,
    readyCount,
    preparingCount,
    queuedCount,
    grossAllAmount,
    byMode,
    byMeal,
    topDishes,
    dayBreakdown,
    updatedAt: new Date().toISOString(),
  };
}

export function formatDailySalesReportText(snapshot: DailySalesSnapshot): string {
  const fmt = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
  const titlePrefix =
    snapshot.periodType === 'week'
      ? 'Weekly Sales Report'
      : snapshot.periodType === 'month'
        ? 'Monthly Sales Report'
        : snapshot.periodType === 'all'
          ? 'Sales Report Summary'
          : 'Daily Sales Report';

  const lines: string[] = [
    `Flourish Kitchen by Chef Sonam`,
    `${titlePrefix} · ${snapshot.readableDate}`,
    `────────────────────────`,
    `Total Amount Received: ${fmt(snapshot.totalReceived)}`,
    `  Food Subtotal: ${fmt(snapshot.totalSubtotal)}`,
    `  Delivery Fees: ${fmt(snapshot.totalDeliveryFees)}`,
    `Total Orders: ${snapshot.totalOrders} (Paid: ${snapshot.paidOrdersCount})`,
    `  Ready: ${snapshot.readyCount} | Preparing: ${snapshot.preparingCount} | Queued: ${snapshot.queuedCount}`,
    `Average Order Value: ${fmt(snapshot.avgOrderValue)}`,
    ``,
    `By Order Mode:`,
    `  ${ORDER_TYPE_META.delivery.label}: ${snapshot.byMode.delivery.count} (${fmt(snapshot.byMode.delivery.amount)})`,
    `  ${ORDER_TYPE_META.self_pickup.label}: ${snapshot.byMode.self_pickup.count} (${fmt(snapshot.byMode.self_pickup.amount)})`,
    `  ${ORDER_TYPE_META.dine_in.label}: ${snapshot.byMode.dine_in.count} (${fmt(snapshot.byMode.dine_in.amount)})`,
    ``,
    `By Meal Slot:`,
    `  ${MEAL_META.breakfast.label}: ${snapshot.byMeal.breakfast.count} (${fmt(snapshot.byMeal.breakfast.amount)})`,
    `  ${MEAL_META.lunch.label}: ${snapshot.byMeal.lunch.count} (${fmt(snapshot.byMeal.lunch.amount)})`,
    `  ${MEAL_META.dinner.label}: ${snapshot.byMeal.dinner.count} (${fmt(snapshot.byMeal.dinner.amount)})`,
  ];

  if (snapshot.topDishes.length > 0) {
    lines.push(``, `Item-Wise Sales:`);
    for (const dish of snapshot.topDishes.slice(0, 15)) {
      lines.push(`  • ${dish.name}: ${dish.qty} sold (${fmt(dish.revenue)})`);
    }
  } else {
    lines.push(``, `No orders recorded for this period yet.`);
  }

  return lines.join('\n');
}
