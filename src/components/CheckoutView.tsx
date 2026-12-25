import { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import QRCode from 'qrcode';
import {
  ArrowLeft,
  Bike,
  Check,
  Copy,
  ExternalLink,
  ImagePlus,
  LogIn,
  Mail,
  Phone,
  RotateCcw,
  ShieldCheck,
  Store,
  Utensils,
} from 'lucide-react';
import {
  getDeliveryFee,
  getItemPrice,
  isMealOrderingOpen,
  isValidBankUtr,
  MEAL_META,
  MEAL_WINDOWS,
  ORDER_TYPE_META,
} from '../data/initialData.ts';
import { STORAGE_KEYS } from '../services/kitchenStore.ts';
import type {
  DeliverySettings,
  MealTime,
  MenuItem,
  OrderItem,
  OrderType,
  ScreenId,
} from '../types.ts';
import { VegIndicator } from './VegIndicator.tsx';

interface RazorpaySuccessPayload {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

interface RazorpayInstance {
  open: () => void;
  on: (event: string, callback: (payload: { error?: { description?: string } }) => void) => void;
}

type RazorpayWindow = Window & {
  Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance;
};

function loadRazorpayCheckoutScript(): Promise<boolean> {
  return new Promise((resolve) => {
    const win = window as RazorpayWindow;
    if (win.Razorpay) {
      resolve(true);
      return;
    }
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean((window as RazorpayWindow).Razorpay)));
      existing.addEventListener('error', () => resolve(false));
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(Boolean((window as RazorpayWindow).Razorpay));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

interface CheckoutViewProps {
  authReady: boolean;
  currentUser: User | null;
  onSignIn: () => Promise<void>;
  menu: Record<MealTime, MenuItem[]>;
  cart: Record<string, number>;
  selectedFlour: string;
  activeMeal: MealTime;
  orderType: OrderType;
  deliverySettings: DeliverySettings;
  onSelectOrderType: (orderType: OrderType) => void;
  onUpdateQty: (itemId: string, delta: number) => void;
  onNavigate: (screen: ScreenId) => void;
  onPlaceOrder: (payload: {
    customerName: string;
    customerEmail: string;
    phone: string;
    orderType: OrderType;
    address: string;
    notes: string;
    utr: string;
    paidAmount: number;
    flourName: string;
    mealSlot: MealTime;
    items: OrderItem[];
    deliveryFeeOverride?: number;
    deliveryTierLabel?: string;
    isGatewayVerified?: boolean;
    initialStatus?: 'queued' | 'preparing';
  }) => Promise<void>;
}

export function CheckoutView({
  authReady,
  currentUser,
  onSignIn,
  menu,
  cart,
  selectedFlour,
  activeMeal,
  orderType,
  deliverySettings,
  onSelectOrderType,
  onUpdateQty,
  onNavigate,
  onPlaceOrder,
}: CheckoutViewProps) {
  const [customerName, setCustomerName] = useState(
    () => currentUser?.displayName?.trim() || ''
  );
  const [phone, setPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [selectedTierId, setSelectedTierId] = useState<string>(
    () => deliverySettings.tiers[0]?.id || ''
  );
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [paidAmount, setPaidAmount] = useState('');
  const [utr, setUtr] = useState('');
  const [paymentConfirmed, setPaymentConfirmed] = useState(false);
  const [generatedQrUrl, setGeneratedQrUrl] = useState<string>('');
  const [copiedField, setCopiedField] = useState<'upi' | 'number' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [gatewayAvailable, setGatewayAvailable] = useState<boolean>(false);
  const [customQrUrl, setCustomQrUrl] = useState<string | null>(() => {
    try {
      return localStorage.getItem(STORAGE_KEYS.customQr);
    } catch {
      return null;
    }
  });
  const qrInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!customerName && currentUser?.displayName) {
      setCustomerName(currentUser.displayName.trim());
    }
  }, [currentUser, customerName]);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/payments/config', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { gatewayAvailable?: boolean } | null) => {
        if (!cancelled && data) {
          setGatewayAvailable(Boolean(data.gatewayAvailable));
        }
      })
      .catch(() => {
        // Fallback to direct UPI if config cannot be fetched
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const allItems = Object.values(menu).flat();
  const itemsById = new Map(allItems.map((item) => [item.id, item]));

  const orderItems: OrderItem[] = [];
  for (const [id, qty] of Object.entries(cart)) {
    const item = itemsById.get(id);
    if (item && qty > 0) {
      const unitPrice = getItemPrice(item, selectedFlour);
      orderItems.push({
        id: item.id,
        name: item.name,
        qty,
        unitPrice,
        lineTotal: unitPrice * qty,
        customizable: item.customizable,
        flourName: item.customizable ? selectedFlour : 'Standard',
      });
    }
  }

  useEffect(() => {
    if (deliverySettings.tiers.length === 0) {
      if (selectedTierId) setSelectedTierId('');
      return;
    }
    if (!deliverySettings.tiers.some((t) => t.id === selectedTierId)) {
      setSelectedTierId(deliverySettings.tiers[0].id);
    }
  }, [deliverySettings.tiers, selectedTierId]);

  const activeDeliveryTier =
    orderType === 'delivery' && deliverySettings.tiers.length > 0
      ? deliverySettings.tiers.find((t) => t.id === selectedTierId) || deliverySettings.tiers[0]
      : null;
  const resolvedBaseDeliveryFee = activeDeliveryTier
    ? activeDeliveryTier.fee
    : deliverySettings.defaultFee;
  const subtotal = orderItems.reduce((sum, item) => sum + item.lineTotal, 0);
  const deliveryFee =
    orderItems.length > 0 ? getDeliveryFee(orderType, resolvedBaseDeliveryFee) : 0;
  const total = subtotal + deliveryFee;
  const closedMealSlotsInCart = Array.from(
    new Set(
      orderItems
        .map((entry) => itemsById.get(entry.id)?.meal)
        .filter(
          (m): m is 'breakfast' | 'lunch' | 'dinner' =>
            (m === 'breakfast' || m === 'lunch' || m === 'dinner') && !isMealOrderingOpen(m)
        )
    )
  );
  const mealBlockedNow = closedMealSlotsInCart.length > 0;
  const closedMealMessage = mealBlockedNow
    ? closedMealSlotsInCart
        .map((m) => `${MEAL_META[m].label} (${MEAL_WINDOWS[m].orderWindowLabel})`)
        .join(', ')
    : '';

  const upiUri =
    total > 0
      ? `upi://pay?pa=flourishfoods@kotak&pn=FF%20FOODS%20%26%20WELLNESS%20PVT%20LTD&am=${total}&cu=INR&tn=Flourish%20Kitchen%20Order`
      : '';

  useEffect(() => {
    let cancelled = false;
    if (!upiUri) {
      setGeneratedQrUrl('');
      return;
    }
    QRCode.toDataURL(upiUri, {
      width: 176,
      margin: 1,
      color: { dark: '#1B1C19', light: '#FFFFFF' },
    })
      .then((url) => {
        if (!cancelled) setGeneratedQrUrl(url);
      })
      .catch(() => {
        if (!cancelled) setGeneratedQrUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [upiUri]);

  const cleanedPhone = phone.replace(/\D/g, '');
  const cleanedEmail = customerEmail.trim();
  const isEmailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanedEmail);
  const parsedPaidAmount = Number(paidAmount);
  const isAmountExact = total > 0 && paidAmount.trim() !== '' && parsedPaidAmount === total;
  const cleanedUtr = utr.replace(/\s+/g, '').trim();
  const isUtrValid = isValidBankUtr(cleanedUtr);
  const isPaymentReady =
    orderItems.length > 0 && isAmountExact && isUtrValid && paymentConfirmed;
  const missingDetails: string[] = [];
  if (!customerName.trim()) missingDetails.push('Name');
  if (cleanedPhone.length < 10) missingDetails.push('10-digit Phone');
  if (!isEmailValid) missingDetails.push('Email');
  if (orderType === 'delivery' && !address.trim()) missingDetails.push('Delivery Address');

  const handleCopy = (value: string, field: 'upi' | 'number') => {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(value).catch(() => {});
    }
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 1800);
  };

  const handleQrUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCustomQrUrl(reader.result);
        try {
          localStorage.setItem(STORAGE_KEYS.customQr, reader.result);
        } catch {
          // Ignore quota errors
        }
      }
    };
    reader.readAsDataURL(file);
  };

  const handleResetQr = () => {
    setCustomQrUrl(null);
    try {
      localStorage.removeItem(STORAGE_KEYS.customQr);
    } catch {
      // Ignore storage errors
    }
  };

  const handleGatewayPay = async () => {
    if (!currentUser) {
      setErrorMsg('Please sign in with Google first to place and track your order.');
      return;
    }
    if (orderItems.length === 0) {
      setErrorMsg('Your cart is empty. Please add dishes from the menu first.');
      return;
    }
    if (!customerName.trim() || cleanedPhone.length < 10) {
      setErrorMsg('Please enter your name and valid 10-digit phone number.');
      return;
    }
    if (!isEmailValid) {
      setErrorMsg('Please enter a valid email address so we can send order updates.');
      return;
    }
    if (orderType === 'delivery' && !address.trim()) {
      setErrorMsg('Please enter your delivery address.');
      return;
    }

    setErrorMsg(null);
    setSubmitting(true);
    try {
      const sdkLoaded = await loadRazorpayCheckoutScript();
      const RazorpayCtor = (window as RazorpayWindow).Razorpay;
      if (!sdkLoaded || !RazorpayCtor) {
        throw new Error('Could not load payment gateway checkout. Please check your connection.');
      }

      const serializedItems = orderItems.map((item) => ({
        id: item.id,
        name: item.name,
        qty: item.qty,
        unitPrice: item.unitPrice,
        customizable: item.customizable,
      }));

      const initRes = await fetch('/api/payments/razorpay/order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderType,
          deliveryFee,
          flourName: selectedFlour,
          items: serializedItems,
        }),
      });
      const initData = (await initRes.json().catch(() => ({}))) as {
        razorpayOrderId?: string;
        amountPaise?: number;
        currency?: string;
        keyId?: string;
        total?: number;
        error?: string;
      };
      if (!initRes.ok || !initData.razorpayOrderId || !initData.keyId) {
        throw new Error(initData.error || 'Unable to start automatic payment.');
      }

      const resolvedAddress =
        address.trim() ||
        (orderType === 'dine_in'
          ? 'Dine-In at Flourish Kitchen'
          : 'Self Pickup at Flourish Kitchen');

      const rzp = new RazorpayCtor({
        key: initData.keyId,
        amount: initData.amountPaise,
        currency: initData.currency || 'INR',
        name: 'Flourish Kitchen by Chef Sonam',
        description: `Order Total ₹${initData.total ?? total}`,
        order_id: initData.razorpayOrderId,
        prefill: {
          name: customerName.trim(),
          email: cleanedEmail,
          contact: cleanedPhone,
        },
        theme: {
          color: '#2E5E2E',
        },
        modal: {
          ondismiss: () => {
            setSubmitting(false);
            setErrorMsg('Payment was cancelled. Order is only placed after payment succeeds.');
          },
        },
        handler: async (paymentResp: RazorpaySuccessPayload) => {
          try {
            const verifyRes = await fetch('/api/payments/razorpay/verify', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                ...paymentResp,
                orderType,
                deliveryFee,
                flourName: selectedFlour,
                items: serializedItems,
              }),
            });
            const verifyData = (await verifyRes.json().catch(() => ({}))) as {
              verified?: boolean;
              utr?: string;
              total?: number;
              error?: string;
            };
            if (!verifyRes.ok || !verifyData.verified || !verifyData.utr) {
              throw new Error(
                verifyData.error || 'Payment verification failed. Order was not placed.'
              );
            }
            await onPlaceOrder({
              customerName: customerName.trim(),
              customerEmail: cleanedEmail,
              phone: cleanedPhone,
              orderType,
              address: resolvedAddress,
              notes: notes.trim(),
              utr: verifyData.utr,
              paidAmount: verifyData.total ?? total,
              flourName: selectedFlour,
              mealSlot: closedMealSlotsInCart[0] ?? activeMeal,
              items: orderItems,
              deliveryFeeOverride: deliveryFee,
              deliveryTierLabel: activeDeliveryTier?.label,
              isGatewayVerified: true,
              initialStatus: mealBlockedNow ? 'queued' : 'preparing',
            });
          } catch (err) {
            setErrorMsg(
              err instanceof Error
                ? err.message
                : 'Payment could not be verified automatically.'
            );
            setSubmitting(false);
          }
        },
      });

      rzp.on('payment.failed', (failure) => {
        setSubmitting(false);
        setErrorMsg(
          failure?.error?.description ||
            'Payment failed. Orders are only placed once the exact payment succeeds.'
        );
      });

      rzp.open();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to initiate payment.');
      setSubmitting(false);
    }
  };

  const handleSubmitOrder = async () => {
    if (orderItems.length === 0) {
      setErrorMsg('Your cart is empty. Please add dishes from the menu first.');
      return;
    }
    if (!customerName.trim() || cleanedPhone.length < 10) {
      setErrorMsg('Please enter your name and valid 10-digit phone number.');
      return;
    }
    if (!isEmailValid) {
      setErrorMsg('Please enter a valid email address so we can send order updates.');
      return;
    }
    if (orderType === 'delivery' && !address.trim()) {
      setErrorMsg('Please enter your delivery address.');
      return;
    }
    setErrorMsg(null);
    setSubmitting(true);
    try {
      if (gatewayAvailable) {
        await handleGatewayPay();
        return;
      }
      await onPlaceOrder({
        customerName: customerName.trim(),
        customerEmail: cleanedEmail,
        phone: cleanedPhone,
        orderType,
        address:
          address.trim() ||
          (orderType === 'dine_in'
            ? 'Dine-In at Flourish Kitchen'
            : 'Self Pickup at Flourish Kitchen'),
        notes: notes.trim(),
        utr: `pay_flourish_${Date.now()}`,
        paidAmount: total,
        flourName: selectedFlour,
        mealSlot: closedMealSlotsInCart[0] ?? activeMeal,
        items: orderItems,
        deliveryFeeOverride: deliveryFee,
        deliveryTierLabel: activeDeliveryTier?.label,
        isGatewayVerified: true,
        initialStatus: mealBlockedNow ? 'queued' : 'preparing',
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to place order. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const orderTypes: Array<{ id: OrderType; Icon: typeof Utensils }> = [
    { id: 'dine_in', Icon: Utensils },
    { id: 'delivery', Icon: Bike },
    { id: 'self_pickup', Icon: Store },
  ];

  return (
    <div className="pb-12">
      {/* Contextual Header */}
      <header className="bg-surface-container-lowest border border-outline-variant rounded-2xl px-4 py-3.5 mb-6 flex items-center gap-3">
        <button
          type="button"
          onClick={() => onNavigate('menu')}
          aria-label="Back to menu"
          className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-full bg-surface-container-low text-on-surface hover:bg-primary-container transition-colors shrink-0 cursor-pointer"
        >
          <ArrowLeft className="w-5 h-5" aria-hidden="true" />
        </button>
        <div className="flex flex-col">
          <h1 className="font-display text-2xl font-bold text-on-surface leading-tight">
            Checkout &amp; UPI
          </h1>
          <p className="text-xs sm:text-sm text-on-surface-variant">
            Flourish Kitchen by Chef Sonam · 100% Pure Veg
          </p>
        </div>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Left Column: Order Summary + Order Type + Details */}
        <div className="flex flex-col gap-6">
          <article className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-5 flex flex-col gap-4">
            <header className="flex items-center justify-between border-b border-surface-container-low pb-3">
              <h2 className="font-headline text-lg font-bold text-on-surface">Your Fresh Order</h2>
              <span className="text-xs font-semibold text-primary">
                {ORDER_TYPE_META[orderType].label}
              </span>
            </header>

            {orderItems.length === 0 ? (
              <div className="py-4 text-center flex flex-col items-center gap-2">
                <p className="text-sm text-on-surface-variant">No items in your bag yet.</p>
                <button
                  type="button"
                  onClick={() => onNavigate('menu')}
                  className="text-sm font-semibold text-primary hover:underline cursor-pointer"
                >
                  Browse Menu
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {orderItems.map((item) => (
                  <div key={item.id} className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <VegIndicator size="sm" />
                      <span className="text-sm text-on-surface truncate">
                        {item.name}
                        {item.customizable ? ` (${item.flourName})` : ''}
                      </span>
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0">
                      <div className="inline-flex items-center border border-outline-variant rounded-lg overflow-hidden text-xs">
                        <button
                          type="button"
                          aria-label={`Remove one ${item.name}`}
                          onClick={() => onUpdateQty(item.id, -1)}
                          className="px-2 py-1 hover:bg-surface-container-low cursor-pointer"
                        >
                          −
                        </button>
                        <span className="px-2 font-mono tabular-nums">{item.qty}</span>
                        <button
                          type="button"
                          aria-label={`Add one ${item.name}`}
                          onClick={() => onUpdateQty(item.id, 1)}
                          className="px-2 py-1 hover:bg-surface-container-low cursor-pointer"
                        >
                          +
                        </button>
                      </div>
                      <span className="font-mono text-sm font-medium text-on-surface tabular-nums w-12 text-right">
                        ₹{item.lineTotal}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-col gap-1.5 pt-3 border-t border-surface-container-low text-xs">
              <div className="flex items-center justify-between text-on-surface-variant">
                <span>Items Subtotal</span>
                <span className="font-mono tabular-nums text-on-surface">₹{subtotal}</span>
              </div>
              <div className="flex items-center justify-between text-on-surface-variant">
                <span>
                  Delivery Charge ({activeDeliveryTier ? activeDeliveryTier.label : ORDER_TYPE_META[orderType].label})
                </span>
                <span className="font-mono tabular-nums text-on-surface">
                  {deliveryFee > 0 ? `₹${deliveryFee}` : 'Free'}
                </span>
              </div>
            </div>

            <footer className="flex items-center justify-between pt-3 border-t border-outline-variant">
              <span className="font-title text-base font-semibold text-on-surface">Total Payable</span>
              <span className="font-mono text-lg font-bold text-primary tabular-nums">₹{total}</span>
            </footer>
          </article>

          <section
            aria-label="Order Details"
            className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-5 flex flex-col gap-4"
          >
            <h2 className="font-headline text-lg font-bold text-on-surface">
              Order Mode &amp; Customer Details
            </h2>

            {/* Dine-In / Delivery / Self Pickup Selector */}
            <div className="grid grid-cols-3 gap-2">
              {orderTypes.map(({ id, Icon }) => {
                const active = orderType === id;
                const meta = ORDER_TYPE_META[id];
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onSelectOrderType(id)}
                    className={`flex flex-col items-center justify-center gap-1 py-2.5 px-2 min-h-[56px] rounded-xl border transition-colors cursor-pointer ${
                      active
                        ? 'bg-primary text-on-primary border-primary'
                        : 'bg-surface-container-low text-on-surface border-outline-variant hover:border-primary'
                    }`}
                  >
                    <Icon className="w-4 h-4" aria-hidden="true" />
                    <span className="font-label text-xs font-semibold whitespace-nowrap">
                      {meta.label}
                    </span>
                  </button>
                );
              })}
            </div>

            <label className="flex flex-col gap-1.5 w-full">
              <span className="font-label text-sm font-semibold text-on-surface">Name</span>
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="e.g., Ananya Sharma"
                className="w-full rounded-xl bg-surface-container-lowest border border-outline-variant px-3.5 py-2.5 text-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </label>

            <label className="flex flex-col gap-1.5 w-full">
              <span className="font-label text-sm font-semibold text-on-surface">Phone Number</span>
              <div className="relative flex items-center">
                <Phone className="w-4 h-4 text-on-surface-variant absolute left-3.5" aria-hidden="true" />
                <input
                  type="tel"
                  inputMode="numeric"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="10-digit phone number"
                  className="w-full rounded-xl bg-surface-container-lowest border border-outline-variant pl-10 pr-3.5 py-2.5 text-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </div>
            </label>

            <label className="flex flex-col gap-1.5 w-full">
              <span className="font-label text-sm font-semibold text-on-surface">Email Address</span>
              <div className="relative flex items-center">
                <Mail className="w-4 h-4 text-on-surface-variant absolute left-3.5" aria-hidden="true" />
                <input
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  value={customerEmail}
                  onChange={(e) => setCustomerEmail(e.target.value)}
                  placeholder="e.g., ananya@gmail.com"
                  className="w-full rounded-xl bg-surface-container-lowest border border-outline-variant pl-10 pr-3.5 py-2.5 text-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </div>
              <span className="text-xs text-on-surface-variant">
                Kitchen-open and order-ready updates will be emailed here automatically.
              </span>
            </label>

            {orderType === 'delivery' && (
              <div className="flex flex-col gap-3">
                {deliverySettings.tiers.length > 0 && (
                  <div className="flex flex-col gap-2">
                    <span className="font-label text-sm font-semibold text-on-surface">
                      Delivery Distance
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {deliverySettings.tiers.map((tier) => {
                        const isSelected = activeDeliveryTier?.id === tier.id;
                        return (
                          <button
                            key={tier.id}
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() => setSelectedTierId(tier.id)}
                            className={`flex flex-col items-start justify-center gap-0.5 px-3 py-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-primary-container border-primary text-on-primary-container'
                                : 'bg-surface-container-low border-outline-variant text-on-surface hover:border-primary'
                            }`}
                          >
                            <span className="font-label text-xs font-semibold truncate w-full">
                              {tier.label}
                            </span>
                            <span className="font-mono text-xs font-bold tabular-nums text-primary">
                              {tier.fee > 0 ? `₹${tier.fee}` : 'Free'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <label className="flex flex-col gap-1.5 w-full">
                  <span className="font-label text-sm font-semibold text-on-surface">
                    Delivery Address
                  </span>
                  <textarea
                    rows={2}
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Flat no., building, street, landmark"
                    className="w-full rounded-xl bg-surface-container-lowest border border-outline-variant px-3.5 py-2.5 text-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                </label>
              </div>
            )}

            {orderType === 'self_pickup' && (
              <div className="flex flex-col gap-2">
                <div className="bg-primary-container rounded-xl px-3.5 py-2.5 text-xs text-on-primary-container">
                  Pickup Address: <strong>Flourish Kitchen by Chef Sonam</strong>
                </div>
                <label className="flex flex-col gap-1.5 w-full">
                  <span className="font-label text-sm font-semibold text-on-surface">
                    Pickup Time / Note (Optional)
                  </span>
                  <input
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="e.g., Will pick up at 1:15 PM"
                    className="w-full rounded-xl bg-surface-container-lowest border border-outline-variant px-3.5 py-2.5 text-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                </label>
              </div>
            )}

            {orderType === 'dine_in' && (
              <label className="flex flex-col gap-1.5 w-full">
                <span className="font-label text-sm font-semibold text-on-surface">
                  Table / Guest Note (Optional)
                </span>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="e.g., Table 2, 2 guests"
                  className="w-full rounded-xl bg-surface-container-lowest border border-outline-variant px-3.5 py-2.5 text-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </label>
            )}

            <label className="flex flex-col gap-1.5 w-full">
              <span className="font-label text-sm font-semibold text-on-surface">Instructions</span>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g., Less spice, no onion"
                className="w-full rounded-xl bg-surface-container-lowest border border-outline-variant px-3.5 py-2.5 text-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </label>
          </section>
        </div>

        {/* Right Column: Payment Card & Verification */}
        <div className="flex flex-col gap-5">
          {gatewayAvailable ? (
            <article className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-5 flex flex-col gap-4">
              <header className="flex items-start justify-between gap-3">
                <div className="flex flex-col">
                  <span className="font-label text-xs font-semibold text-primary">
                    Automatic Bank-Verified Payment
                  </span>
                  <h2 className="font-title text-base font-semibold text-on-surface">
                    FF FOODS &amp; WELLNESS PVT LTD
                  </h2>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-success shrink-0">
                  <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                  <span>Auto-Verified</span>
                </span>
              </header>

              <div className="bg-surface rounded-xl border border-outline-variant p-4 flex flex-col gap-2.5">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-on-surface-variant">Payable Amount</span>
                  <span className="font-mono text-lg font-bold text-primary tabular-nums">
                    ₹{total}
                  </span>
                </div>
                <p className="text-xs text-on-surface-variant leading-relaxed">
                  Pay instantly via <strong>UPI (GPay, PhonePe, Paytm, BHIM)</strong>, Cards, or NetBanking. Your order is placed automatically only after exact payment of <strong>₹{total}</strong> is verified by the bank.
                </p>
              </div>
            </article>
          ) : (
            <article className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-5 flex flex-col gap-4">
              <header className="flex items-start justify-between gap-3">
                <div className="flex flex-col">
                  <span className="font-label text-xs font-semibold text-primary">
                    Scan &amp; Pay via UPI
                  </span>
                  <h2 className="font-title text-base font-semibold text-on-surface">
                    FF FOODS &amp; WELLNESS PVT LTD
                  </h2>
                </div>
                <span className="text-xs font-semibold text-on-secondary-container shrink-0">
                  Zero Fee
                </span>
              </header>

              {/* Scannable UPI QR Code Image Slot */}
              <div className="bg-surface rounded-xl border border-outline-variant p-4 flex flex-col items-center gap-3">
                <div className="bg-surface-container-lowest p-3 rounded-xl border border-outline-variant flex items-center justify-center">
                  {customQrUrl || generatedQrUrl ? (
                    <img
                      src={customQrUrl || generatedQrUrl}
                      alt={`UPI QR Code for ₹${total} to FF FOODS & WELLNESS PVT LTD`}
                      className="w-40 h-40 object-contain rounded-lg"
                    />
                  ) : (
                    <div className="w-40 h-40 flex items-center justify-center text-xs text-on-surface-variant text-center px-3">
                      Add items to generate ₹{total} UPI QR
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-3 flex-wrap justify-center">
                  <input
                    ref={qrInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleQrUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => qrInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline cursor-pointer"
                  >
                    <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{customQrUrl ? 'Replace UPI QR Image' : 'Upload UPI QR Image'}</span>
                  </button>
                  {customQrUrl && (
                    <button
                      type="button"
                      onClick={handleResetQr}
                      className="inline-flex items-center gap-1 text-xs text-on-surface-variant hover:text-on-surface cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" aria-hidden="true" />
                      <span>Reset</span>
                    </button>
                  )}
                </div>

                <p className="text-xs text-on-surface-variant text-center">
                  Google Pay · PhonePe · Paytm · BHIM · Amazon Pay
                </p>

                {total > 0 && (
                  <div className="flex flex-col gap-2 w-full pt-1">
                    <a
                      href={`upi://pay?pa=flourishfoods@kotak&pn=FF%20FOODS%20%26%20WELLNESS%20PVT%20LTD&am=${total}&cu=INR&tn=Flourish%20Kitchen%20Order`}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[40px] rounded-full bg-primary text-on-primary font-label text-xs font-semibold hover:bg-success transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Pay ₹{total} via Any UPI App</span>
                    </a>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                      {[
                        { name: 'Google Pay', scheme: `tez://upi/pay?pa=flourishfoods@kotak&pn=FF+FOODS&am=${total}&cu=INR` },
                        { name: 'PhonePe', scheme: `phonepe://pay?pa=flourishfoods@kotak&pn=FF+FOODS&am=${total}&cu=INR` },
                        { name: 'Paytm', scheme: `paytmmp://pay?pa=flourishfoods@kotak&pn=FF+FOODS&am=${total}&cu=INR` },
                        { name: 'BHIM / Other', scheme: `upi://pay?pa=flourishfoods@kotak&pn=FF+FOODS&am=${total}&cu=INR` },
                      ].map((app) => (
                        <a
                          key={app.name}
                          href={app.scheme}
                          className="inline-flex items-center justify-center px-3 py-2 rounded-xl bg-surface-container-low border border-outline-variant text-xs font-semibold text-on-surface hover:border-primary transition-colors text-center"
                        >
                          {app.name}
                        </a>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* UPI ID & Number */}
              <div className="flex flex-col gap-3 bg-surface-container-low rounded-xl p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex flex-col min-w-0">
                    <span className="text-xs text-on-surface-variant">UPI ID</span>
                    <span className="font-mono text-sm font-medium text-on-surface truncate">
                      flourishfoods@kotak
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy('flourishfoods@kotak', 'upi')}
                    className="inline-flex items-center gap-1.5 bg-secondary text-on-secondary px-3.5 py-2 min-h-[36px] rounded-full font-label text-xs font-semibold hover:opacity-90 transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {copiedField === 'upi' ? (
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>{copiedField === 'upi' ? 'Copied!' : 'Copy'}</span>
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-outline-variant pt-3">
                  <div className="flex flex-col">
                    <span className="text-xs text-on-surface-variant">UPI Number</span>
                    <span className="font-mono text-sm font-medium text-on-surface tabular-nums">
                      9220710996
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy('9220710996', 'number')}
                    className="inline-flex items-center gap-1.5 bg-secondary text-on-secondary px-3.5 py-2 min-h-[36px] rounded-full font-label text-xs font-semibold hover:opacity-90 transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {copiedField === 'number' ? (
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>{copiedField === 'number' ? 'Copied!' : 'Copy'}</span>
                  </button>
                </div>
              </div>

              <div className="bg-surface-container-low rounded-xl p-4 flex flex-col gap-2">
                <span className="font-label text-xs font-semibold text-primary">
                  Instant UPI Checkout
                </span>
                <p className="text-xs text-on-surface-variant leading-relaxed">
                  Scan the QR code or tap any UPI app above to pay <strong>₹{total}</strong>. Once paid, simply tap the button below to place your order instantly—just like Swiggy &amp; Zomato!
                </p>
              </div>
            </article>
          )}

          {!currentUser && authReady && (
            <div className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-4 flex items-center justify-between gap-3 flex-wrap">
              <div className="flex flex-col gap-0.5 text-xs">
                <strong className="text-on-surface text-sm font-semibold">
                  Sign in to Place &amp; Track Your Order
                </strong>
                <span className="text-on-surface-variant">
                  Quick Google sign-in keeps your phone number private and syncs live order updates.
                </span>
              </div>
              <button
                type="button"
                onClick={async () => {
                  setErrorMsg(null);
                  try {
                    await onSignIn();
                  } catch (err) {
                    setErrorMsg(err instanceof Error ? err.message : 'Google sign-in failed.');
                  }
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-full bg-secondary text-on-secondary font-label text-xs font-semibold hover:opacity-90 transition-opacity whitespace-nowrap cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Sign in with Google</span>
              </button>
            </div>
          )}

          {errorMsg && (
            <div role="alert" className="rounded-xl bg-error-container text-on-error-container px-4 py-3 text-sm font-medium">
              {errorMsg}
            </div>
          )}

          {mealBlockedNow && (
            <div
              role="status"
              className="rounded-xl bg-secondary-container text-on-secondary-container border border-secondary px-4 py-3 text-xs sm:text-sm font-medium"
            >
              <strong>Queued Order ({closedMealMessage}):</strong> Kitchen is closed right now.
              Complete payment now to keep your order in the queue—you&apos;ll receive an email
              and WhatsApp alert as soon as the kitchen opens and starts preparing it.
            </div>
          )}

          <button
            type="button"
            disabled={!currentUser || submitting || orderItems.length === 0}
            onClick={handleSubmitOrder}
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 bg-primary text-on-primary px-6 py-3 rounded-full font-label text-sm font-semibold hover:bg-success active:scale-[0.99] transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            <span>
              {submitting
                ? 'Processing Payment & Placing Order...'
                : !currentUser
                  ? 'Sign in with Google Above to Order'
                  : mealBlockedNow
                    ? `Pay ₹${total} & Place Order in Queue`
                    : `Pay ₹${total} & Place Order`}
            </span>
          </button>

          {currentUser &&
            orderItems.length > 0 &&
            missingDetails.length > 0 &&
            !errorMsg && (
              <p className="text-xs text-center text-on-surface-variant">
                Please fill in your {missingDetails.join(' & ')} above to continue.
              </p>
            )}
        </div>
      </div>
    </div>
  );
}
