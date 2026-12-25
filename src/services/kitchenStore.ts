import { getInitialState } from '../data/initialData.ts';
import type { KitchenState, KitchenStatus, MealTime, MenuItem, Order, PaymentStatus } from '../types.ts';

export const STORAGE_KEYS = {
  state: 'flourish_kitchen_state_v9',
  cart: 'flourish_cart_v3',
  activeOrderId: 'flourish_active_order_id_v4',
  customQr: 'flourish_upi_qr_v3',
  adminUnlocked: 'flourish_admin_unlocked_v3',
  orderType: 'flourish_order_type_v1',
} as const;

const CHANNEL_NAME = 'flourish_kitchen_sync_v9';

export function readLocalKitchenState(): KitchenState {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.state);
    if (raw) {
      const parsed = JSON.parse(raw) as KitchenState;
      if (parsed && parsed.menu && Array.isArray(parsed.orders)) {
        return parsed;
      }
    }
  } catch {
    // Ignore parse errors
  }
  const initial = getInitialState();
  writeLocalKitchenState(initial, false);
  return initial;
}

export function writeLocalKitchenState(state: KitchenState, broadcast = true): void {
  try {
    localStorage.setItem(STORAGE_KEYS.state, JSON.stringify(state));
    if (broadcast && typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel(CHANNEL_NAME);
      channel.postMessage({ type: 'STATE_UPDATED', updatedAt: Date.now() });
      channel.close();
    }
  } catch {
    // Ignore storage write errors
  }
}

export function subscribeToKitchenSync(onUpdate: (state: KitchenState) => void): () => void {
  const handleStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEYS.state) {
      onUpdate(readLocalKitchenState());
    }
  };

  window.addEventListener('storage', handleStorage);

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = () => {
      onUpdate(readLocalKitchenState());
    };
  }

  return () => {
    window.removeEventListener('storage', handleStorage);
    if (channel) {
      channel.close();
    }
  };
}

export function updateMenuDishInState(
  state: KitchenState,
  meal: MealTime,
  id: string,
  patch: Partial<Pick<MenuItem, 'available' | 'price' | 'name'>>
): KitchenState {
  return {
    ...state,
    menu: {
      ...state.menu,
      [meal]: state.menu[meal].map((dish) => {
        if (dish.id !== id) return dish;
        const nextDish = { ...dish, ...patch };
        if (patch.price !== undefined) {
          if (dish.customizable && !dish.isFlourPriced) {
            nextDish.basePrice = Math.max(0, patch.price - 15);
          } else if (!dish.customizable) {
            nextDish.basePrice = patch.price;
          }
        }
        return nextDish;
      }),
    },
  };
}

export function deleteMenuDishInState(
  state: KitchenState,
  meal: MealTime,
  id: string
): KitchenState {
  return {
    ...state,
    menu: {
      ...state.menu,
      [meal]: state.menu[meal].filter((dish) => dish.id !== id),
    },
  };
}

export function updateOrderStatusInState(
  state: KitchenState,
  orderId: string,
  status: Order['status']
): KitchenState {
  return {
    ...state,
    orders: state.orders.map((order) =>
      order.id === orderId
        ? { ...order, status, updatedAt: new Date().toISOString() }
        : order
    ),
  };
}

export function updateOrderPaymentStatusInState(
  state: KitchenState,
  orderId: string,
  paymentStatus: PaymentStatus
): KitchenState {
  return {
    ...state,
    orders: state.orders.map((order) =>
      order.id === orderId
        ? { ...order, paymentStatus, updatedAt: new Date().toISOString() }
        : order
    ),
  };
}

export function updateKitchenStatusInState(
  state: KitchenState,
  kitchenStatus: KitchenStatus
): KitchenState {
  return {
    ...state,
    kitchenStatus,
  };
}
