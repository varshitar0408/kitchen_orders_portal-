import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  Download,
  IndianRupee,
  Mail,
  MessageCircle,
  ReceiptText,
  Save,
  Send,
  TrendingUp,
} from 'lucide-react';
import {
  getIstDateKey,
  isOrderPaid,
  MEAL_META,
  ORDER_TYPE_META,
} from '../data/initialData.ts';
import { fetchAdminOrdersInRange } from '../services/firestoreKitchen.ts';
import {
  buildDailySalesSnapshot,
  filterOrdersByPeriod,
  formatMonthLabel,
  formatReadableDateKey,
  formatWeekRangeLabel,
  getDateRangeBounds,
  getIstMonthKey,
  getIstWeekStartKey,
  getRecentMonthKeys,
  getRecentWeekStartKeys,
  parseEmailList,
  parsePhoneList,
  type DailySalesReportConfigResponse,
  type DailySalesSendResult,
  type SalesReportScope,
} from '../utils/dailySalesReport.ts';
import type { MealTime, Order, OrderType } from '../types.ts';

interface AdminSalesReportViewProps {
  orders: Order[];
}

function formatOrderTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function formatDateTimeShort(iso?: string): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('en-IN', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function csvCell(val: string | number): string {
  const str = String(val ?? '').replace(/\r?\n/g, ' ');
  return `"${str.replace(/"/g, '""')}"`;
}

export function AdminSalesReportView({ orders }: AdminSalesReportViewProps) {
  const todayKey = useMemo(() => getIstDateKey(new Date()), []);
  const currentWeekKey = useMemo(() => getIstWeekStartKey(todayKey), [todayKey]);
  const currentMonthKey = useMemo(() => getIstMonthKey(todayKey), [todayKey]);

  const [reportScope, setReportScope] = useState<SalesReportScope>('date');
  const [selectedDate, setSelectedDate] = useState<string>(todayKey);
  const [selectedWeek, setSelectedWeek] = useState<string>(currentWeekKey);
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonthKey);

  // One-time historical orders fetched for Weekly, Monthly, or older Daily dates
  const [rangeOrders, setRangeOrders] = useState<Order[] | null>(null);
  const [loadingRange, setLoadingRange] = useState(false);
  const [rangeError, setRangeError] = useState<string | null>(null);

  // Automatic Daily Sales Report state
  const [reportConfig, setReportConfig] = useState<DailySalesReportConfigResponse | null>(null);
  const [emailsInput, setEmailsInput] = useState('chefsonam@flourishfoods.in');
  const [phonesInput, setPhonesInput] = useState('');
  const [autoEnabled, setAutoEnabled] = useState(true);
  const [savingConfig, setSavingConfig] = useState(false);
  const [sendingReport, setSendingReport] = useState(false);
  const [configMsg, setConfigMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [lastSendResult, setLastSendResult] = useState<DailySalesSendResult | null>(null);

  const activePeriodKey =
    reportScope === 'date'
      ? selectedDate
      : reportScope === 'week'
        ? selectedWeek
        : reportScope === 'month'
          ? selectedMonth
          : 'all';

  useEffect(() => {
    let active = true;
    fetch('/api/reports/daily-sales/config', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: DailySalesReportConfigResponse | null) => {
        if (!active || !data) return;
        setReportConfig(data);
        setEmailsInput(data.recipientEmails.join(', '));
        setPhonesInput(data.recipientPhones.join(', '));
        setAutoEnabled(data.autoEnabled);
        if (data.lastResult) {
          setLastSendResult(data.lastResult);
        }
      })
      .catch(() => {
        // Ignore transient fetch issues
      });
    return () => {
      active = false;
    };
  }, []);

  // Fetch accurate Firestore orders once when viewing Weekly, Monthly, or a past Daily date
  useEffect(() => {
    const shouldFetchRange =
      reportScope === 'week' ||
      reportScope === 'month' ||
      (reportScope === 'date' && selectedDate !== todayKey);

    if (!shouldFetchRange) {
      setRangeOrders(null);
      setRangeError(null);
      setLoadingRange(false);
      return;
    }

    const bounds = getDateRangeBounds(reportScope, activePeriodKey);
    if (!bounds) {
      setRangeOrders(null);
      return;
    }

    let active = true;
    setLoadingRange(true);
    setRangeError(null);
    fetchAdminOrdersInRange(bounds.start, bounds.end)
      .then((fetched) => {
        if (!active) return;
        setRangeOrders(fetched);
      })
      .catch(() => {
        if (!active) return;
        setRangeOrders(null);
        setRangeError('Showing recently loaded orders only (could not fetch full history).');
      })
      .finally(() => {
        if (active) setLoadingRange(false);
      });

    return () => {
      active = false;
    };
  }, [reportScope, activePeriodKey, selectedDate, todayKey]);

  const sourceOrders = useMemo(() => {
    if (rangeOrders !== null) return rangeOrders;
    return orders;
  }, [rangeOrders, orders]);

  const availableDates = useMemo(() => {
    const set = new Set<string>([todayKey, selectedDate]);
    for (const o of orders) {
      const k = getIstDateKey(o.createdAt);
      if (k) set.add(k);
    }
    return Array.from(set).sort((a, b) => (a < b ? 1 : -1));
  }, [orders, todayKey, selectedDate]);

  const recentWeeks = useMemo(() => getRecentWeekStartKeys(12, todayKey), [todayKey]);
  const recentMonths = useMemo(() => getRecentMonthKeys(12, todayKey), [todayKey]);

  const filteredOrders = useMemo(
    () => filterOrdersByPeriod(sourceOrders, reportScope, activePeriodKey),
    [sourceOrders, reportScope, activePeriodKey]
  );

  const stats = useMemo(
    () => buildDailySalesSnapshot(sourceOrders, activePeriodKey, reportScope),
    [sourceOrders, activePeriodKey, reportScope]
  );

  const handleSaveReportConfig = async (overrideAuto?: boolean) => {
    setConfigMsg(null);
    const parsedEmails = parseEmailList(emailsInput);
    const parsedPhones = parsePhoneList(phonesInput);
    if (parsedEmails.length === 0 && parsedPhones.length === 0) {
      setConfigMsg({
        type: 'err',
        text: 'Enter at least one valid email address or 10-digit WhatsApp number.',
      });
      return;
    }

    const nextAuto = typeof overrideAuto === 'boolean' ? overrideAuto : autoEnabled;
    setSavingConfig(true);
    try {
      const res = await fetch('/api/reports/daily-sales/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipientEmails: parsedEmails,
          recipientPhones: parsedPhones,
          autoEnabled: nextAuto,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as DailySalesReportConfigResponse & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Could not save report settings.');
      }
      setReportConfig(data);
      setEmailsInput(data.recipientEmails.join(', '));
      setPhonesInput(data.recipientPhones.join(', '));
      setAutoEnabled(data.autoEnabled);
      setConfigMsg({
        type: 'ok',
        text:
          typeof overrideAuto === 'boolean'
            ? nextAuto
              ? `Auto-send enabled for ${data.sendTimeLabel}.`
              : 'Auto-send paused.'
            : 'Sales report recipients saved.',
      });
    } catch (err) {
      setConfigMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to save recipients.',
      });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleSendReportNow = async () => {
    setConfigMsg(null);
    const parsedEmails = parseEmailList(emailsInput);
    const parsedPhones = parsePhoneList(phonesInput);
    if (parsedEmails.length === 0 && parsedPhones.length === 0) {
      setConfigMsg({
        type: 'err',
        text: 'Enter at least one valid email address or 10-digit WhatsApp number before sending.',
      });
      return;
    }

    setSendingReport(true);
    try {
      const res = await fetch('/api/reports/daily-sales/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipientEmails: parsedEmails,
          recipientPhones: parsedPhones,
          snapshot: stats,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        result?: DailySalesSendResult;
        config?: DailySalesReportConfigResponse;
        error?: string;
      };
      if (!res.ok || !data.result) {
        throw new Error(data.error || 'Failed to send sales report.');
      }
      setLastSendResult(data.result);
      if (data.config) setReportConfig(data.config);
      if (data.result.summaryStatus === 'sent') {
        setConfigMsg({ type: 'ok', text: 'Sales report sent to all recipients.' });
      } else if (data.result.summaryStatus === 'partial') {
        setConfigMsg({
          type: 'err',
          text: 'Report sent to some recipients. Check channel details below.',
        });
      } else if (data.result.summaryStatus === 'unconfigured') {
        setConfigMsg({
          type: 'err',
          text: 'Email and WhatsApp services are not configured on the server.',
        });
      } else {
        setConfigMsg({
          type: 'err',
          text: 'Could not deliver report. Check channel errors below.',
        });
      }
    } catch (err) {
      setConfigMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to send sales report.',
      });
    } finally {
      setSendingReport(false);
    }
  };

  const handleDownloadCsv = () => {
    const header = [
      'Order ID',
      'Date',
      'Time',
      'Customer',
      'Phone',
      'Email',
      'Mode',
      'Meal Slot',
      'Items',
      'Subtotal (INR)',
      'Delivery Fee (INR)',
      'Total (INR)',
      'Payment Status',
      'UTR / Payment Ref',
      'Order Status',
    ];

    const rows = filteredOrders.map((o) => {
      const delivery = o.deliveryFee ?? (o.orderType === 'delivery' ? 49 : 0);
      const sub = o.subtotal ?? Math.max(0, o.total - delivery);
      const itemsText = o.items
        .map((it) => `${it.qty}x ${it.name}${it.customizable ? ` (${it.flourName})` : ''}`)
        .join('; ');
      return [
        csvCell(o.id),
        csvCell(getIstDateKey(o.createdAt)),
        csvCell(formatOrderTime(o.createdAt)),
        csvCell(o.customerName),
        csvCell(o.phone),
        csvCell(o.customerEmail || ''),
        csvCell(ORDER_TYPE_META[o.orderType]?.label || o.orderType),
        csvCell(MEAL_META[o.mealSlot]?.label || o.mealSlot),
        csvCell(itemsText),
        csvCell(sub),
        csvCell(delivery),
        csvCell(o.total),
        csvCell(isOrderPaid(o) ? 'Received' : 'Pending'),
        csvCell(o.utr || ''),
        csvCell(o.status),
      ].join(',');
    });

    const summaryFooter = [
      '',
      [
        csvCell('SUMMARY'),
        csvCell(activeScopeLabel),
        csvCell(''),
        csvCell(`Total Orders: ${stats.totalOrders}`),
        csvCell(`Avg Order Value: INR ${stats.avgOrderValue}`),
        csvCell(''),
        csvCell(''),
        csvCell(''),
        csvCell(''),
        csvCell(stats.totalSubtotal),
        csvCell(stats.totalDeliveryFees),
        csvCell(stats.totalReceived),
        csvCell('Received'),
        csvCell(''),
        csvCell(''),
      ].join(','),
    ];

    const csv = [header.map(csvCell).join(','), ...rows, ...summaryFooter].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const scopeSlug =
      reportScope === 'date'
        ? `daily-${selectedDate}`
        : reportScope === 'week'
          ? `weekly-${selectedWeek}`
          : reportScope === 'month'
            ? `monthly-${selectedMonth}`
            : 'all-loaded';
    link.download = `flourish-sales-${scopeSlug}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const activeScopeLabel =
    reportScope === 'all'
      ? 'All Recent Orders (up to 50 latest)'
      : reportScope === 'week'
        ? selectedWeek === currentWeekKey
          ? `This Week (${formatWeekRangeLabel(selectedWeek)})`
          : `Week of ${formatWeekRangeLabel(selectedWeek)}`
        : reportScope === 'month'
          ? selectedMonth === currentMonthKey
            ? `This Month (${formatMonthLabel(selectedMonth)})`
            : formatMonthLabel(selectedMonth)
          : selectedDate === todayKey
            ? `Today (${formatReadableDateKey(selectedDate)})`
            : formatReadableDateKey(selectedDate);

  const reportHeading =
    reportScope === 'week'
      ? 'Weekly Sales Report'
      : reportScope === 'month'
        ? 'Monthly Sales Report'
        : reportScope === 'all'
          ? 'All Loaded Orders'
          : 'Daily Sales Report';

  const sendButtonLabel =
    reportScope === 'week'
      ? 'Send Weekly Report'
      : reportScope === 'month'
        ? 'Send Monthly Report'
        : 'Send Report Now';

  const modes: OrderType[] = ['delivery', 'self_pickup', 'dine_in'];
  const meals: MealTime[] = ['breakfast', 'lunch', 'dinner'];
  const maxDayReceived = Math.max(
    1,
    ...(stats.dayBreakdown?.map((d) => d.received) ?? [0])
  );

  return (
    <div className="flex flex-col gap-5">
      {/* Period Selector & CSV Export */}
      <section
        aria-label="Report period controls"
        className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-4 flex flex-col gap-3"
      >
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="inline-flex items-center gap-1.5 text-sm font-semibold text-on-surface">
              <CalendarDays className="w-4 h-4 text-primary" aria-hidden="true" />
              <span>{reportHeading}</span>
            </div>

            <div className="inline-flex items-center bg-surface-container-low p-1 rounded-xl gap-1 flex-wrap">
              {(
                [
                  { id: 'date', label: 'Daily' },
                  { id: 'week', label: 'Weekly' },
                  { id: 'month', label: 'Monthly' },
                  { id: 'all', label: `All (${orders.length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setReportScope(tab.id)}
                  className={`px-3 py-1.5 rounded-lg font-label text-xs font-semibold transition-colors cursor-pointer ${
                    reportScope === tab.id
                      ? 'bg-primary text-on-primary'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            disabled={filteredOrders.length === 0}
            onClick={handleDownloadCsv}
            className="inline-flex items-center gap-1.5 bg-primary text-on-primary px-4 py-2 min-h-[38px] rounded-full font-label text-xs font-semibold hover:bg-success transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Download CSV</span>
          </button>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {reportScope === 'date' && (
            <>
              <select
                aria-label="Select daily sales report date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="rounded-xl bg-surface-container-low border border-outline-variant px-3 py-1.5 text-xs font-semibold text-on-surface focus:border-primary focus:outline-none cursor-pointer"
              >
                {availableDates.map((d) => (
                  <option key={d} value={d}>
                    {d === todayKey
                      ? `Today · ${formatReadableDateKey(d)}`
                      : formatReadableDateKey(d)}
                  </option>
                ))}
              </select>
              <input
                type="date"
                aria-label="Pick any date"
                value={selectedDate}
                max={todayKey}
                onChange={(e) => {
                  if (e.target.value) setSelectedDate(e.target.value);
                }}
                className="rounded-xl bg-surface-container-low border border-outline-variant px-3 py-1.5 text-xs font-semibold text-on-surface focus:border-primary focus:outline-none"
              />
            </>
          )}

          {reportScope === 'week' && (
            <select
              aria-label="Select week for weekly sales report"
              value={selectedWeek}
              onChange={(e) => setSelectedWeek(e.target.value)}
              className="rounded-xl bg-surface-container-low border border-outline-variant px-3 py-1.5 text-xs font-semibold text-on-surface focus:border-primary focus:outline-none cursor-pointer"
            >
              {recentWeeks.map((wk) => (
                <option key={wk} value={wk}>
                  {wk === currentWeekKey
                    ? `This Week · ${formatWeekRangeLabel(wk)}`
                    : formatWeekRangeLabel(wk)}
                </option>
              ))}
            </select>
          )}

          {reportScope === 'month' && (
            <select
              aria-label="Select month for monthly sales report"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="rounded-xl bg-surface-container-low border border-outline-variant px-3 py-1.5 text-xs font-semibold text-on-surface focus:border-primary focus:outline-none cursor-pointer"
            >
              {recentMonths.map((mo) => (
                <option key={mo} value={mo}>
                  {mo === currentMonthKey
                    ? `This Month · ${formatMonthLabel(mo)}`
                    : formatMonthLabel(mo)}
                </option>
              ))}
            </select>
          )}

          <span className="text-xs text-on-surface-variant">
            {loadingRange ? 'Loading full period orders...' : activeScopeLabel}
          </span>
        </div>

        {rangeError && (
          <p role="status" className="text-xs font-medium text-error">
            {rangeError}
          </p>
        )}
      </section>

      {/* Bill Summary KPI Cards */}
      <section aria-label="Bill summary" className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-4 flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-on-surface-variant">
              Total Amount Received
            </span>
            <IndianRupee className="w-4 h-4 text-success" aria-hidden="true" />
          </div>
          <span className="font-mono text-2xl font-bold text-primary tabular-nums">
            ₹{stats.totalReceived.toLocaleString('en-IN')}
          </span>
          <span className="text-[11px] text-on-surface-variant tabular-nums">
            Food ₹{stats.totalSubtotal.toLocaleString('en-IN')} · Delivery ₹
            {stats.totalDeliveryFees.toLocaleString('en-IN')}
          </span>
        </div>

        <div className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-4 flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-on-surface-variant">Total Orders</span>
            <ReceiptText className="w-4 h-4 text-primary" aria-hidden="true" />
          </div>
          <span className="font-mono text-2xl font-bold text-on-surface tabular-nums">
            {stats.totalOrders}
          </span>
          <span className="text-[11px] text-on-surface-variant tabular-nums">
            Ready {stats.readyCount} · Preparing {stats.preparingCount} · Queued {stats.queuedCount}
          </span>
        </div>

        <div className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-4 flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-on-surface-variant">
              Average Order Value
            </span>
            <TrendingUp className="w-4 h-4 text-secondary" aria-hidden="true" />
          </div>
          <span className="font-mono text-2xl font-bold text-on-surface tabular-nums">
            ₹{stats.avgOrderValue.toLocaleString('en-IN')}
          </span>
          <span className="text-[11px] text-on-surface-variant">{activeScopeLabel}</span>
        </div>
      </section>

      {/* Day-by-Day Sales Breakdown (Weekly & Monthly views) */}
      {(reportScope === 'week' || reportScope === 'month') && stats.dayBreakdown && (
        <section
          aria-label="Day-by-day sales breakdown"
          className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-5 flex flex-col gap-3.5"
        >
          <h2 className="font-headline text-base font-bold text-on-surface">
            {reportScope === 'week' ? 'Daily Breakdown (Mon – Sun)' : 'Daily Breakdown This Month'}
          </h2>
          {stats.dayBreakdown.length === 0 ? (
            <p className="text-xs sm:text-sm text-on-surface-variant py-2">
              No orders recorded for {activeScopeLabel}.
            </p>
          ) : (
            <div className="flex flex-col gap-2.5">
              {stats.dayBreakdown.map((day) => {
                const pct =
                  day.received > 0 ? Math.round((day.received / maxDayReceived) * 100) : 0;
                return (
                  <div key={day.dateKey} className="flex flex-col gap-1">
                    <div className="flex items-center justify-between text-xs sm:text-sm">
                      <span className="font-semibold text-on-surface">
                        {day.label}{' '}
                        <span className="font-normal text-on-surface-variant">
                          ({day.orders} {day.orders === 1 ? 'order' : 'orders'})
                        </span>
                      </span>
                      <span className="font-mono font-bold text-primary tabular-nums">
                        ₹{day.received.toLocaleString('en-IN')}
                      </span>
                    </div>
                    <progress
                      value={pct}
                      max={100}
                      aria-label={`${day.label} received ₹${day.received}`}
                      className="w-full h-2 overflow-hidden rounded-full bg-surface-container-low [&::-webkit-progress-bar]:bg-surface-container-low [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-value]:bg-primary [&::-webkit-progress-value]:rounded-full [&::-moz-progress-bar]:bg-primary"
                    />
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Breakdown by Order Mode & Meal Slot */}
      <section aria-label="Sales breakdowns" className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <article className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-5 flex flex-col gap-3.5">
          <h2 className="font-headline text-base font-bold text-on-surface">
            Sales by Order Mode
          </h2>
          <div className="flex flex-col gap-3">
            {modes.map((mode) => {
              const entry = stats.byMode[mode];
              const pct =
                stats.grossAllAmount > 0
                  ? Math.round((entry.amount / stats.grossAllAmount) * 100)
                  : 0;
              return (
                <div key={mode} className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-xs sm:text-sm">
                    <span className="font-semibold text-on-surface">
                      {ORDER_TYPE_META[mode].label}{' '}
                      <span className="font-normal text-on-surface-variant">
                        ({entry.count} {entry.count === 1 ? 'order' : 'orders'})
                      </span>
                    </span>
                    <span className="font-mono font-bold text-on-surface tabular-nums">
                      ₹{entry.amount.toLocaleString('en-IN')} ({pct}%)
                    </span>
                  </div>
                  <progress
                    value={pct}
                    max={100}
                    aria-label={`${ORDER_TYPE_META[mode].label} share ${pct}%`}
                    className="w-full h-2 overflow-hidden rounded-full bg-surface-container-low [&::-webkit-progress-bar]:bg-surface-container-low [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-value]:bg-primary [&::-webkit-progress-value]:rounded-full [&::-moz-progress-bar]:bg-primary"
                  />
                </div>
              );
            })}
          </div>
        </article>

        <article className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-5 flex flex-col gap-3.5">
          <h2 className="font-headline text-base font-bold text-on-surface">
            Sales by Meal Slot
          </h2>
          <div className="flex flex-col gap-3">
            {meals.map((meal) => {
              const entry = stats.byMeal[meal];
              const pct =
                stats.grossAllAmount > 0
                  ? Math.round((entry.amount / stats.grossAllAmount) * 100)
                  : 0;
              return (
                <div key={meal} className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-xs sm:text-sm">
                    <span className="font-semibold text-on-surface">
                      {MEAL_META[meal].label}{' '}
                      <span className="font-normal text-on-surface-variant">
                        ({entry.count} {entry.count === 1 ? 'order' : 'orders'})
                      </span>
                    </span>
                    <span className="font-mono font-bold text-on-surface tabular-nums">
                      ₹{entry.amount.toLocaleString('en-IN')} ({pct}%)
                    </span>
                  </div>
                  <progress
                    value={pct}
                    max={100}
                    aria-label={`${MEAL_META[meal].label} share ${pct}%`}
                    className="w-full h-2 overflow-hidden rounded-full bg-surface-container-low [&::-webkit-progress-bar]:bg-surface-container-low [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-value]:bg-secondary [&::-webkit-progress-value]:rounded-full [&::-moz-progress-bar]:bg-secondary"
                  />
                </div>
              );
            })}
          </div>
        </article>
      </section>

      {/* Top Selling Dishes */}
      <section
        aria-label="Item-wise sales breakdown"
        className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-5 flex flex-col gap-3"
      >
        <h2 className="font-headline text-base font-bold text-on-surface">
          Item-Wise Sales Breakdown
        </h2>
        {stats.topDishes.length === 0 ? (
          <p className="text-xs sm:text-sm text-on-surface-variant py-3">
            No orders recorded for {activeScopeLabel}.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm border-collapse">
              <thead>
                <tr className="border-b border-outline-variant text-on-surface-variant">
                  <th className="py-2 pr-3 font-semibold">Dish Name</th>
                  <th className="py-2 px-3 font-semibold text-right">Qty Sold</th>
                  <th className="py-2 pl-3 font-semibold text-right">Revenue</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container-low">
                {stats.topDishes.map((dish) => (
                  <tr key={dish.name}>
                    <td className="py-2.5 pr-3 font-medium text-on-surface">{dish.name}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-on-surface">
                      {dish.qty}
                    </td>
                    <td className="py-2.5 pl-3 text-right font-mono font-semibold tabular-nums text-primary">
                      ₹{dish.revenue.toLocaleString('en-IN')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Detailed Orders Ledger */}
      <section
        aria-label="Detailed orders ledger"
        className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-5 flex flex-col gap-3"
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="font-headline text-base font-bold text-on-surface">
            Detailed Order Ledger ({filteredOrders.length})
          </h2>
          <span className="text-xs text-on-surface-variant">{activeScopeLabel}</span>
        </div>

        {filteredOrders.length === 0 ? (
          <p className="text-xs sm:text-sm text-on-surface-variant py-3">
            Orders placed during this period will appear here with payment reference and totals.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse min-w-[720px]">
              <thead>
                <tr className="border-b border-outline-variant text-on-surface-variant">
                  <th className="py-2 pr-2 font-semibold">Order</th>
                  <th className="py-2 px-2 font-semibold">Customer</th>
                  <th className="py-2 px-2 font-semibold">Mode / Meal</th>
                  <th className="py-2 px-2 font-semibold">Items</th>
                  <th className="py-2 px-2 font-semibold text-right">Subtotal</th>
                  <th className="py-2 px-2 font-semibold text-right">Delivery</th>
                  <th className="py-2 px-2 font-semibold text-right">Total</th>
                  <th className="py-2 pl-2 font-semibold">Payment Ref</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container-low">
                {filteredOrders.map((order) => {
                  const delivery =
                    order.deliveryFee ?? (order.orderType === 'delivery' ? 49 : 0);
                  const sub = order.subtotal ?? Math.max(0, order.total - delivery);
                  return (
                    <tr key={order.id} className="align-top">
                      <td className="py-2.5 pr-2 whitespace-nowrap">
                        <div className="font-mono font-semibold text-primary">#{order.id}</div>
                        <div className="text-[11px] text-on-surface-variant">
                          {formatReadableDateKey(getIstDateKey(order.createdAt))} ·{' '}
                          {formatOrderTime(order.createdAt)}
                        </div>
                      </td>
                      <td className="py-2.5 px-2">
                        <div className="font-semibold text-on-surface">{order.customerName}</div>
                        <div className="font-mono text-[11px] text-on-surface-variant">
                          {order.phone}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 whitespace-nowrap">
                        <div className="text-on-surface font-medium">
                          {ORDER_TYPE_META[order.orderType]?.label || order.orderType}
                        </div>
                        <div className="text-[11px] text-on-surface-variant">
                          {MEAL_META[order.mealSlot]?.label || order.mealSlot}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 max-w-[200px]">
                        <div className="text-on-surface">
                          {order.items.map((it) => `${it.qty}× ${it.name}`).join(', ')}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-on-surface">
                        ₹{sub}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-on-surface">
                        ₹{delivery}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono font-bold tabular-nums text-primary">
                        ₹{order.total}
                      </td>
                      <td className="py-2.5 pl-2 whitespace-nowrap">
                        <div
                          className={
                            isOrderPaid(order)
                              ? 'text-success font-semibold'
                              : 'text-error font-semibold'
                          }
                        >
                          {isOrderPaid(order) ? 'Received' : 'Pending'}
                        </div>
                        <div className="font-mono text-[11px] text-on-surface-variant">
                          {order.utr || '—'}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Automatic Daily Sales Report Delivery */}
      <section
        aria-label="Automatic daily sales report delivery"
        className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-5 flex flex-col gap-4"
      >
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex flex-col gap-0.5">
            <h2 className="font-headline text-base font-bold text-on-surface">
              Automatic Daily Sales Report
            </h2>
            <p className="text-xs text-on-surface-variant">
              Sent daily via Email at{' '}
              <strong>{reportConfig?.sendTimeLabel || '9:35 PM IST'}</strong>. Separate multiple
              recipients with commas.
            </p>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={autoEnabled}
            disabled={savingConfig}
            onClick={() => {
              const next = !autoEnabled;
              setAutoEnabled(next);
              void handleSaveReportConfig(next);
            }}
            className={`px-3.5 py-2 min-h-[38px] rounded-full font-label text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60 ${
              autoEnabled
                ? 'bg-primary text-on-primary hover:bg-success'
                : 'bg-surface-container-low text-on-surface-variant hover:text-on-surface border border-outline-variant'
            }`}
          >
            {autoEnabled
              ? `Auto-Send ON (${reportConfig?.sendTimeLabel || '9:35 PM IST'})`
              : 'Auto-Send OFF'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-xs font-semibold text-on-surface">
            <span className="inline-flex items-center gap-1.5">
              <Mail className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
              <span>Email Recipients</span>
            </span>
            <input
              type="text"
              value={emailsInput}
              onChange={(e) => setEmailsInput(e.target.value)}
              placeholder="chefsonam@flourishfoods.in"
              className="rounded-xl bg-surface-container-low border border-outline-variant px-3.5 py-2.5 text-xs sm:text-sm font-normal text-on-surface focus:border-primary focus:outline-none"
            />
          </label>

          <label className="flex flex-col gap-1 text-xs font-semibold text-on-surface">
            <span className="inline-flex items-center gap-1.5">
              <MessageCircle className="w-3.5 h-3.5 text-success" aria-hidden="true" />
              <span>WhatsApp Numbers (optional, 10-digit)</span>
            </span>
            <input
              type="text"
              value={phonesInput}
              onChange={(e) => setPhonesInput(e.target.value)}
              placeholder="Optional (leave blank for email only)"
              className="rounded-xl bg-surface-container-low border border-outline-variant px-3.5 py-2.5 text-xs sm:text-sm font-mono font-normal text-on-surface focus:border-primary focus:outline-none"
            />
          </label>
        </div>

        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="text-xs text-on-surface-variant">
            {reportConfig?.lastSentAt ? (
              <span>Last sent: {formatDateTimeShort(reportConfig.lastSentAt)}</span>
            ) : (
              <span>Not sent automatically yet today.</span>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              disabled={savingConfig}
              onClick={() => void handleSaveReportConfig()}
              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-full border border-outline-variant bg-surface-container-low text-on-surface hover:border-primary font-label text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-60 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{savingConfig ? 'Saving...' : 'Save Recipients'}</span>
            </button>

            <button
              type="button"
              disabled={sendingReport}
              onClick={() => void handleSendReportNow()}
              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-full bg-primary text-on-primary hover:bg-success font-label text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-60 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{sendingReport ? 'Sending...' : sendButtonLabel}</span>
            </button>
          </div>
        </div>

        {configMsg && (
          <p
            role="status"
            className={`text-xs font-semibold ${
              configMsg.type === 'ok' ? 'text-success' : 'text-error'
            }`}
          >
            {configMsg.text}
          </p>
        )}

        {lastSendResult &&
          (lastSendResult.emails.length > 0 || lastSendResult.whatsapps.length > 0) && (
            <div className="bg-surface-container-low rounded-xl p-3 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-on-surface-variant">
                <span>Delivery Status ({formatReadableDateKey(lastSendResult.dateKey)})</span>
                <span>{formatDateTimeShort(lastSendResult.sentAt)}</span>
              </div>
              <div className="flex flex-col gap-1.5">
                {lastSendResult.emails.map((item) => (
                  <div
                    key={`email-${item.target}`}
                    className="flex items-start justify-between gap-2 text-xs"
                  >
                    <div className="flex items-start gap-1.5 min-w-0">
                      {item.status === 'sent' ? (
                        <CheckCircle2
                          className="w-3.5 h-3.5 text-success shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                      ) : (
                        <AlertCircle
                          className="w-3.5 h-3.5 text-error shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                      )}
                      <div className="flex flex-col min-w-0">
                        <span className="text-on-surface font-medium truncate">
                          Email · {item.target}
                        </span>
                        {item.error && (
                          <span className="text-[11px] text-error break-words">{item.error}</span>
                        )}
                      </div>
                    </div>
                    <span
                      className={`font-semibold capitalize shrink-0 ${
                        item.status === 'sent' ? 'text-success' : 'text-error'
                      }`}
                    >
                      {item.status}
                    </span>
                  </div>
                ))}

                {lastSendResult.whatsapps.map((item) => (
                  <div
                    key={`wa-${item.target}`}
                    className="flex items-start justify-between gap-2 text-xs"
                  >
                    <div className="flex items-start gap-1.5 min-w-0">
                      {item.status === 'sent' ? (
                        <CheckCircle2
                          className="w-3.5 h-3.5 text-success shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                      ) : (
                        <AlertCircle
                          className="w-3.5 h-3.5 text-error shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                      )}
                      <div className="flex flex-col min-w-0">
                        <span className="text-on-surface font-medium font-mono truncate">
                          WhatsApp · {item.target}
                        </span>
                        {item.error && (
                          <span className="text-[11px] text-error break-words">{item.error}</span>
                        )}
                      </div>
                    </div>
                    <span
                      className={`font-semibold capitalize shrink-0 ${
                        item.status === 'sent' ? 'text-success' : 'text-error'
                      }`}
                    >
                      {item.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
      </section>
    </div>
  );
}
