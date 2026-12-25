import { type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  cloneData,
  DELIVERY_FEE,
  getDeliveryFee,
  INITIAL_MENU,
  isValidBankUtr,
} from '../data/initialData.ts';
import { db, handleFirestoreError, OperationType } from '../firebase.ts';
import type {
  AdminStaffRecord,
  DeliverySettings,
  DeliveryTier,
  KitchenStatus,
  MealTime,
  MenuItem,
  Order,
  OrderItem,
  OrderType,
  SmsNotificationInfo,
} from '../types.ts';

function toIsoString(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string' && val) {
    return val;
  }
  return new Date().toISOString();
}

function sanitizePhoneForSchema(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.length >= 10 && digits.length <= 20) return digits;
  return rawPhone.replace(/[^0-9+\-\s]/g, '').trim().slice(0, 20);
}

function sanitizeOrderItem(item: OrderItem): OrderItem {
  return {
    id: item.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128) || 'dish',
    name: item.name.trim().slice(0, 120),
    qty: Math.max(1, Math.min(100, Math.round(item.qty))),
    unitPrice: Math.max(0, Math.round(item.unitPrice)),
    lineTotal: Math.max(0, Math.round(item.lineTotal)),
    customizable: Boolean(item.customizable),
    flourName: (item.flourName || 'Standard').trim().slice(0, 50),
  };
}

function buildSanitizedDishFields(dish: MenuItem) {
  const roundedPrice = Math.max(1, Math.min(100000, Math.round(dish.price)));
  const roundedBase = Math.max(0, Math.min(100000, Math.round(dish.basePrice)));
  return {
    id: dish.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128),
    meal: dish.meal,
    name: dish.name.trim().slice(0, 120),
    basePrice: roundedBase,
    price: roundedPrice,
    desc: (dish.desc || '').trim().slice(0, 400),
    image: (dish.image || '').trim().slice(0, 300),
    customizable: Boolean(dish.customizable),
    isFlourPriced: Boolean(dish.isFlourPriced),
    available: Boolean(dish.available),
  };
}

function sanitizeDeliveryTier(raw: unknown, idx: number): DeliveryTier | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Record<string, unknown>;
  const id = String(t.id || `tier-${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  const label = String(t.label || '').trim().slice(0, 60);
  const maxKm = Number(t.maxKm);
  const fee = Number(t.fee);
  if (!id || !label || !Number.isFinite(maxKm) || maxKm <= 0 || maxKm > 100) return null;
  if (!Number.isFinite(fee) || fee < 0 || fee > 500) return null;
  return {
    id,
    label,
    maxKm: Math.round(maxKm * 10) / 10,
    fee: Math.round(fee),
  };
}

export function subscribeToKitchenConfig(
  onUpdate: (status: KitchenStatus, deliverySettings: DeliverySettings) => void
): Unsubscribe {
  const path = 'kitchen/config';
  return onSnapshot(
    doc(db, 'kitchen', 'config'),
    (snap) => {
      if (!snap.exists()) {
        onUpdate('Open Now', { defaultFee: DELIVERY_FEE, tiers: [] });
        return;
      }
      const data = snap.data() as {
        kitchenStatus?: string;
        deliveryFee?: unknown;
        deliveryTiers?: unknown;
      };
      const status: KitchenStatus =
        data.kitchenStatus === 'Taking Pre-orders' ? 'Taking Pre-orders' : 'Open Now';
      const defaultFee =
        typeof data.deliveryFee === 'number' &&
        Number.isFinite(data.deliveryFee) &&
        data.deliveryFee >= 0 &&
        data.deliveryFee <= 500
          ? Math.round(data.deliveryFee)
          : DELIVERY_FEE;
      const tiers = Array.isArray(data.deliveryTiers)
        ? data.deliveryTiers
            .slice(0, 10)
            .map((entry, idx) => sanitizeDeliveryTier(entry, idx))
            .filter((entry): entry is DeliveryTier => entry !== null)
            .sort((a, b) => a.maxKm - b.maxKm || a.fee - b.fee)
        : [];
      onUpdate(status, { defaultFee, tiers });
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, path);
    }
  );
}

export function subscribeToDishes(
  onUpdate: (menu: Record<MealTime, MenuItem[]>, hasCloudDishes: boolean) => void
): Unsubscribe {
  const path = 'dishes';
  const q = query(collection(db, path), limit(100));
  return onSnapshot(
    q,
    (snapshot) => {
      if (snapshot.empty) {
        onUpdate(cloneData(INITIAL_MENU), false);
        return;
      }
      const grouped: Record<MealTime, MenuItem[]> = {
        breakfast: [],
        lunch: [],
        dinner: [],
        extras: [],
      };
      for (const docSnap of snapshot.docs) {
        const d = docSnap.data() as Partial<MenuItem>;
        if (!d.name || !d.meal) continue;
        const meal: MealTime =
          d.meal === 'breakfast' ||
          d.meal === 'lunch' ||
          d.meal === 'dinner' ||
          d.meal === 'extras'
            ? d.meal
            : 'lunch';
        grouped[meal].push({
          id: String(d.id || docSnap.id),
          meal,
          name: String(d.name),
          basePrice: Number(d.basePrice ?? 0),
          price: Number(d.price ?? 0),
          desc: String(d.desc ?? ''),
          image: String(d.image ?? ''),
          customizable: Boolean(d.customizable),
          isFlourPriced: Boolean(d.isFlourPriced),
          available: d.available !== false,
        });
      }
      let missingMealInCloud = false;
      for (const meal of ['breakfast', 'lunch', 'dinner'] as const) {
        if (grouped[meal].length === 0) {
          grouped[meal] = cloneData(INITIAL_MENU[meal]);
          missingMealInCloud = true;
        }
      }
      if (grouped.extras.length === 0) {
        missingMealInCloud = true;
      }
      onUpdate(grouped, !missingMealInCloud);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

function parseOrderDoc(docId: string, raw: Record<string, unknown>): Order {
  return {
    id: String(raw.id || docId),
    customerUid: raw.customerUid ? String(raw.customerUid) : undefined,
    customerName: String(raw.customerName || ''),
    customerEmail: raw.customerEmail ? String(raw.customerEmail) : undefined,
    phone: String(raw.phone || ''),
    orderType:
      raw.orderType === 'dine_in' ||
      raw.orderType === 'delivery' ||
      raw.orderType === 'self_pickup'
        ? raw.orderType
        : 'delivery',
    address: String(raw.address || ''),
    notes: String(raw.notes || ''),
    utr: String(raw.utr || ''),
    paymentStatus: raw.paymentStatus === 'received' ? 'received' : 'pending',
    flourName: String(raw.flourName || 'Khapli'),
    mealSlot:
      raw.mealSlot === 'breakfast' ||
      raw.mealSlot === 'lunch' ||
      raw.mealSlot === 'dinner' ||
      raw.mealSlot === 'extras'
        ? raw.mealSlot
        : 'lunch',
    items: Array.isArray(raw.items) ? (raw.items as OrderItem[]) : [],
    subtotal: typeof raw.subtotal === 'number' ? raw.subtotal : undefined,
    deliveryFee: typeof raw.deliveryFee === 'number' ? raw.deliveryFee : undefined,
    deliveryTierLabel: raw.deliveryTierLabel ? String(raw.deliveryTierLabel) : undefined,
    total: Number(raw.total || 0),
    status:
      raw.status === 'ready'
        ? 'ready'
        : raw.status === 'queued'
          ? 'queued'
          : 'preparing',
    smsNotification: raw.smsNotification as SmsNotificationInfo | undefined,
    createdAt: toIsoString(raw.createdAt),
    updatedAt: toIsoString(raw.updatedAt),
  };
}

export async function fetchAdminOrdersInRange(start: Date, end: Date): Promise<Order[]> {
  const path = 'orders';
  try {
    const q = query(
      collection(db, path),
      where('createdAt', '>=', Timestamp.fromDate(start)),
      where('createdAt', '<=', Timestamp.fromDate(end)),
      orderBy('createdAt', 'desc'),
      limit(500)
    );
    const snapshot = await getDocs(q);
    return snapshot.docs.map((docSnap) =>
      parseOrderDoc(docSnap.id, docSnap.data() as Record<string, unknown>)
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeToOrders(
  uid: string,
  isAdmin: boolean,
  onUpdate: (orders: Order[]) => void
): Unsubscribe {
  const path = 'orders';
  const q = isAdmin
    ? query(collection(db, path), orderBy('createdAt', 'desc'), limit(50))
    : query(collection(db, path), where('customerUid', '==', uid), limit(25));

  return onSnapshot(
    q,
    (snapshot) => {
      const parsed: Order[] = snapshot.docs.map((docSnap) =>
        parseOrderDoc(docSnap.id, docSnap.data() as Record<string, unknown>)
      );

      parsed.sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      onUpdate(parsed);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function checkAdminMembership(uid: string): Promise<boolean> {
  const path = `admins/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    return snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export function subscribeToAdmins(
  onUpdate: (admins: AdminStaffRecord[]) => void
): Unsubscribe {
  const path = 'admins';
  const q = query(collection(db, path), limit(50));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: AdminStaffRecord[] = snapshot.docs.map((docSnap) => {
        const d = docSnap.data() as Record<string, unknown>;
        return {
          uid: String(d.uid || docSnap.id),
          role:
            d.role === 'owner' || d.role === 'manager' || d.role === 'kitchen'
              ? d.role
              : 'kitchen',
          createdAt: toIsoString(d.createdAt),
        };
      });
      onUpdate(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function grantStaffAdmin(
  uid: string,
  role: 'owner' | 'manager' | 'kitchen'
): Promise<void> {
  const cleanUid = uid.trim();
  const path = `admins/${cleanUid}`;
  try {
    await setDoc(doc(db, 'admins', cleanUid), {
      uid: cleanUid,
      role,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function revokeStaffAdmin(uid: string): Promise<void> {
  const cleanUid = uid.trim();
  const path = `admins/${cleanUid}`;
  try {
    await deleteDoc(doc(db, 'admins', cleanUid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveKitchenStatusToFirestore(
  kitchenStatus: KitchenStatus
): Promise<void> {
  const path = 'kitchen/config';
  try {
    await setDoc(
      doc(db, 'kitchen', 'config'),
      {
        kitchenStatus,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveDeliverySettingsToFirestore(
  kitchenStatus: KitchenStatus,
  settings: DeliverySettings
): Promise<void> {
  const path = 'kitchen/config';
  const safeDefaultFee = Math.max(0, Math.min(500, Math.round(settings.defaultFee)));
  const safeTiers = settings.tiers
    .slice(0, 10)
    .map((tier, idx) => sanitizeDeliveryTier(tier, idx))
    .filter((entry): entry is DeliveryTier => entry !== null)
    .sort((a, b) => a.maxKm - b.maxKm || a.fee - b.fee);
  try {
    await setDoc(
      doc(db, 'kitchen', 'config'),
      {
        kitchenStatus,
        deliveryFee: safeDefaultFee,
        deliveryTiers: safeTiers,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function seedMealToFirestore(
  meal: MealTime,
  dishes: MenuItem[]
): Promise<void> {
  const path = 'dishes';
  try {
    const batch = writeBatch(db);
    for (const dish of dishes.slice(0, 10)) {
      const sanitized = buildSanitizedDishFields({ ...dish, meal });
      batch.set(doc(db, 'dishes', sanitized.id), {
        ...sanitized,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function seedFullDefaultMenuToFirestore(): Promise<void> {
  const meals: MealTime[] = ['breakfast', 'lunch', 'dinner', 'extras'];
  for (const meal of meals) {
    await seedMealToFirestore(meal, INITIAL_MENU[meal]);
  }
}

export async function addDishToFirestore(
  meal: MealTime,
  payload: { name: string; price: number; desc: string; customizable: boolean }
): Promise<void> {
  const roundedPrice = Math.max(1, Math.round(payload.price));
  const basePrice = payload.customizable ? Math.max(0, roundedPrice - 15) : roundedPrice;
  const id = `custom-${Date.now()}`;
  const path = `dishes/${id}`;
  try {
    const sanitized = buildSanitizedDishFields({
      id,
      meal,
      name: payload.name,
      basePrice,
      price: roundedPrice,
      desc:
        payload.desc.trim() ||
        'Freshly prepared homestyle dish made to order in Chef Sonam’s kitchen.',
      image: '',
      customizable: payload.customizable,
      isFlourPriced: false,
      available: true,
    });
    await setDoc(doc(db, 'dishes', id), {
      ...sanitized,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateDishInFirestore(
  dish: MenuItem,
  patch: Partial<Pick<MenuItem, 'available' | 'price' | 'name'>>
): Promise<void> {
  const path = `dishes/${dish.id}`;
  const nextDish: MenuItem = { ...dish, ...patch };
  if (patch.price !== undefined) {
    const rounded = Math.max(1, Math.round(patch.price));
    nextDish.price = rounded;
    if (dish.customizable && !dish.isFlourPriced) {
      nextDish.basePrice = Math.max(0, rounded - 15);
    } else if (!dish.customizable) {
      nextDish.basePrice = rounded;
    }
  }
  const sanitized = buildSanitizedDishFields(nextDish);
  try {
    await setDoc(
      doc(db, 'dishes', sanitized.id),
      {
        ...sanitized,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteDishFromFirestore(id: string): Promise<void> {
  const path = `dishes/${id}`;
  try {
    await deleteDoc(doc(db, 'dishes', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function clearMealInFirestore(dishesInMeal: MenuItem[]): Promise<void> {
  const path = 'dishes';
  try {
    const batch = writeBatch(db);
    for (const dish of dishesInMeal) {
      batch.delete(doc(db, 'dishes', dish.id));
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createVerifiedOrderInFirestore(
  user: User,
  payload: {
    customerName: string;
    customerEmail?: string;
    phone: string;
    orderType: OrderType;
    address: string;
    notes: string;
    utr: string;
    paidAmount?: number;
    flourName: string;
    mealSlot: MealTime;
    items: OrderItem[];
    deliveryFeeOverride?: number;
    deliveryTierLabel?: string;
    isGatewayVerified?: boolean;
    initialStatus?: 'queued' | 'preparing';
  }
): Promise<Order> {
  if (!user.emailVerified) {
    throw new Error('Please sign in with a verified Google account to place your order.');
  }

  const sanitizedItems = payload.items.slice(0, 25).map(sanitizeOrderItem);
  if (sanitizedItems.length === 0) {
    throw new Error('Your cart is empty. Please add dishes before placing the order.');
  }

  const subtotal = sanitizedItems.reduce((sum, item) => sum + item.lineTotal, 0);
  const deliveryFee = getDeliveryFee(payload.orderType, payload.deliveryFeeOverride);
  const deliveryTierLabel =
    payload.orderType === 'delivery' && payload.deliveryTierLabel
      ? payload.deliveryTierLabel.trim().slice(0, 60)
      : '';
  const total = subtotal + deliveryFee;
  const utr = payload.utr.replace(/\s+/g, '').trim();

  if (!payload.isGatewayVerified) {
    if (total <= 0 || payload.paidAmount !== total) {
      throw new Error(`Payment of exact ₹${total} is required before placing the order.`);
    }
    if (!isValidBankUtr(utr)) {
      throw new Error('Please enter a valid 12-digit UTR number from your UPI payment receipt.');
    }
  } else if (!/^([1-9][0-9]{11}|pay_[A-Za-z0-9]+)$/.test(utr)) {
    throw new Error('Verified payment reference missing.');
  }

  const utrRef = doc(db, 'usedUtrs', utr);
  let utrExists = false;
  try {
    const utrSnap = await getDoc(utrRef);
    utrExists = utrSnap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `usedUtrs/${utr}`);
  }
  if (utrExists) {
    throw new Error(
      'This UTR / payment reference has already been used. Please complete a new payment.'
    );
  }

  const orderId = `FK-${Date.now().toString().slice(-6)}${Math.floor(Math.random() * 90 + 10)}`;
  const resolvedPhone = sanitizePhoneForSchema(payload.phone);
  const resolvedAddress = (
    payload.address.trim() ||
    (payload.orderType === 'dine_in'
      ? 'Dine-In at Flourish Kitchen'
      : 'Self Pickup at Flourish Kitchen')
  ).slice(0, 300);

  const nowIso = new Date().toISOString();
  const resolvedInitialStatus = payload.initialStatus === 'queued' ? 'queued' : 'preparing';
  const rawEmail = (payload.customerEmail || user.email || '').trim().slice(0, 160);
  const verifiedEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) ? rawEmail : '';
  const orderWriteData = {
    id: orderId,
    customerUid: user.uid,
    customerName: payload.customerName.trim().slice(0, 100),
    ...(verifiedEmail ? { customerEmail: verifiedEmail } : {}),
    phone: resolvedPhone,
    orderType: payload.orderType,
    address: resolvedAddress,
    notes: payload.notes.trim().slice(0, 300),
    utr,
    paymentStatus: 'received' as const,
    flourName: (payload.flourName || 'Khapli').trim().slice(0, 50),
    mealSlot: payload.mealSlot,
    items: sanitizedItems,
    subtotal,
    deliveryFee,
    ...(deliveryTierLabel ? { deliveryTierLabel } : {}),
    total,
    status: resolvedInitialStatus,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'orders', orderId), orderWriteData);
    batch.set(utrRef, {
      utr,
      orderId,
      claimedBy: user.uid,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `orders/${orderId}`);
  }

  if (resolvedInitialStatus === 'queued') {
    try {
      await fetch('/api/orders/queue-schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: orderId,
          customerName: orderWriteData.customerName,
          customerEmail: verifiedEmail || undefined,
          phone: orderWriteData.phone,
          orderType: orderWriteData.orderType,
          mealSlot: orderWriteData.mealSlot,
        }),
      });
    } catch {
      // Non-fatal; Firestore still persists the queued order and kitchen portal reconciles it
    }
  }

  return {
    id: orderId,
    customerUid: user.uid,
    customerName: orderWriteData.customerName,
    customerEmail: verifiedEmail || undefined,
    phone: orderWriteData.phone,
    orderType: orderWriteData.orderType,
    address: orderWriteData.address,
    notes: orderWriteData.notes,
    utr,
    paymentStatus: 'received',
    flourName: orderWriteData.flourName,
    mealSlot: orderWriteData.mealSlot,
    items: sanitizedItems,
    subtotal,
    deliveryFee,
    ...(deliveryTierLabel ? { deliveryTierLabel } : {}),
    total,
    status: resolvedInitialStatus,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

function sanitizeSmsNotification(sms?: SmsNotificationInfo): SmsNotificationInfo | undefined {
  if (!sms) return undefined;
  const cleaned: SmsNotificationInfo = {
    status: sms.status,
  };
  if (sms.provider === 'twilio' || sms.provider === 'fast2sms') {
    cleaned.provider = sms.provider;
  }
  if (sms.to) cleaned.to = sms.to.slice(0, 32);
  if (sms.message) cleaned.message = sms.message.slice(0, 400);
  if (sms.sentAt) cleaned.sentAt = sms.sentAt.slice(0, 64);
  if (sms.error) cleaned.error = sms.error.slice(0, 200);
  return cleaned;
}

export async function startQueuedOrderWithWhatsApp(
  order: Order
): Promise<SmsNotificationInfo | undefined> {
  const path = `orders/${order.id}`;
  if (order.status === 'queued') {
    try {
      await updateDoc(doc(db, 'orders', order.id), {
        status: 'preparing',
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  try {
    const res = await fetch(`/api/orders/${encodeURIComponent(order.id)}/notify-started`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: order.id,
        customerName: order.customerName,
        customerEmail: order.customerEmail,
        phone: order.phone,
        orderType: order.orderType,
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { smsNotification?: SmsNotificationInfo };
      const cleanedSms = sanitizeSmsNotification(data.smsNotification);
      if (cleanedSms) {
        try {
          await updateDoc(doc(db, 'orders', order.id), {
            smsNotification: cleanedSms,
            updatedAt: serverTimestamp(),
          });
        } catch (updateErr) {
          handleFirestoreError(updateErr, OperationType.UPDATE, path);
        }
        return cleanedSms;
      }
    }
  } catch {
    // Non-fatal; order is already transitioned to preparing in Firestore
  }
  return undefined;
}

export async function markOrderReadyWithSms(
  order: Order
): Promise<SmsNotificationInfo | undefined> {
  const path = `orders/${order.id}`;
  if (order.status !== 'ready') {
    try {
      await updateDoc(doc(db, 'orders', order.id), {
        status: 'ready',
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  // Trigger server-side SMS notification via Express API (keeps SMS keys strictly on server)
  try {
    const res = await fetch(`/api/orders/${encodeURIComponent(order.id)}/notify-ready`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: order.id,
        customerName: order.customerName,
        customerEmail: order.customerEmail,
        phone: order.phone,
        orderType: order.orderType,
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { smsNotification?: SmsNotificationInfo };
      const cleanedSms = sanitizeSmsNotification(data.smsNotification);
      if (cleanedSms) {
        try {
          await updateDoc(doc(db, 'orders', order.id), {
            smsNotification: cleanedSms,
            updatedAt: serverTimestamp(),
          });
        } catch (updateErr) {
          handleFirestoreError(updateErr, OperationType.UPDATE, path);
        }
        return cleanedSms;
      }
    }
  } catch {
    // Non-fatal if SMS gateway HTTP request fails; order is already marked ready in Firestore
  }
  return undefined;
}
