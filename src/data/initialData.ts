import type { FlourOption, KitchenState, MenuItem, MealTime, Order } from '../types.ts';

export const BRAND_LOGO_URL = '/assets/aistudio/logo_7b9b14d9.jpeg';

export const FLOURS: FlourOption[] = [
  { id: 'khapli', name: 'Khapli', price: 15, benefit: 'Low GI, High Fiber' },
  { id: 'sharbati', name: 'Sharbati', price: 20, benefit: 'Soft, Easy to Digest' },
  { id: 'beetroot', name: 'Beetroot', price: 20, benefit: 'Energy & Iron' },
  { id: 'palak', name: 'Palak', price: 20, benefit: 'Iron & Vitamins' },
  { id: 'moringa', name: 'Moringa', price: 20, benefit: 'Rich in Nutrients' },
  { id: 'amaranth', name: 'Amaranth', price: 20, benefit: 'Protein & Calcium' },
  { id: 'khapli-multigrain', name: 'Khapli Multigrain', price: 30, benefit: 'Low GI Classic Mix' },
  { id: 'sharbati-multigrain', name: 'Sharbati Multigrain', price: 25, benefit: 'Soft Classic Mix' },
];

export const MEAL_WINDOWS: Record<
  'breakfast' | 'lunch' | 'dinner',
  {
    startMinutes: number;
    endMinutes: number;
    startLabel: string;
    endLabel: string;
    windowLabel: string;
    orderWindowLabel: string;
  }
> = {
  breakfast: {
    startMinutes: 9 * 60,
    endMinutes: 11 * 60 + 30,
    startLabel: '9:00 AM',
    endLabel: '11:30 AM',
    windowLabel: '9:15 AM – 11:45 AM',
    orderWindowLabel: '9:00 AM – 11:30 AM',
  },
  lunch: {
    startMinutes: 12 * 60 + 45,
    endMinutes: 14 * 60 + 45,
    startLabel: '12:45 PM',
    endLabel: '2:45 PM',
    windowLabel: '1:00 PM – 3:00 PM',
    orderWindowLabel: '12:45 PM – 2:45 PM',
  },
  dinner: {
    startMinutes: 18 * 60 + 45,
    endMinutes: 21 * 60 + 15,
    startLabel: '6:45 PM',
    endLabel: '9:15 PM',
    windowLabel: '7:00 PM – 9:30 PM',
    orderWindowLabel: '6:45 PM – 9:15 PM',
  },
};

export const MEAL_META: Record<MealTime, { label: string; window: string }> = {
  breakfast: { label: 'Breakfast', window: MEAL_WINDOWS.breakfast.windowLabel },
  lunch: { label: 'Lunch', window: MEAL_WINDOWS.lunch.windowLabel },
  dinner: { label: 'Dinner', window: MEAL_WINDOWS.dinner.windowLabel },
  extras: { label: 'Extras', window: 'Add-ons' },
};

export const BREAKFAST_START_MINUTES = MEAL_WINDOWS.breakfast.startMinutes;
export const BREAKFAST_END_MINUTES = MEAL_WINDOWS.breakfast.endMinutes;

export function getIstMinutesOfDay(now: Date = new Date()): number {
  try {
    const parts = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const hourPart = parts.find((p) => p.type === 'hour')?.value ?? '0';
    const minPart = parts.find((p) => p.type === 'minute')?.value ?? '0';
    const hour = Number(hourPart) % 24;
    const minute = Number(minPart);
    if (Number.isFinite(hour) && Number.isFinite(minute)) {
      return hour * 60 + minute;
    }
  } catch {
    // Fallback to browser local time if Intl timezone is unavailable
  }
  return now.getHours() * 60 + now.getMinutes();
}

export function getIstDateKey(isoOrDate: string | Date = new Date()): string {
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(d);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const day = parts.find((p) => p.type === 'day')?.value;
    if (y && m && day) {
      return `${y}-${m}-${day}`;
    }
  } catch {
    // Fallback to local date if Intl timezone is unavailable
  }
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function isMealOrderingOpen(meal: MealTime, now: Date = new Date()): boolean {
  if (meal === 'extras') return true;
  const win = MEAL_WINDOWS[meal];
  const minutes = getIstMinutesOfDay(now);
  return minutes >= win.startMinutes && minutes <= win.endMinutes;
}

export function isBreakfastOrderingOpen(now: Date = new Date()): boolean {
  return isMealOrderingOpen('breakfast', now);
}

export function detectLiveMealSlot(now: Date = new Date()): 'breakfast' | 'lunch' | 'dinner' | null {
  if (isMealOrderingOpen('breakfast', now)) return 'breakfast';
  if (isMealOrderingOpen('lunch', now)) return 'lunch';
  if (isMealOrderingOpen('dinner', now)) return 'dinner';
  return null;
}

export function detectActiveMealSlot(now: Date = new Date()): 'breakfast' | 'lunch' | 'dinner' {
  const minutes = getIstMinutesOfDay(now);
  if (minutes <= MEAL_WINDOWS.breakfast.endMinutes) {
    return 'breakfast';
  }
  if (minutes <= MEAL_WINDOWS.lunch.endMinutes) {
    return 'lunch';
  }
  return 'dinner';
}

export const INITIAL_MENU: Record<MealTime, MenuItem[]> = {
  breakfast: [
    {
      id: 'bf-plain-paratha',
      meal: 'breakfast',
      name: 'Plain Parathas',
      basePrice: 40,
      price: 40,
      desc: 'Fresh hand-rolled whole-wheat paratha cooked warm in pure desi ghee.',
      image: '',
      customizable: false,
      isFlourPriced: false,
      available: true,
    },
    {
      id: 'bf-beetroot-paratha',
      meal: 'breakfast',
      name: 'Beetroot Parathas',
      basePrice: 65,
      price: 65,
      desc: 'Vibrant beetroot-infused whole-wheat parathas packed with natural energy and iron.',
      image: '',
      customizable: false,
      isFlourPriced: false,
      available: true,
    },
    {
      id: 'bf-moringa-paratha',
      meal: 'breakfast',
      name: 'Moringa Parathas',
      basePrice: 65,
      price: 65,
      desc: 'Nutrient-dense moringa leaf flatbreads roasted crisp with homemade white butter.',
      image: '',
      customizable: false,
      isFlourPriced: false,
      available: true,
    },
    {
      id: 'bf-palak-paratha',
      meal: 'breakfast',
      name: 'Palak Parathas',
      basePrice: 65,
      price: 65,
      desc: 'Fresh baby spinach kneaded into stone-ground atta for iron and daily vitamins.',
      image: '',
      customizable: false,
      isFlourPriced: false,
      available: true,
    },
    {
      id: 'bf-amaranth-paratha',
      meal: 'breakfast',
      name: 'Amaranth Parathas',
      basePrice: 65,
      price: 65,
      desc: 'Protein and calcium rich rajgira amaranth parathas served warm and flaky.',
      image: '',
      customizable: false,
      isFlourPriced: false,
      available: true,
    },
    {
      id: 'bf-aloo-paratha',
      meal: 'breakfast',
      name: 'Aloo Parathas',
      basePrice: 70,
      price: 70,
      desc: 'Spiced homestyle mashed potato stuffed paratha cooked fresh with desi ghee.',
      image: '',
      customizable: false,
      isFlourPriced: false,
      available: true,
    },
    {
      id: 'bf-onion-paratha',
      meal: 'breakfast',
      name: 'Onion Parathas',
      basePrice: 70,
      price: 70,
      desc: 'Crisp caramelized onion, ajwain and coriander stuffed homestyle paratha.',
      image: '',
      customizable: false,
      isFlourPriced: false,
      available: true,
    },
  ],
  lunch: [
    {
      id: 'lunch-custom-roti',
      meal: 'lunch',
      name: 'Custom Flour Roti',
      basePrice: 0,
      price: 15,
      desc: 'Stone-ground every morning. Zero maida. Price updates from your chosen flour.',
      image: '',
      customizable: true,
      isFlourPriced: true,
      available: true,
    },
    {
      id: 'lunch-dal',
      meal: 'lunch',
      name: 'Dal',
      basePrice: 50,
      price: 50,
      desc: 'Slow-simmered homestyle yellow toor dal finished with aromatic cumin desi ghee tadka.',
      image: '',
      customizable: false,
      isFlourPriced: false,
      available: true,
    },
    {
      id: 'lunch-matar-sabzi',
      meal: 'lunch',
      name: 'Matar ki Sabzi',
      basePrice: 60,
      price: 60,
      desc: 'Tender green peas simmered in fresh tomato-ginger homestyle gravy with zero artificial colors.',
      image: '',
      customizable: false,
      isFlourPriced: false,
      available: true,
    },
    {
      id: 'lunch-rice',
      meal: 'lunch',
      name: 'Rice',
      basePrice: 50,
      price: 50,
      desc: 'Steamed fluffy aged sona masoori rice cooked fresh for the lunch batch.',
      image: '',
      customizable: false,
      isFlourPriced: false,
      available: true,
    },
    {
      id: 'lunch-salad',
      meal: 'lunch',
      name: 'Salad',
      basePrice: 40,
      price: 40,
      desc: 'Crisp cucumber, tomato, carrot and onion kachumber tossed with lemon and rock salt.',
      image: '',
      customizable: false,
      isFlourPriced: false,
      available: true,
    },
    {
      id: 'lunch-curd',
      meal: 'lunch',
      name: 'Curd',
      basePrice: 30,
      price: 30,
      desc: 'Thick, naturally set homemade fresh dahi.',
      image: '',
      customizable: false,
      isFlourPriced: false,
      available: true,
    },
    {
      id: 'lunch-pickle',
      meal: 'lunch',
      name: 'Pickle',
      basePrice: 15,
      price: 15,
      desc: 'Small-batch homemade tangy mango and spice achar with cold-pressed mustard oil.',
      image: '',
      customizable: false,
      isFlourPriced: false,
      available: true,
    },
  ],
  dinner: [
    {
      id: 'dinner-custom-roti',
      meal: 'dinner',
      name: 'Custom Flour Roti',
      basePrice: 0,
      price: 15,
      desc: 'Stone-ground every morning. Zero maida. Price updates from your chosen flour.',
      image: '',
      customizable: true,
      isFlourPriced: true,
      available: true,
    },
    {
      id: 'dinner-dal',
      meal: 'dinner',
      name: 'Dal',
      basePrice: 50,
      price: 50,
      desc: 'Slow-simmered homestyle yellow toor dal finished with aromatic cumin desi ghee tadka.',
      image: '',
      customizable: false,
      isFlourPriced: false,
      available: true,
    },
    {
      id: 'dinner-matar-sabzi',
      meal: 'dinner',
      name: 'Matar ki Sabzi',
      basePrice: 60,
      price: 60,
      desc: 'Tender green peas simmered in fresh tomato-ginger homestyle gravy with zero artificial colors.',
      image: '',
      customizable: false,
      isFlourPriced: false,
      available: true,
    },
    {
      id: 'dinner-rice',
      meal: 'dinner',
      name: 'Rice',
      basePrice: 50,
      price: 50,
      desc: 'Steamed fluffy aged sona masoori rice cooked fresh for the dinner batch.',
      image: '',
      customizable: false,
      isFlourPriced: false,
      available: true,
    },
    {
      id: 'dinner-salad',
      meal: 'dinner',
      name: 'Salad',
      basePrice: 40,
      price: 40,
      desc: 'Crisp cucumber, tomato, carrot and onion kachumber tossed with lemon and rock salt.',
      image: '',
      customizable: false,
      isFlourPriced: false,
      available: true,
    },
    {
      id: 'dinner-curd',
      meal: 'dinner',
      name: 'Curd',
      basePrice: 30,
      price: 30,
      desc: 'Thick, naturally set homemade fresh dahi.',
      image: '',
      customizable: false,
      isFlourPriced: false,
      available: true,
    },
    {
      id: 'dinner-pickle',
      meal: 'dinner',
      name: 'Pickle',
      basePrice: 15,
      price: 15,
      desc: 'Small-batch homemade tangy mango and spice achar with cold-pressed mustard oil.',
      image: '',
      customizable: false,
      isFlourPriced: false,
      available: true,
    },
  ],
  extras: [
    {
      id: 'extra-mix-veg',
      meal: 'extras',
      name: 'Extra Mix Veg Curry',
      basePrice: 50,
      price: 50,
      desc: 'Additional homestyle seasonal mixed vegetable curry portion cooked fresh daily.',
      image: '',
      customizable: false,
      isFlourPriced: false,
      available: true,
    },
    {
      id: 'extra-curd-pickle',
      meal: 'extras',
      name: 'Extra Curd/Pickle',
      basePrice: 50,
      price: 50,
      desc: 'Generous extra serving of homemade fresh curd paired with small-batch mango pickle.',
      image: '',
      customizable: false,
      isFlourPriced: false,
      available: true,
    },
  ],
};

export const DELIVERY_FEE = 49;

export const DEFAULT_DELIVERY_TIERS: Array<{
  id: string;
  label: string;
  maxKm: number;
  fee: number;
}> = [
  { id: 'tier-3km', label: 'Within 3 km', maxKm: 3, fee: 49 },
  { id: 'tier-6km', label: '3 – 6 km', maxKm: 6, fee: 79 },
  { id: 'tier-10km', label: '6 – 10 km', maxKm: 10, fee: 119 },
];

export const DEFAULT_DELIVERY_SETTINGS = {
  defaultFee: DELIVERY_FEE,
  tiers: [] as Array<{ id: string; label: string; maxKm: number; fee: number }>,
};

export function getDeliveryFee(
  orderType: 'dine_in' | 'delivery' | 'self_pickup',
  customFee?: number
): number {
  if (orderType !== 'delivery') return 0;
  if (typeof customFee === 'number' && Number.isFinite(customFee) && customFee >= 0) {
    return Math.min(500, Math.round(customFee));
  }
  return DELIVERY_FEE;
}

export function getDeliveryShortDesc(
  defaultFee: number,
  tiers: Array<{ fee: number }>
): string {
  if (tiers.length > 0) {
    const minFee = Math.min(...tiers.map((t) => Math.max(0, Math.round(t.fee))));
    const maxFee = Math.max(...tiers.map((t) => Math.max(0, Math.round(t.fee))));
    if (minFee === maxFee) return `Home drop · ₹${minFee}`;
    return `Home drop · From ₹${minFee}`;
  }
  const safeDefault = Math.max(0, Math.round(defaultFee));
  return safeDefault > 0 ? `Home drop · ₹${safeDefault}` : 'Home drop · Free';
}

export const ORDER_TYPE_META: Record<
  'dine_in' | 'delivery' | 'self_pickup',
  { label: string; shortDesc: string }
> = {
  dine_in: { label: 'Dine-In', shortDesc: 'Fresh at our table' },
  delivery: { label: 'Delivery', shortDesc: 'Home drop · ₹49' },
  self_pickup: { label: 'Self Pickup', shortDesc: 'Collect from kitchen' },
};

export const INITIAL_ORDERS: Order[] = [];

const DUMMY_UTR_PATTERNS = new Set([
  '123456789012',
  '012345678901',
  '987654321098',
  '123456123456',
  '112233445566',
  '121212121212',
  '102030405060',
]);

export function isValidBankUtr(rawUtr: string): boolean {
  const cleaned = rawUtr.replace(/\s+/g, '').trim();
  if (!/^[1-9]\d{11}$/.test(cleaned)) return false;
  if (/^(.)\1{11}$/.test(cleaned)) return false;
  if (DUMMY_UTR_PATTERNS.has(cleaned)) return false;
  return true;
}

export function isOrderPaid(order: Order): boolean {
  if (order.paymentStatus !== 'received') return false;
  const ref = (order.utr || '').trim();
  return isValidBankUtr(ref) || /^pay_[A-Za-z0-9]+$/.test(ref);
}

export function normalizePhoneForSms(rawPhone: string): { e164: string; local10: string } {
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.length === 10) {
    return { e164: `+91${digits}`, local10: digits };
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    const local10 = digits.slice(1);
    return { e164: `+91${local10}`, local10 };
  }
  if (digits.length === 12 && digits.startsWith('91')) {
    return { e164: `+${digits}`, local10: digits.slice(2) };
  }
  return {
    e164: digits ? `+${digits}` : '',
    local10: digits.slice(-10),
  };
}

export function getOrderReadyStatusText(orderType: Order['orderType']): string {
  if (orderType === 'dine_in') return 'Your order is ready please come';
  if (orderType === 'self_pickup') return 'Your order is ready please pick up';
  return 'Your order is ready, will be delivered soon. Once the vehicle is booked, you will get the notification from their end for the delivery tracking.';
}

export function buildOrderReadySms(order: Pick<Order, 'id' | 'customerName' | 'orderType'>): string {
  const readyText = getOrderReadyStatusText(order.orderType);
  const suffix = readyText.endsWith('.') ? '' : '.';
  return `🌿 *FLOURISH KITCHEN* by Chef Sonam\n\nDear ${order.customerName},\n\nOrder *#${order.id}* is freshly prepared and ready for you!\n\n✨ ${readyText}${suffix}\n\nThank you for choosing 100% pure-veg homestyle goodness.`;
}

export function buildSmsDeepLink(order: Pick<Order, 'id' | 'customerName' | 'orderType' | 'phone'>): string {
  const { e164 } = normalizePhoneForSms(order.phone || '');
  const body = encodeURIComponent(buildOrderReadySms(order));
  return e164 ? `sms:${e164}?body=${body}` : `sms:?body=${body}`;
}

export function buildOrderStartedMessage(
  order: Pick<Order, 'id' | 'customerName'>
): string {
  return `🌿 *FLOURISH KITCHEN* by Chef Sonam\n\nDear ${order.customerName},\n\nThe kitchen is open and preparations have begun! Your freshly milled order *#${order.id}* is being crafted with care.\n\nWe will notify you the moment it is ready.`;
}

export function buildWhatsAppStartedLink(
  order: Pick<Order, 'id' | 'customerName' | 'phone'>
): string {
  const { e164 } = normalizePhoneForSms(order.phone || '');
  const waDigits = e164.replace(/\D/g, '');
  const text = encodeURIComponent(buildOrderStartedMessage(order));
  return waDigits
    ? `https://api.whatsapp.com/send?phone=${waDigits}&text=${text}`
    : `https://api.whatsapp.com/send?text=${text}`;
}

export function buildEmailReadyDeepLink(
  order: Pick<Order, 'id' | 'customerName' | 'orderType' | 'customerEmail'>
): string {
  const to = encodeURIComponent((order.customerEmail || '').trim());
  const subject = encodeURIComponent(`Flourish Kitchen: Order #${order.id} is Ready`);
  const body = encodeURIComponent(buildOrderReadySms(order));
  return `mailto:${to}?subject=${subject}&body=${body}`;
}

export function buildEmailStartedDeepLink(
  order: Pick<Order, 'id' | 'customerName' | 'customerEmail'>
): string {
  const to = encodeURIComponent((order.customerEmail || '').trim());
  const subject = encodeURIComponent(`Flourish Kitchen: Order #${order.id} Started Preparing`);
  const body = encodeURIComponent(buildOrderStartedMessage(order));
  return `mailto:${to}?subject=${subject}&body=${body}`;
}

export function buildWhatsAppReadyLink(
  order: Pick<Order, 'id' | 'customerName' | 'orderType' | 'phone'>
): string {
  const { e164 } = normalizePhoneForSms(order.phone || '');
  const waDigits = e164.replace(/\D/g, '');
  const text = encodeURIComponent(buildOrderReadySms(order));
  return waDigits
    ? `https://api.whatsapp.com/send?phone=${waDigits}&text=${text}`
    : `https://api.whatsapp.com/send?text=${text}`;
}

export function cloneData<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function getInitialState(): KitchenState {
  return {
    kitchenStatus: 'Open Now',
    menu: cloneData(INITIAL_MENU),
    orders: cloneData(INITIAL_ORDERS),
  };
}

export function getFlourObj(flourName: string): FlourOption {
  return FLOURS.find((f) => f.name === flourName) || FLOURS[0];
}

export function getItemPrice(item: MenuItem, flourName: string): number {
  if (!item.customizable) return item.price;
  const flour = getFlourObj(flourName);
  return item.isFlourPriced ? flour.price : item.basePrice + flour.price;
}
