import { useState } from 'react';
import { ArrowLeft, Bike, CheckCircle2, Clock, CookingPot, MessageCircle, Store, Utensils } from 'lucide-react';
import { MEAL_META, ORDER_TYPE_META, isOrderPaid } from '../data/initialData.ts';
import type { Order, ScreenId } from '../types.ts';

interface OrderStatusViewProps {
  orders: Order[];
  activeOrderId: string | null;
  onClearCompletedOrder?: () => void;
  onNavigate: (screen: ScreenId) => void;
}

export function OrderStatusView({
  orders,
  activeOrderId,
  onClearCompletedOrder,
  onNavigate,
}: OrderStatusViewProps) {
  const [waNotice, setWaNotice] = useState<string | null>(null);
  const order = activeOrderId ? orders.find((o) => o.id === activeOrderId) || null : null;

  if (!order) {
    return (
      <div className="pb-12">
        <div className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-8 text-center flex flex-col items-center gap-3 max-w-lg mx-auto">
          <CookingPot className="w-8 h-8 text-primary" aria-hidden="true" />
          <h1 className="font-display text-2xl font-bold text-on-surface">No Active Order Yet</h1>
          <p className="text-sm text-on-surface-variant">
            Add fresh homemade dishes from our menu and complete UPI payment to track your live order status here.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('menu')}
            className="mt-2 px-6 py-2.5 min-h-[44px] rounded-full bg-primary text-on-primary font-label text-sm font-semibold hover:bg-success transition-colors cursor-pointer"
          >
            Browse Menu
          </button>
        </div>
      </div>
    );
  }

  const isQueued = order.status === 'queued';
  const isReady = order.status === 'ready';
  const isPaymentReceived = isOrderPaid(order);
  const orderTypeLabel = ORDER_TYPE_META[order.orderType]?.label || 'Delivery';
  const deliveryFee = order.deliveryFee ?? (order.orderType === 'delivery' ? 49 : 0);
  const subtotal = order.subtotal ?? Math.max(0, order.total - deliveryFee);

  const readyHeadline =
    order.orderType === 'dine_in'
      ? 'Your order is ready please come'
      : order.orderType === 'self_pickup'
        ? 'Your order is ready please pick up'
        : 'Your order is ready, will be delivered soon. Once the vehicle is booked, you will get the notification from their end for the delivery tracking.';

  const ReadyIcon =
    order.orderType === 'dine_in'
      ? Utensils
      : order.orderType === 'self_pickup'
        ? Store
        : Bike;

  const handleShareWhatsApp = () => {
    const textLines = [
      `*Flourish Kitchen by Chef Sonam — Order #${order.id}*`,
      `Order Type: ${orderTypeLabel}`,
      `Customer: ${order.customerName} (${order.phone})`,
      `Meal Slot: ${MEAL_META[order.mealSlot]?.label || 'Daily Menu'}`,
      `Flour Selected: ${order.flourName} Atta`,
      ...order.items.map(
        (item) =>
          `• ${item.qty}× ${item.name}${item.customizable ? ` (${item.flourName})` : ''} — ₹${item.lineTotal}`
      ),
      deliveryFee > 0 ? `Items Subtotal: ₹${subtotal}` : '',
      deliveryFee > 0 ? `Delivery Charge: ₹${deliveryFee}` : '',
      `Total Amount: ₹${order.total}`,
      `UPI Ref: ${order.utr}`,
      `Payment Status: ${isPaymentReceived ? 'Received' : 'Pending Verification'}`,
      `Details: ${order.address}`,
      order.notes ? `Instructions: ${order.notes}` : '',
    ].filter(Boolean);

    const message = textLines.join('\n');
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(message).catch(() => {});
    }
    const url = `https://wa.me/919220710996?text=${encodeURIComponent(message)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
    setWaNotice('Order summary prepared for WhatsApp (9220710996) and copied to clipboard.');
    setTimeout(() => setWaNotice(null), 3500);
  };

  return (
    <div className="pb-12">
      {/* Header */}
      <header className="bg-surface-container-lowest border border-outline-variant rounded-2xl px-4 py-3.5 mb-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => onNavigate('menu')}
            aria-label="Back to menu"
            className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-full bg-surface-container-low text-on-surface hover:bg-primary-container transition-colors shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" aria-hidden="true" />
          </button>
          <div className="flex flex-col min-w-0">
            <h1 className="font-display text-2xl font-bold text-on-surface leading-tight">
              Order Status
            </h1>
            <p className="font-mono text-xs sm:text-sm text-on-surface-variant tabular-nums">
              Order #{order.id} · {orderTypeLabel} · {order.customerName}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            if (isReady && onClearCompletedOrder) {
              onClearCompletedOrder();
            }
            onNavigate('menu');
          }}
          className="px-4 py-2 min-h-[40px] rounded-full bg-surface-container-low text-on-surface font-label text-xs font-semibold hover:bg-primary-container transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {isReady ? 'Start New Order' : 'Order More'}
        </button>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-[1.1fr_0.9fr] gap-6 items-start">
        {/* Left Column: Live Status Banner + Step Tracker + WhatsApp Share */}
        <div className="flex flex-col gap-5">
          {isQueued ? (
            <section
              aria-label="Order in queue"
              className="bg-secondary-container border border-secondary rounded-2xl p-6 sm:p-8 flex flex-col items-center text-center gap-4"
            >
              <div className="w-14 h-14 rounded-full bg-surface-container-lowest border border-secondary flex items-center justify-center text-on-secondary-container">
                <Clock className="w-7 h-7" aria-hidden="true" />
              </div>
              <div className="flex flex-col gap-2 max-w-md">
                <span className="font-label text-xs font-semibold tracking-wide text-on-secondary-container">
                  Confirmed in Queue · Payment Received
                </span>
                <h2 className="font-headline text-xl font-bold text-on-secondary-container text-balance">
                  Your order is in the queue.
                </h2>
                <p className="text-sm text-on-secondary-container leading-relaxed">
                  Kitchen is closed right now for {MEAL_META[order.mealSlot]?.label || 'this meal'}.
                  Once the kitchen opens, we&apos;ll start preparing your order and send you an
                  email and WhatsApp update.
                </p>
              </div>
            </section>
          ) : !isReady ? (
            <section
              aria-label="Preparing order"
              className="bg-secondary-container border border-secondary rounded-2xl p-6 sm:p-8 flex flex-col items-center text-center gap-4"
            >
              <div className="w-14 h-14 rounded-full bg-surface-container-lowest border border-secondary flex items-center justify-center text-on-secondary-container">
                <CookingPot className="w-7 h-7" aria-hidden="true" />
              </div>
              <div className="flex flex-col gap-2 max-w-md">
                <span className="font-label text-xs font-semibold tracking-wide text-on-secondary-container">
                  Preparing Your Order
                </span>
                <h2 className="font-headline text-xl font-bold text-on-secondary-container text-balance">
                  Thank you for your order.
                </h2>
                <p className="text-sm text-on-secondary-container leading-relaxed">
                  Please allow us 20 to 25 min to prepare your order, will let you once its ready.
                </p>
              </div>
            </section>
          ) : (
            <section
              aria-label="Ready for delivery or pickup"
              className="bg-primary text-on-primary rounded-2xl p-6 sm:p-8 flex flex-col items-center text-center gap-4 animate-pulse ring-4 ring-success/70 shadow-[0_0_35px_rgba(46,94,46,0.6)]"
            >
              <div className="w-14 h-14 rounded-full bg-secondary text-on-secondary flex items-center justify-center">
                <ReadyIcon className="w-7 h-7" aria-hidden="true" />
              </div>
              <div className="flex flex-col gap-2 max-w-md">
                <span className="font-mono text-xs font-medium opacity-90 tabular-nums">
                  ORDER #{order.id} · {orderTypeLabel.toUpperCase()}
                </span>
                <h2 className="font-headline text-xl font-bold text-on-primary text-balance">
                  {readyHeadline}
                </h2>
                <p className="text-xs sm:text-sm opacity-90 leading-relaxed">
                  Flourish Kitchen by Chef Sonam
                </p>
              </div>
            </section>
          )}

          {/* Live 3-Step Tracker */}
          <section
            aria-label="Order progress"
            className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-5"
          >
            <div className="grid grid-cols-3 gap-3 items-center">
              <div className="flex items-center gap-2">
                {isQueued ? (
                  <Clock className="w-5 h-5 text-secondary shrink-0" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="w-5 h-5 text-primary shrink-0" aria-hidden="true" />
                )}
                <div className="flex flex-col min-w-0">
                  <span className="font-label text-xs sm:text-sm font-semibold text-on-surface truncate">
                    1. In Queue
                  </span>
                  <span className="text-[11px] text-on-surface-variant truncate">
                    {isQueued ? 'Waiting to open' : 'Started'}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {isReady ? (
                  <CheckCircle2 className="w-5 h-5 text-primary shrink-0" aria-hidden="true" />
                ) : isQueued ? (
                  <Clock className="w-5 h-5 text-outline-variant shrink-0" aria-hidden="true" />
                ) : (
                  <Clock className="w-5 h-5 text-secondary shrink-0" aria-hidden="true" />
                )}
                <div className="flex flex-col min-w-0">
                  <span
                    className={`font-label text-xs sm:text-sm font-semibold truncate ${
                      isQueued ? 'text-on-surface-variant' : 'text-on-surface'
                    }`}
                  >
                    2. Preparing
                  </span>
                  <span className="text-[11px] text-on-surface-variant truncate">
                    {isReady ? 'Prepared' : isQueued ? 'Up next' : 'Cooking now'}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <CheckCircle2
                  className={`w-5 h-5 shrink-0 ${
                    isReady ? 'text-primary' : 'text-outline-variant'
                  }`}
                  aria-hidden="true"
                />
                <div className="flex flex-col min-w-0">
                  <span
                    className={`font-label text-xs sm:text-sm font-semibold truncate ${
                      isReady ? 'text-on-surface' : 'text-on-surface-variant'
                    }`}
                  >
                    3. Ready
                  </span>
                  <span className="text-[11px] text-on-surface-variant truncate">
                    {isReady ? 'Confirmed' : 'Pending'}
                  </span>
                </div>
              </div>
            </div>
          </section>

          {/* Share on WhatsApp CTA */}
          <button
            type="button"
            onClick={handleShareWhatsApp}
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 bg-primary text-on-primary px-5 py-3 rounded-full font-label text-sm font-semibold hover:bg-success transition-colors cursor-pointer"
          >
            <MessageCircle className="w-4 h-4" aria-hidden="true" />
            <span>Share Order Summary on WhatsApp (9220710996)</span>
          </button>

          {waNotice && (
            <div role="status" className="rounded-xl bg-primary-container text-on-primary-container px-4 py-3 text-xs sm:text-sm font-medium">
              {waNotice}
            </div>
          )}
        </div>

        {/* Right Column: Order Summary & Payment Verification Card */}
        <article className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-5 flex flex-col gap-4">
          <header className="flex items-center justify-between border-b border-surface-container-low pb-3">
            <h3 className="font-title text-base font-semibold text-on-surface">Order Summary</h3>
            <span className="text-xs font-semibold text-primary">
              {orderTypeLabel} · {MEAL_META[order.mealSlot]?.label || 'Menu'}
            </span>
          </header>

          <div className="flex flex-col gap-3">
            {order.items.map((item, index) => (
              <div key={`${item.id}-${index}`} className="flex items-center justify-between gap-3">
                <span className="text-sm text-on-surface">
                  {item.qty}× {item.name}
                  {item.customizable ? ` (${item.flourName})` : ''}
                </span>
                <span className="font-mono text-sm font-medium text-on-surface tabular-nums shrink-0">
                  ₹{item.lineTotal}
                </span>
              </div>
            ))}
          </div>

          <div className="border-t border-surface-container-low pt-3 text-xs text-on-surface-variant flex flex-col gap-1">
            <span>Phone: {order.phone}</span>
            <span>
              {order.orderType === 'dine_in'
                ? `Table / Note: ${order.address}`
                : order.orderType === 'self_pickup'
                  ? `Pickup: ${order.address}`
                  : `Delivery Address: ${order.address}`}
            </span>
            {order.notes && <span>Instructions: {order.notes}</span>}
            {order.utr && <span className="font-mono">UPI Ref: {order.utr}</span>}
          </div>

          <footer className="flex flex-col gap-2 pt-3 border-t border-outline-variant">
            {deliveryFee > 0 && (
              <div className="flex flex-col gap-1 text-xs text-on-surface-variant pb-1 border-b border-surface-container-low">
                <div className="flex items-center justify-between">
                  <span>Items Subtotal</span>
                  <span className="font-mono tabular-nums text-on-surface">₹{subtotal}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>
                    Delivery Charge{order.deliveryTierLabel ? ` (${order.deliveryTierLabel})` : ''}
                  </span>
                  <span className="font-mono tabular-nums text-on-surface">₹{deliveryFee}</span>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between">
              <span className="font-title text-base font-semibold text-on-surface">Total Bill</span>
              <span className="font-mono text-lg font-bold text-primary tabular-nums">
                ₹{order.total}
              </span>
            </div>

            <div
              className={`rounded-xl px-3 py-2 text-xs font-semibold flex items-center justify-between gap-2 ${
                isPaymentReceived
                  ? 'bg-primary-container text-on-primary-container'
                  : 'bg-secondary-container text-on-secondary-container'
              }`}
            >
              <span>Payment Status</span>
              <span className="text-right">
                {isPaymentReceived
                  ? `Payment Received${order.utr ? ` · UTR ${order.utr}` : ''}`
                  : 'Payment Pending'}
              </span>
            </div>
          </footer>
        </article>
      </div>
    </div>
  );
}
