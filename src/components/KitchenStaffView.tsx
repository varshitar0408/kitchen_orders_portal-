import { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowLeft,
  CheckCheck,
  CheckCircle2,
  ChefHat,
  Clock,
  Lock,
  LogOut,
  Mail,
  MessageCircle,
  RefreshCw,
  Volume2,
} from 'lucide-react';
import {
  BRAND_LOGO_URL,
  buildEmailReadyDeepLink,
  buildEmailStartedDeepLink,
  buildWhatsAppReadyLink,
  isMealOrderingOpen,
  isOrderPaid,
  MEAL_META,
  MEAL_WINDOWS,
  ORDER_TYPE_META,
} from '../data/initialData.ts';
import { playKitchenBellChime } from '../services/thermalPrinter.ts';
import type { Order, OrderStatus, ScreenId, SmsNotificationInfo } from '../types.ts';

interface KitchenStaffViewProps {
  authReady: boolean;
  currentUser: User | null;
  isAdminUser: boolean;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  orders: Order[];
  onUpdateOrderStatus: (
    orderId: string,
    status: OrderStatus
  ) => Promise<SmsNotificationInfo | undefined>;
  onNavigate?: (screen: ScreenId) => void;
}

function formatKitchenTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function formatSentEmailText(
  info: SmsNotificationInfo,
  order: Order,
  includeAutomatically = false
): string {
  const target = info.to || '';
  const modeSuffix = includeAutomatically ? ' sent automatically to ' : ' sent to ';
  const note = info.error ? ` (${info.error})` : '';
  if (target === 'Email+WA') {
    const emailPart = order.customerEmail || 'email';
    return `Email & WhatsApp${modeSuffix}${emailPart} & ${order.phone}`;
  }
  if (target.startsWith('WhatsApp ')) {
    return `WhatsApp${modeSuffix}${target.replace(/^WhatsApp\s+/, '')}${note}`;
  }
  const addr = order.customerEmail || target.replace(/^Email\s+/, '') || 'customer';
  return `Email${modeSuffix}${addr}${note}`;
}

export function KitchenStaffView({
  authReady,
  currentUser,
  isAdminUser,
  onSignIn,
  onSignOut,
  orders,
  onUpdateOrderStatus,
  onNavigate,
}: KitchenStaffViewProps) {
  const [filter, setFilter] = useState<'queued' | 'preparing' | 'ready'>('preparing');
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [lastReadyOrderId, setLastReadyOrderId] = useState<string | null>(null);
  const [lastStartedOrderId, setLastStartedOrderId] = useState<string | null>(null);
  const [lastSmsResult, setLastSmsResult] = useState<SmsNotificationInfo | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const knownOrderIdsRef = useRef<Set<string>>(new Set(orders.map((o) => o.id)));
  const autoStartedIdsRef = useRef<Set<string>>(new Set());

  // Alert kitchen staff with a chime whenever a brand-new paid order arrives
  useEffect(() => {
    let hasNewOrder = false;
    for (const order of orders) {
      if (!knownOrderIdsRef.current.has(order.id)) {
        knownOrderIdsRef.current.add(order.id);
        if (order.status === 'preparing' || order.status === 'queued') {
          hasNewOrder = true;
        }
      }
    }
    if (hasNewOrder && soundEnabled) {
      playKitchenBellChime();
    }
  }, [orders, soundEnabled]);

  // Automatically start queued orders and email the customer once the meal window opens
  useEffect(() => {
    if (!isAdminUser) return;
    const processQueued = () => {
      for (const order of orders) {
        if (
          order.status === 'queued' &&
          isOrderPaid(order) &&
          isMealOrderingOpen(order.mealSlot) &&
          !autoStartedIdsRef.current.has(order.id)
        ) {
          autoStartedIdsRef.current.add(order.id);
          setLastStartedOrderId(order.id);
          void onUpdateOrderStatus(order.id, 'preparing');
        }
      }
    };
    processQueued();
    const timer = window.setInterval(processQueued, 15000);
    return () => window.clearInterval(timer);
  }, [orders, isAdminUser, onUpdateOrderStatus]);

  const paidOrders = orders.filter((order) => isOrderPaid(order));
  const queuedOrders = paidOrders.filter((o) => o.status === 'queued');
  const preparingOrders = paidOrders.filter((o) => o.status === 'preparing');
  const readyOrders = paidOrders.filter((o) => o.status === 'ready');
  const visibleOrders =
    filter === 'queued' ? queuedOrders : filter === 'preparing' ? preparingOrders : readyOrders;
  const lastReadyOrder = lastReadyOrderId
    ? orders.find((o) => o.id === lastReadyOrderId) || null
    : null;
  const lastStartedOrder = lastStartedOrderId
    ? orders.find((o) => o.id === lastStartedOrderId) || null
    : null;

  const handleStartQueuedOrder = async (order: Order) => {
    autoStartedIdsRef.current.add(order.id);
    setUpdatingId(order.id);
    try {
      await onUpdateOrderStatus(order.id, 'preparing');
      setLastStartedOrderId(order.id);
    } finally {
      setUpdatingId(null);
    }
  };

  const handleMarkReady = async (order: Order) => {
    setUpdatingId(order.id);
    try {
      const emailResult = await onUpdateOrderStatus(order.id, 'ready');
      setLastReadyOrderId(order.id);
      setLastSmsResult(emailResult ?? null);
    } finally {
      setUpdatingId(null);
    }
  };

  if (!authReady) {
    return (
      <div className="pb-12">
        <div className="max-w-md mx-auto bg-surface-container-lowest border border-outline-variant rounded-2xl p-8 text-center text-sm text-on-surface-variant">
          Connecting to Kitchen Display · Ready Board...
        </div>
      </div>
    );
  }

  if (!currentUser || !isAdminUser) {
    return (
      <div className="pb-12">
        <header className="bg-surface-container-lowest border border-outline-variant rounded-2xl px-4 py-3.5 mb-6 flex items-center gap-3">
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('menu')}
              aria-label="Back to Flourish Kitchen"
              className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-full bg-surface-container-low text-on-surface hover:bg-primary-container transition-colors shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-5 h-5" aria-hidden="true" />
            </button>
          )}
          <img
            src={BRAND_LOGO_URL}
            alt="Flourish Kitchen"
            className="w-11 h-11 rounded-full object-cover border border-outline-variant shrink-0"
          />
          <div className="flex flex-col min-w-0">
            <h1 className="font-display text-xl sm:text-2xl font-bold text-on-surface leading-tight">
              Kitchen Display · Ready Board
            </h1>
            <p className="text-xs sm:text-sm text-on-surface-variant">
              Flourish Kitchen · Staff Sign-In Required
            </p>
          </div>
        </header>

        <section className="max-w-md mx-auto bg-surface-container-lowest border border-outline-variant rounded-2xl p-6 sm:p-8 flex flex-col items-center text-center gap-5">
          <div className="w-14 h-14 rounded-full bg-primary-container text-primary flex items-center justify-center">
            <Lock className="w-6 h-6" aria-hidden="true" />
          </div>

          {!currentUser ? (
            <>
              <div className="flex flex-col gap-1">
                <h2 className="font-headline text-xl font-bold text-on-surface">
                  Kitchen Staff Sign-In
                </h2>
                <p className="text-xs sm:text-sm text-on-surface-variant">
                  Sign in with your authorized kitchen or founder Google account to view paid orders, tap Ready, and send customer email alerts.
                </p>
              </div>

              {authError && (
                <p role="alert" className="text-xs font-medium text-error">
                  {authError}
                </p>
              )}

              <button
                type="button"
                onClick={async () => {
                  setAuthError(null);
                  try {
                    await onSignIn();
                  } catch (err) {
                    setAuthError(err instanceof Error ? err.message : 'Sign-in cancelled.');
                  }
                }}
                className="w-full min-h-[46px] rounded-full bg-primary text-on-primary font-label text-sm font-semibold hover:bg-success transition-colors cursor-pointer"
              >
                Sign in with Google
              </button>
            </>
          ) : (
            <>
              <div className="flex flex-col gap-1.5">
                <h2 className="font-headline text-xl font-bold text-on-surface">
                  Staff Access Pending
                </h2>
                <p className="text-xs sm:text-sm text-on-surface-variant">
                  Signed in as <strong>{currentUser.email}</strong>. Share this Staff ID in the{' '}
                  <strong>Founder Portal → Team Access</strong> section:
                </p>
                <div className="bg-surface-container-low rounded-xl px-3 py-2 font-mono text-xs text-on-surface break-all select-all">
                  {currentUser.uid}
                </div>
              </div>
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-full border border-outline-variant text-xs font-semibold text-on-surface hover:border-primary cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Switch Google Account</span>
              </button>
            </>
          )}
        </section>
      </div>
    );
  }

  const effectiveLastSms = lastReadyOrder?.smsNotification || lastSmsResult;

  return (
    <div className="pb-12">
      {/* Standalone Kitchen Display · Ready Board Header */}
      <header className="bg-surface-container-lowest border border-outline-variant rounded-2xl px-4 py-3.5 mb-5 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3 min-w-0">
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('menu')}
              aria-label="Back to Flourish Kitchen"
              className="inline-flex items-center justify-center min-w-[42px] min-h-[42px] rounded-full bg-surface-container-low text-on-surface hover:bg-primary-container transition-colors shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
          <img
            src={BRAND_LOGO_URL}
            alt="Flourish Kitchen"
            className="w-11 h-11 rounded-full object-cover border border-outline-variant shrink-0"
          />
          <div className="flex flex-col min-w-0">
            <h1 className="font-display text-xl sm:text-2xl font-bold text-on-surface leading-tight">
              Kitchen Display · Ready Board
            </h1>
            <p className="text-xs sm:text-sm text-on-surface-variant">
              Flourish Kitchen · Tap ORDER READY to notify via Email &amp; WhatsApp automatically
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setSoundEnabled((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-full font-label text-xs font-semibold border transition-colors cursor-pointer ${
              soundEnabled
                ? 'bg-primary-container border-primary text-on-primary-container'
                : 'bg-surface-container-low border-outline-variant text-on-surface-variant'
            }`}
          >
            <Volume2 className="w-4 h-4" aria-hidden="true" />
            <span>{soundEnabled ? 'Bell Sound: ON' : 'Bell Sound: OFF'}</span>
          </button>

          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-full bg-surface-container-low text-on-surface-variant hover:text-on-surface font-label text-xs font-semibold transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </div>
      </header>

      {lastReadyOrder && (
        <div className="bg-primary-container text-on-primary-container border border-primary rounded-2xl px-4 py-3 mb-5 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold">
            <Mail className="w-4 h-4 shrink-0" aria-hidden="true" />
            {effectiveLastSms?.status === 'sent' ? (
              <span>
                Order #{lastReadyOrder.id} marked ready —{' '}
                {formatSentEmailText(effectiveLastSms, lastReadyOrder, true)}.
              </span>
            ) : effectiveLastSms?.status === 'failed' ? (
              <span>
                Order #{lastReadyOrder.id} marked ready — email failed:{' '}
                {effectiveLastSms.error || 'Unknown error'}
              </span>
            ) : (
              <span>
                Order #{lastReadyOrder.id} marked ready —{' '}
                {lastReadyOrder.customerEmail
                  ? `ready to email ${lastReadyOrder.customerEmail}.`
                  : 'no email saved on this order.'}
              </span>
            )}
          </div>
          {effectiveLastSms?.status !== 'sent' && (
            <div className="flex items-center gap-2 flex-wrap">
              {effectiveLastSms?.status === 'failed' && lastReadyOrder.customerEmail && (
                <button
                  type="button"
                  disabled={updatingId === lastReadyOrder.id}
                  onClick={() => handleMarkReady(lastReadyOrder)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-primary text-on-primary font-label text-xs font-semibold hover:bg-success transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{updatingId === lastReadyOrder.id ? 'Sending...' : 'Retry Email'}</span>
                </button>
              )}
              {lastReadyOrder.customerEmail && (
                <a
                  href={buildEmailReadyDeepLink(lastReadyOrder)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-surface-container-lowest border border-outline-variant text-on-surface hover:border-primary font-label text-xs font-semibold transition-colors whitespace-nowrap"
                >
                  <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Email</span>
                </a>
              )}
              <a
                href={buildWhatsAppReadyLink(lastReadyOrder)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-primary text-on-primary font-label text-xs font-semibold hover:bg-success transition-colors whitespace-nowrap"
              >
                <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                <span>WhatsApp</span>
              </a>
            </div>
          )}
        </div>
      )}

      {lastStartedOrder && lastStartedOrder.status === 'preparing' && (
        <div className="bg-secondary-container text-on-secondary-container border border-secondary rounded-2xl px-4 py-3 mb-5 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold">
            <Mail className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              Kitchen opened — order #{lastStartedOrder.id} ({lastStartedOrder.customerName}) moved
              to Preparing
              {lastStartedOrder.smsNotification?.status === 'sent'
                ? ` · ${formatSentEmailText(lastStartedOrder.smsNotification, lastStartedOrder, true)}.`
                : lastStartedOrder.smsNotification?.status === 'failed'
                  ? ` · email failed: ${lastStartedOrder.smsNotification.error || 'Unknown error'}`
                  : '.'}
            </span>
          </div>
          {lastStartedOrder.smsNotification?.status !== 'sent' && lastStartedOrder.customerEmail && (
            <a
              href={buildEmailStartedDeepLink(lastStartedOrder)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-primary text-on-primary font-label text-xs font-semibold hover:bg-success transition-colors whitespace-nowrap"
            >
              <Mail className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Send Email</span>
            </a>
          )}
        </div>
      )}

      {/* Big Filter Tabs: Queued / To Prepare / Marked Ready */}
      <div
        role="tablist"
        aria-label="Kitchen order queue filter"
        className="grid grid-cols-3 gap-2 bg-surface-container-low p-1.5 rounded-xl mb-6"
      >
        <button
          type="button"
          role="tab"
          aria-selected={filter === 'queued'}
          onClick={() => setFilter('queued')}
          className={`inline-flex items-center justify-center gap-1.5 py-3 px-3 min-h-[48px] rounded-lg font-label text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
            filter === 'queued'
              ? 'bg-primary text-on-primary shadow-sm'
              : 'text-on-surface-variant hover:bg-surface-container-lowest hover:text-on-surface'
          }`}
        >
          <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Queued ({queuedOrders.length})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={filter === 'preparing'}
          onClick={() => setFilter('preparing')}
          className={`inline-flex items-center justify-center gap-1.5 py-3 px-3 min-h-[48px] rounded-lg font-label text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
            filter === 'preparing'
              ? 'bg-primary text-on-primary shadow-sm'
              : 'text-on-surface-variant hover:bg-surface-container-lowest hover:text-on-surface'
          }`}
        >
          <ChefHat className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>To Prepare ({preparingOrders.length})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={filter === 'ready'}
          onClick={() => setFilter('ready')}
          className={`inline-flex items-center justify-center gap-1.5 py-3 px-3 min-h-[48px] rounded-lg font-label text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
            filter === 'ready'
              ? 'bg-primary text-on-primary shadow-sm'
              : 'text-on-surface-variant hover:bg-surface-container-lowest hover:text-on-surface'
          }`}
        >
          <CheckCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Ready ({readyOrders.length})</span>
        </button>
      </div>

      {/* Large Kitchen Cards */}
      {visibleOrders.length === 0 ? (
        <div className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-10 text-center flex flex-col items-center gap-3">
          <ChefHat className="w-9 h-9 text-primary" aria-hidden="true" />
          <p className="font-headline text-lg font-bold text-on-surface">
            {filter === 'queued'
              ? 'No orders waiting in queue right now'
              : filter === 'preparing'
                ? 'All caught up — no pending orders to cook'
                : 'No orders marked ready yet'}
          </p>
          <p className="text-xs sm:text-sm text-on-surface-variant max-w-md">
            {filter === 'queued'
              ? 'Paid orders placed while the kitchen is closed appear here and automatically move to Preparing when the meal window opens.'
              : 'New customer orders automatically appear here within seconds once payment is completed.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {visibleOrders.map((order) => {
            const isQueued = order.status === 'queued';
            const isReady = order.status === 'ready';
            const isUpdating = updatingId === order.id;
            const orderTypeLabel = ORDER_TYPE_META[order.orderType]?.label || 'Delivery';
            const mealLabel = MEAL_META[order.mealSlot]?.label || 'Menu';
            const mealWindowLabel =
              order.mealSlot === 'breakfast' ||
              order.mealSlot === 'lunch' ||
              order.mealSlot === 'dinner'
                ? MEAL_WINDOWS[order.mealSlot].windowLabel
                : '';

            return (
              <article
                key={order.id}
                className={`bg-surface-container-lowest border-2 rounded-2xl p-5 flex flex-col justify-between gap-4 ${
                  isReady
                    ? 'border-outline-variant opacity-95'
                    : isQueued
                      ? 'border-secondary'
                      : 'border-primary'
                }`}
              >
                <div className="flex flex-col gap-4">
                  {/* Order Top Metadata */}
                  <header className="flex items-start justify-between gap-3 border-b border-surface-container-low pb-3">
                    <div className="flex flex-col gap-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-base font-bold text-primary tabular-nums">
                          #{order.id}
                        </span>
                        <span className="text-xs font-semibold text-on-surface">
                          · {orderTypeLabel}
                        </span>
                        <span className="text-xs text-on-surface-variant">
                          · {mealLabel}
                          {mealWindowLabel && isQueued ? ` (${mealWindowLabel})` : ''} ·{' '}
                          {formatKitchenTime(order.createdAt)}
                        </span>
                      </div>
                      <h2 className="font-headline text-lg font-bold text-on-surface">
                        {order.customerName}
                      </h2>
                      <span className="font-mono text-xs text-on-surface-variant tabular-nums">
                        Phone: {order.phone}
                      </span>
                      {order.customerEmail && (
                        <span className="text-xs text-on-surface-variant break-all">
                          Email: {order.customerEmail}
                        </span>
                      )}
                    </div>

                    <span
                      className={`px-3 py-1 rounded-full font-label text-xs font-semibold whitespace-nowrap shrink-0 ${
                        isReady
                          ? 'bg-primary-container text-on-primary-container'
                          : isQueued
                            ? 'bg-secondary-container text-on-secondary-container'
                            : 'bg-secondary-container text-on-secondary-container'
                      }`}
                    >
                      {isReady ? 'Ready' : isQueued ? 'In Queue' : 'Preparing'}
                    </span>
                  </header>

                  {/* Large Easy-to-Read Kitchen Items */}
                  <div className="flex flex-col gap-2.5">
                    {order.items.map((item, idx) => (
                      <div
                        key={`${item.id}-${idx}`}
                        className="flex items-start justify-between gap-3 bg-surface rounded-xl px-3.5 py-2.5"
                      >
                        <div className="flex flex-col">
                          <span className="font-title text-base sm:text-lg font-bold text-on-surface">
                            {item.qty}× {item.name}
                          </span>
                          {item.customizable && (
                            <span className="font-label text-xs sm:text-sm font-semibold text-primary">
                              Flour:{' '}
                              {item.flourName === 'Standard' ? order.flourName : item.flourName}{' '}
                              Atta
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>

                  {order.notes && (
                    <div className="bg-secondary-container text-on-secondary-container rounded-xl px-3.5 py-2.5 text-xs sm:text-sm font-semibold">
                      Cooking Note: {order.notes}
                    </div>
                  )}
                </div>

                {isReady && (
                  <div className="bg-surface-container-low rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2 flex-wrap text-xs">
                    {order.smsNotification?.status === 'sent' ? (
                      <span className="inline-flex items-center gap-1.5 font-semibold text-success">
                        <Mail className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>{formatSentEmailText(order.smsNotification, order)}</span>
                      </span>
                    ) : (
                      <>
                        <span className="text-on-surface-variant">
                          {order.smsNotification?.status === 'failed'
                            ? `Email failed (${order.smsNotification.error || 'error'})`
                            : order.customerEmail
                              ? `Email: ${order.customerEmail}`
                              : 'No email saved on this order.'}
                        </span>
                        <div className="flex items-center gap-2 flex-wrap">
                          {order.smsNotification?.status === 'failed' && order.customerEmail && (
                            <button
                              type="button"
                              disabled={isUpdating}
                              onClick={() => handleMarkReady(order)}
                              className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-primary text-on-primary font-label text-xs font-semibold hover:bg-success transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
                            >
                              <RefreshCw className="w-3 h-3" aria-hidden="true" />
                              <span>{isUpdating ? 'Sending...' : 'Retry Email'}</span>
                            </button>
                          )}
                          {order.customerEmail && (
                            <a
                              href={buildEmailReadyDeepLink(order)}
                              className="inline-flex items-center gap-1 px-3 py-1 rounded-full border border-outline-variant bg-surface-container-lowest text-on-surface hover:border-primary font-label text-xs font-semibold transition-colors whitespace-nowrap"
                            >
                              <Mail className="w-3 h-3" aria-hidden="true" />
                              <span>Email</span>
                            </a>
                          )}
                          <a
                            href={buildWhatsAppReadyLink(order)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-primary text-on-primary font-label text-xs font-semibold hover:bg-success transition-colors whitespace-nowrap"
                          >
                            <MessageCircle className="w-3 h-3" aria-hidden="true" />
                            <span>WhatsApp</span>
                          </a>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* Primary Action: Start Preparing (if queued) OR Mark Order Ready */}
                {isQueued ? (
                  <button
                    type="button"
                    disabled={isUpdating}
                    onClick={() => handleStartQueuedOrder(order)}
                    className="w-full min-h-[56px] inline-flex items-center justify-center gap-2 px-5 py-3 rounded-full bg-primary text-on-primary hover:bg-success active:scale-[0.99] shadow-sm font-label text-sm sm:text-base font-bold transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <Mail className="w-5 h-5 shrink-0" aria-hidden="true" />
                    <span>
                      {isUpdating ? 'Starting...' : 'Start Preparing & Email / WhatsApp'}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isReady || isUpdating}
                    onClick={() => handleMarkReady(order)}
                    className={`w-full min-h-[56px] inline-flex items-center justify-center gap-2 px-5 py-3 rounded-full font-label text-base font-bold transition-colors cursor-pointer ${
                      isReady
                        ? 'bg-primary-container text-on-primary-container cursor-default'
                        : 'bg-primary text-on-primary hover:bg-success active:scale-[0.99] shadow-sm'
                    }`}
                  >
                    {isReady ? (
                      <>
                        <CheckCheck className="w-5 h-5 shrink-0" aria-hidden="true" />
                        <span>Order Marked Ready</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-5 h-5 shrink-0" aria-hidden="true" />
                        <span>{isUpdating ? 'Sending...' : 'ORDER READY'}</span>
                      </>
                    )}
                  </button>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
