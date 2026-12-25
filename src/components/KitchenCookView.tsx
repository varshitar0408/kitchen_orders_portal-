import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bluetooth,
  CheckCheck,
  CheckCircle2,
  Download,
  Mail,
  MessageCircle,
  Printer,
  RefreshCw,
  Usb,
  X,
} from 'lucide-react';
import {
  buildEmailReadyDeepLink,
  buildWhatsAppReadyLink,
  isMealOrderingOpen,
  isOrderPaid,
  MEAL_META,
  ORDER_TYPE_META,
} from '../data/initialData.ts';
import {
  connectBluetoothPrinter,
  connectThermalPrinter,
  disconnectBluetoothPrinter,
  disconnectThermalPrinter,
  downloadOrderLabelPng,
  getConnectedBluetoothName,
  isBluetoothPrinterConnected,
  isSerialPrinterConnected,
  isWebBluetoothSupported,
  isWebSerialSupported,
  playKitchenBellChime,
  printOrderToBluetoothPrinter,
  printOrderToSerialPrinter,
} from '../services/thermalPrinter.ts';
import type { Order, OrderStatus, ScreenId, SmsNotificationInfo } from '../types.ts';

interface KitchenCookViewProps {
  orders: Order[];
  onUpdateOrderStatus: (
    orderId: string,
    status: OrderStatus
  ) => Promise<SmsNotificationInfo | undefined>;
  onNavigate: (screen: ScreenId, orderId?: string) => void;
}

const AUTO_PRINT_KEY = 'flourish_auto_print_v1';
const PRINTED_IDS_KEY = 'flourish_printed_order_ids_v2';

function loadAutoPrintPref(): boolean {
  try {
    const raw = localStorage.getItem(AUTO_PRINT_KEY);
    return raw === null ? true : raw === 'true';
  } catch {
    return true;
  }
}

function loadPrintedOrderIds(): Set<string> {
  try {
    const raw = localStorage.getItem(PRINTED_IDS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return new Set(parsed.map(String));
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return new Set();
}

function savePrintedOrderIds(ids: Set<string>): void {
  try {
    localStorage.setItem(PRINTED_IDS_KEY, JSON.stringify([...ids]));
  } catch {
    // Ignore storage write errors
  }
}

function formatOrderTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function formatSentEmailText(info: SmsNotificationInfo, order: Order): string {
  const target = info.to || '';
  const note = info.error ? ` (${info.error})` : '';
  if (target === 'Email+WA') {
    const emailPart = order.customerEmail || 'email';
    return `Email & WhatsApp sent to ${emailPart} & ${order.phone}`;
  }
  if (target.startsWith('WhatsApp ')) {
    return `WhatsApp sent to ${target.replace(/^WhatsApp\s+/, '')}${note}`;
  }
  const addr = order.customerEmail || target.replace(/^Email\s+/, '') || 'customer';
  return `Email sent to ${addr}${note}`;
}

export function KitchenCookView({
  orders,
  onUpdateOrderStatus,
  onNavigate,
}: KitchenCookViewProps) {
  const [selectedKotOrderId, setSelectedKotOrderId] = useState<string | null>(
    orders[0]?.id ?? null
  );
  const [mobileKotOpen, setMobileKotOpen] = useState(false);
  const [autoPrintEnabled, setAutoPrintEnabled] = useState<boolean>(() => loadAutoPrintPref());
  const [serialConnected, setSerialConnected] = useState<boolean>(() =>
    isSerialPrinterConnected()
  );
  const [bleConnected, setBleConnected] = useState<boolean>(() =>
    isBluetoothPrinterConnected()
  );
  const [bleDeviceName, setBleDeviceName] = useState<string>(() =>
    getConnectedBluetoothName()
  );
  const [lastPrintedId, setLastPrintedId] = useState<string | null>(null);
  const [printerNotice, setPrinterNotice] = useState<string | null>(null);
  const printedIdsRef = useRef<Set<string>>(loadPrintedOrderIds());
  const autoStartedIdsRef = useRef<Set<string>>(new Set());
  const printingNowRef = useRef<boolean>(false);

  // Automatically transition queued paid orders to preparing when the meal window opens
  useEffect(() => {
    const processQueued = () => {
      for (const order of orders) {
        if (
          order.status === 'queued' &&
          isOrderPaid(order) &&
          isMealOrderingOpen(order.mealSlot) &&
          !autoStartedIdsRef.current.has(order.id)
        ) {
          autoStartedIdsRef.current.add(order.id);
          void onUpdateOrderStatus(order.id, 'preparing');
        }
      }
    };
    processQueued();
    const timer = window.setInterval(processQueued, 15000);
    return () => window.clearInterval(timer);
  }, [orders, onUpdateOrderStatus]);

  const handleStartQueuedOrder = (order: Order) => {
    autoStartedIdsRef.current.add(order.id);
    void onUpdateOrderStatus(order.id, 'preparing');
  };

  const handleMarkOrderReady = (order: Order) => {
    void onUpdateOrderStatus(order.id, 'ready');
  };

  const activeKotOrder =
    orders.find((o) => o.id === selectedKotOrderId) || orders[0] || null;

  const markOrderPrinted = useCallback((orderId: string) => {
    printedIdsRef.current.add(orderId);
    savePrintedOrderIds(printedIdsRef.current);
    setLastPrintedId(orderId);
  }, []);

  const triggerThermalPrint = useCallback(
    async (order: Order) => {
      setSelectedKotOrderId(order.id);
      markOrderPrinted(order.id);

      if (isBluetoothPrinterConnected()) {
        try {
          const sent = await printOrderToBluetoothPrinter(order);
          if (sent) {
            setPrinterNotice(`Printed label #${order.id} directly to ${getConnectedBluetoothName()}.`);
            return;
          }
        } catch (err) {
          setBleConnected(isBluetoothPrinterConnected());
          setPrinterNotice(
            err instanceof Error
              ? err.message
              : 'Bluetooth print failed. Save Label PNG for We Print or retry.'
          );
          return;
        }
      }

      if (isSerialPrinterConnected()) {
        try {
          const sent = await printOrderToSerialPrinter(order);
          if (sent) {
            setPrinterNotice(`Printed #${order.id} directly to connected thermal printer.`);
            return;
          }
        } catch {
          setSerialConnected(false);
        }
      }

      setMobileKotOpen(true);
      window.setTimeout(() => {
        window.print();
      }, 150);
    },
    [markOrderPrinted]
  );

  // Automatically print newly received paid orders as soon as they arrive
  useEffect(() => {
    if (!autoPrintEnabled || printingNowRef.current) return;

    const nextUnprintedPaidOrder = orders.find(
      (order) => isOrderPaid(order) && !printedIdsRef.current.has(order.id)
    );

    if (!nextUnprintedPaidOrder) return;

    printingNowRef.current = true;
    playKitchenBellChime();
    setPrinterNotice(
      `New paid order #${nextUnprintedPaidOrder.id} received — sending bill to printer...`
    );

    triggerThermalPrint(nextUnprintedPaidOrder).finally(() => {
      window.setTimeout(() => {
        printingNowRef.current = false;
      }, 600);
    });
  }, [orders, autoPrintEnabled, triggerThermalPrint]);

  const handleToggleAutoPrint = () => {
    const next = !autoPrintEnabled;
    setAutoPrintEnabled(next);
    try {
      localStorage.setItem(AUTO_PRINT_KEY, String(next));
    } catch {
      // Ignore storage write errors
    }
  };

  const handleToggleBluetoothPrinter = async () => {
    if (bleConnected) {
      disconnectBluetoothPrinter();
      setBleConnected(false);
      setPrinterNotice('Bluetooth label printer disconnected.');
      return;
    }
    try {
      const name = await connectBluetoothPrinter(() => {
        setBleConnected(false);
        setPrinterNotice('Bluetooth label printer disconnected.');
      });
      setBleDeviceName(name);
      setBleConnected(true);
      setPrinterNotice(
        `Connected to ${name} (LD0801 203 DPI label mode) — new paid orders will print automatically.`
      );
    } catch (err) {
      setPrinterNotice(
        err instanceof Error
          ? err.message
          : 'Could not connect Bluetooth printer. You can use Label PNG with the We Print app.'
      );
    }
  };

  const handleToggleSerialPrinter = async () => {
    if (serialConnected) {
      await disconnectThermalPrinter();
      setSerialConnected(false);
      setPrinterNotice('USB thermal printer disconnected. Using browser print.');
      return;
    }
    try {
      const ok = await connectThermalPrinter();
      if (ok) {
        setSerialConnected(true);
        setPrinterNotice(
          'USB thermal printer connected — new paid bills will print silently without dialogs.'
        );
      }
    } catch {
      setPrinterNotice('Could not open printer port. Browser print remains active.');
    }
  };

  const handleOpenAndPrint = (orderId: string) => {
    const target = orders.find((o) => o.id === orderId);
    if (target) {
      triggerThermalPrint(target);
      return;
    }
    setSelectedKotOrderId(orderId);
    setMobileKotOpen(true);
    window.setTimeout(() => {
      window.print();
    }, 120);
  };

  const paidOrders = orders.filter((o) => isOrderPaid(o));
  const totalAmountReceived = paidOrders.reduce((sum, o) => sum + o.total, 0);
  const totalOrdersCount = orders.length;
  const averageOrderValue =
    paidOrders.length > 0 ? Math.round(totalAmountReceived / paidOrders.length) : 0;

  return (
    <div className="flex flex-col gap-5">
      {/* Bill Summary Strip */}
      <section aria-label="Bill summary" className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-4 flex flex-col gap-0.5">
          <span className="text-xs font-semibold text-on-surface-variant">
            Total Amount Received
          </span>
          <span className="font-mono text-2xl font-bold text-primary tabular-nums">
            ₹{totalAmountReceived.toLocaleString('en-IN')}
          </span>
        </div>
        <div className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-4 flex flex-col gap-0.5">
          <span className="text-xs font-semibold text-on-surface-variant">Total Orders</span>
          <span className="font-mono text-2xl font-bold text-on-surface tabular-nums">
            {totalOrdersCount}
          </span>
        </div>
        <div className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-4 flex flex-col gap-0.5">
          <span className="text-xs font-semibold text-on-surface-variant">
            Average Order Value
          </span>
          <span className="font-mono text-2xl font-bold text-on-surface tabular-nums">
            ₹{averageOrderValue.toLocaleString('en-IN')}
          </span>
        </div>
      </section>

      {/* Printer Machine & Auto-Print Status Bar */}
      <section
        aria-label="Automatic thermal printer controls"
        className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-4 flex flex-col gap-3"
      >
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-primary-container text-primary flex items-center justify-center shrink-0">
              <Printer className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="flex flex-col min-w-0">
              <span className="font-title text-sm font-semibold text-on-surface">
                Auto-Print Paid Bills ({autoPrintEnabled ? 'ON' : 'OFF'})
              </span>
              <span className="text-xs text-on-surface-variant">
                {lastPrintedId
                  ? `Last sent to printer: #${lastPrintedId}`
                  : 'Keep this Founder Portal tab open to auto-print every new paid order'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {isWebBluetoothSupported() && (
              <button
                type="button"
                onClick={handleToggleBluetoothPrinter}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-full font-label text-xs font-semibold border transition-colors cursor-pointer ${
                  bleConnected
                    ? 'bg-primary text-on-primary border-primary'
                    : 'bg-surface-container-low text-on-surface border-outline-variant hover:border-primary'
                }`}
              >
                <Bluetooth className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {bleConnected ? `${bleDeviceName} Connected` : 'Bluetooth (LD0801)'}
                </span>
              </button>
            )}

            {isWebSerialSupported() && (
              <button
                type="button"
                onClick={handleToggleSerialPrinter}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-full font-label text-xs font-semibold border transition-colors cursor-pointer ${
                  serialConnected
                    ? 'bg-primary text-on-primary border-primary'
                    : 'bg-surface-container-low text-on-surface border-outline-variant hover:border-primary'
                }`}
              >
                <Usb className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {serialConnected ? 'USB Printer Connected' : 'Connect USB Printer'}
                </span>
              </button>
            )}

            <button
              type="button"
              role="switch"
              aria-checked={autoPrintEnabled}
              onClick={handleToggleAutoPrint}
              className={`px-4 py-2 min-h-[38px] rounded-full font-label text-xs font-semibold transition-colors cursor-pointer ${
                autoPrintEnabled
                  ? 'bg-primary text-on-primary hover:bg-success'
                  : 'bg-surface-container-low text-on-surface-variant hover:text-on-surface'
              }`}
            >
              {autoPrintEnabled ? 'Auto-Print: ON' : 'Auto-Print: OFF'}
            </button>
          </div>
        </div>

        {printerNotice && (
          <div className="rounded-xl bg-primary-container text-on-primary-container px-3.5 py-2 text-xs font-medium">
            {printerNotice}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-[1.15fr_0.85fr] gap-6 items-start">
        {/* Incoming Order Queue */}
        <section aria-label="Incoming orders" className="flex flex-col gap-4">
          {orders.length === 0 ? (
            <div className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-8 text-center">
              <p className="font-title text-base font-semibold text-on-surface">
                No incoming orders in kitchen queue
              </p>
              <p className="text-xs sm:text-sm text-on-surface-variant mt-1">
                New orders placed at Checkout will appear here automatically.
              </p>
            </div>
          ) : (
            orders.map((order) => {
              const isQueued = order.status === 'queued';
              const isReady = order.status === 'ready';
              const isPaid = isOrderPaid(order);
              const orderTypeLabel = ORDER_TYPE_META[order.orderType]?.label || 'Delivery';
              const deliveryFee = order.deliveryFee ?? (order.orderType === 'delivery' ? 49 : 0);

              return (
                <article
                  key={order.id}
                  className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-5 flex flex-col gap-4"
                >
                  <header className="flex items-start justify-between gap-3 border-b border-surface-container-low pb-3">
                    <div className="flex flex-col gap-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-sm font-semibold text-primary tabular-nums">
                          #{order.id}
                        </span>
                        <span className="text-xs font-semibold text-on-surface">
                          · {orderTypeLabel}
                        </span>
                        <span className="text-xs text-on-surface-variant">
                          · {formatOrderTime(order.createdAt)} ·{' '}
                          {MEAL_META[order.mealSlot]?.label || 'Menu'}
                        </span>
                      </div>
                      <h2 className="font-headline text-lg font-bold text-on-surface">
                        {order.customerName}
                      </h2>
                      <span className="font-mono text-xs text-on-surface-variant tabular-nums">
                        {order.phone}
                      </span>
                      {order.customerEmail && (
                        <span className="text-xs text-on-surface-variant break-all">
                          {order.customerEmail}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-col items-end gap-1.5 shrink-0">
                      <span
                        className={`px-3 py-1 rounded-full font-label text-xs font-semibold whitespace-nowrap ${
                          isReady
                            ? 'bg-primary-container text-on-primary-container'
                            : 'bg-secondary-container text-on-secondary-container'
                        }`}
                      >
                        {isReady ? 'Ready to Pickup' : isQueued ? 'In Queue' : 'Preparing'}
                      </span>
                      <span
                        className={`text-xs font-semibold whitespace-nowrap ${
                          isPaid ? 'text-success' : 'text-error'
                        }`}
                      >
                        {isPaid ? 'Payment Received' : 'Payment Pending'}
                      </span>
                    </div>
                  </header>

                  <div className="flex flex-col gap-2.5">
                    {order.items.map((item, idx) => (
                      <div
                        key={`${item.id}-${idx}`}
                        className="flex items-start justify-between gap-3"
                      >
                        <div className="flex flex-col">
                          <span className="font-title text-sm sm:text-base font-semibold text-on-surface">
                            {item.qty}× {item.name}
                          </span>
                          {item.customizable && (
                            <span className="font-label text-xs font-semibold text-primary">
                              Flour: {item.flourName === 'Standard' ? order.flourName : item.flourName} Atta
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-sm font-medium text-on-surface tabular-nums shrink-0">
                          ₹{item.lineTotal}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="bg-surface-container-low rounded-xl px-3.5 py-2.5 text-xs text-on-surface-variant flex flex-col gap-1">
                    <span>
                      {orderTypeLabel}: {order.address}
                    </span>
                    {order.notes && <span>Instructions: {order.notes}</span>}
                    <span>
                      UPI Ref:{' '}
                      <strong className="font-mono text-on-surface">
                        {order.utr || 'Not provided'}
                      </strong>
                    </span>
                  </div>

                  <div className="flex flex-col gap-1 pt-3 border-t border-surface-container-low">
                    {deliveryFee > 0 && (
                      <div className="flex items-center justify-between text-xs text-on-surface-variant">
                        <span>
                          Delivery Charge{order.deliveryTierLabel ? ` (${order.deliveryTierLabel})` : ''}
                        </span>
                        <span className="font-mono tabular-nums text-on-surface">₹{deliveryFee}</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-on-surface-variant">Total Bill</span>
                      <span className="font-mono text-lg font-bold text-on-surface tabular-nums">
                        ₹{order.total}
                      </span>
                    </div>
                  </div>

                  <footer className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => handleOpenAndPrint(order.id)}
                      className="min-h-[46px] inline-flex items-center justify-center gap-1.5 bg-surface-container-lowest text-primary border border-primary px-3 py-2 rounded-xl font-label text-sm font-semibold hover:bg-primary-container transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Printer className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>Print Bill</span>
                    </button>

                    {isQueued ? (
                      <button
                        type="button"
                        onClick={() => handleStartQueuedOrder(order)}
                        className="min-h-[46px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-full bg-primary text-on-primary hover:bg-success font-label text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <Mail className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>Start &amp; Notify</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isReady}
                        onClick={() => handleMarkOrderReady(order)}
                        className={`min-h-[46px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-full font-label text-sm font-semibold transition-colors whitespace-nowrap ${
                          isReady
                            ? 'bg-primary-container text-on-primary-container cursor-default'
                            : 'bg-primary text-on-primary hover:bg-success cursor-pointer'
                        }`}
                      >
                        {isReady ? (
                          <>
                            <CheckCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>Ready to Pickup</span>
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>Mark Ready to Pickup</span>
                          </>
                        )}
                      </button>
                    )}
                  </footer>

                  {isReady && (
                    <div className="bg-surface-container-low rounded-xl px-3.5 py-2 flex items-center justify-between gap-2 flex-wrap text-xs">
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
                                onClick={() => onUpdateOrderStatus(order.id, 'ready')}
                                className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-primary text-on-primary font-label text-xs font-semibold hover:bg-success transition-colors cursor-pointer"
                              >
                                <RefreshCw className="w-3 h-3" aria-hidden="true" />
                                <span>Retry Email</span>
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

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => onNavigate('status', order.id)}
                      className="text-xs font-semibold text-primary hover:underline cursor-pointer"
                    >
                      Preview Customer Status
                    </button>
                  </div>
                </article>
              );
            })
          )}
        </section>

        {/* 58mm / 80mm Thermal KOT Preview */}
        {activeKotOrder && (
          <section
            id="kot-printable-section"
            aria-label="Thermal Printer KOT Preview"
            className={`${
              mobileKotOpen ? 'flex' : 'hidden lg:flex'
            } flex-col gap-4 bg-surface-container-lowest border-2 border-primary rounded-2xl p-5 lg:sticky lg:top-20`}
          >
            <div className="flex items-center justify-between border-b border-outline-variant pb-3">
              <span className="font-label text-sm font-semibold text-primary">
                58mm / 80mm Thermal Receipt
              </span>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    downloadOrderLabelPng(activeKotOrder);
                    setPrinterNotice(
                      `Saved #${activeKotOrder.id} label image (384px / 203 DPI) — open in We Print app to print.`
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg border border-primary bg-surface-container-lowest text-primary font-label text-xs font-semibold hover:bg-primary-container transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Label PNG</span>
                </button>
                <button
                  type="button"
                  onClick={() => triggerThermalPrint(activeKotOrder)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg bg-primary text-on-primary font-label text-xs font-semibold hover:bg-success transition-colors cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Print</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMobileKotOpen(false)}
                  aria-label="Close thermal KOT preview"
                  className="lg:hidden inline-flex items-center justify-center min-w-[36px] min-h-[36px] rounded-lg text-on-surface-variant hover:text-on-surface cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>

          <div
            id="kot-printable-receipt"
            className="bg-surface p-4 rounded-xl font-mono text-xs sm:text-sm text-on-surface flex flex-col gap-1.5 border border-outline-variant"
          >
            <div className="text-center font-bold tracking-wide">
              FLOURISH KITCHEN BY CHEF SONAM
            </div>
            <div className="text-center text-xs text-on-surface-variant">
              100% Pure Veg · Fresh Daily
            </div>
            <div className="border-t border-dashed border-outline-variant my-1.5" />
            <div>Order ID: #{activeKotOrder.id}</div>
            <div>
              Mode: {ORDER_TYPE_META[activeKotOrder.orderType]?.label || 'Delivery'}
            </div>
            <div>Date/Time: {formatOrderTime(activeKotOrder.createdAt)}</div>
            <div>Meal Slot: {MEAL_META[activeKotOrder.mealSlot]?.label || 'Daily Menu'}</div>
            <div>Customer: {activeKotOrder.customerName}</div>
            <div>Phone: {activeKotOrder.phone}</div>
            <div>Details: {activeKotOrder.address}</div>
            <div className="border-t border-dashed border-outline-variant my-1.5" />
            {activeKotOrder.items.map((item, idx) => (
              <div key={`${item.id}-${idx}`} className="flex justify-between gap-2">
                <span>
                  {item.qty}× {item.name}
                  {item.customizable ? ` [${item.flourName} Atta]` : ''}
                </span>
                <span className="tabular-nums shrink-0">₹{item.lineTotal}</span>
              </div>
            ))}
            {activeKotOrder.notes && (
              <>
                <div className="border-t border-dashed border-outline-variant my-1.5" />
                <div className="text-xs">INSTRUCTIONS: {activeKotOrder.notes}</div>
              </>
            )}
            <div className="border-t border-dashed border-outline-variant my-1.5" />
            {(activeKotOrder.deliveryFee ?? (activeKotOrder.orderType === 'delivery' ? 49 : 0)) > 0 && (
              <div className="flex justify-between text-xs">
                <span>
                  Delivery Charge{activeKotOrder.deliveryTierLabel ? ` (${activeKotOrder.deliveryTierLabel})` : ''}
                </span>
                <span className="tabular-nums">
                  ₹{activeKotOrder.deliveryFee ?? 49}
                </span>
              </div>
            )}
            <div className="flex justify-between font-bold">
              <span>TOTAL AMOUNT</span>
              <span className="tabular-nums">₹{activeKotOrder.total}</span>
            </div>
            <div className="text-xs">
              Payment: {isOrderPaid(activeKotOrder) ? 'RECEIVED' : 'PENDING'}{' '}
              {activeKotOrder.utr ? `(UTR: ${activeKotOrder.utr})` : ''}
            </div>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
