import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, X } from 'lucide-react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { AdminShell } from './components/AdminShell.tsx';
import { CheckoutView } from './components/CheckoutView.tsx';
import { KitchenStaffView } from './components/KitchenStaffView.tsx';
import { MenuView } from './components/MenuView.tsx';
import { OrderStatusView } from './components/OrderStatusView.tsx';
import { TopNav } from './components/TopNav.tsx';
import {
  buildOrderReadySms,
  buildOrderStartedMessage,
  cloneData,
  DEFAULT_DELIVERY_SETTINGS,
  detectActiveMealSlot,
  detectLiveMealSlot,
  getDeliveryFee,
  getItemPrice,
  INITIAL_MENU,
} from './data/initialData.ts';
import {
  auth,
  isBootstrappedAdminUser,
  signInWithGoogle,
  signOutUser,
} from './firebase.ts';
import {
  addDishToFirestore,
  checkAdminMembership,
  clearMealInFirestore,
  createVerifiedOrderInFirestore,
  deleteDishFromFirestore,
  grantStaffAdmin,
  markOrderReadyWithSms,
  revokeStaffAdmin,
  saveDeliverySettingsToFirestore,
  saveKitchenStatusToFirestore,
  seedFullDefaultMenuToFirestore,
  seedMealToFirestore,
  startQueuedOrderWithWhatsApp,
  subscribeToAdmins,
  subscribeToDishes,
  subscribeToKitchenConfig,
  subscribeToOrders,
  updateDishInFirestore,
} from './services/firestoreKitchen.ts';
import { STORAGE_KEYS } from './services/kitchenStore.ts';
import { playKitchenBellChime } from './services/thermalPrinter.ts';
import type {
  AdminStaffRecord,
  DeliverySettings,
  KitchenStatus,
  MealTime,
  MenuItem,
  Order,
  OrderItem,
  OrderStatus,
  OrderType,
  ScreenId,
  SmsNotificationInfo,
} from './types.ts';

function resolveInitialScreen(): ScreenId {
  if (typeof window === 'undefined') return 'menu';
  const rawPath = window.location.pathname.toLowerCase();
  const path = rawPath.replace(/\/+$/, '') || '/';
  const hash = window.location.hash.toLowerCase().replace(/^#\/+/, '#');
  if (path === '/manager' || hash === '#manager') return 'manager';
  if (path === '/kitchen' || hash === '#kitchen') return 'staff_kitchen';
  if (path === '/admin' || hash === '#admin') return 'admin';
  if (path === '/owner' || path === '/founder' || hash === '#owner' || hash === '#founder') {
    return 'cook';
  }
  if (path === '/status' || hash === '#status') return 'status';
  return 'menu';
}

function loadSavedCart(): { cart: Record<string, number>; selectedFlour: string } {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.cart);
    if (raw) {
      const parsed = JSON.parse(raw) as {
        cart?: Record<string, number>;
        selectedFlour?: string;
      };
      return {
        cart: parsed.cart && typeof parsed.cart === 'object' ? parsed.cart : {},
        selectedFlour: parsed.selectedFlour || 'Khapli',
      };
    }
  } catch {
    // Ignore storage read errors
  }
  return {
    cart: {},
    selectedFlour: 'Khapli',
  };
}

function loadSavedOrderType(): OrderType {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.orderType);
    if (raw === 'dine_in' || raw === 'delivery' || raw === 'self_pickup') {
      return raw;
    }
  } catch {
    // Ignore storage read errors
  }
  return 'delivery';
}

export default function App() {
  const initialSaved = loadSavedCart();
  const [authReady, setAuthReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isAdminMembership, setIsAdminMembership] = useState(false);
  const [staffRecords, setStaffRecords] = useState<AdminStaffRecord[]>([]);
  const [portalTokens, setPortalTokens] = useState<{
    manager: string | null;
    founder: string | null;
  }>({ manager: null, founder: null });

  const [kitchenStatus, setKitchenStatus] = useState<KitchenStatus>('Open Now');
  const [deliverySettings, setDeliverySettings] = useState<DeliverySettings>(() => ({
    defaultFee: DEFAULT_DELIVERY_SETTINGS.defaultFee,
    tiers: [...DEFAULT_DELIVERY_SETTINGS.tiers],
  }));
  const [menu, setMenu] = useState<Record<MealTime, MenuItem[]>>(() =>
    cloneData(INITIAL_MENU)
  );
  const [hasCloudMenu, setHasCloudMenu] = useState(false);
  const [orders, setOrders] = useState<Order[]>([]);

  const [liveMealSlot, setLiveMealSlot] = useState<'breakfast' | 'lunch' | 'dinner' | null>(() =>
    detectLiveMealSlot()
  );
  const [activeScreen, setActiveScreen] = useState<ScreenId>(() => resolveInitialScreen());
  const [activeMeal, setActiveMeal] = useState<'breakfast' | 'lunch' | 'dinner'>(() =>
    detectActiveMealSlot()
  );
  const [orderType, setOrderType] = useState<OrderType>(() => loadSavedOrderType());
  const [selectedFlour, setSelectedFlour] = useState<string>(initialSaved.selectedFlour);
  const [cart, setCart] = useState<Record<string, number>>(initialSaved.cart);
  const [activeOrderId, setActiveOrderId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(STORAGE_KEYS.activeOrderId) || null;
    } catch {
      return null;
    }
  });

  const [liveAlert, setLiveAlert] = useState<{
    orderId: string;
    message: string;
  } | null>(null);
  const prevActiveOrderRef = useRef<{ id: string; status: OrderStatus } | null>(null);

  const isBootstrappedOwner = isBootstrappedAdminUser(currentUser);
  const isAdminUser = isBootstrappedOwner || isAdminMembership;

  // Firebase Auth readiness & admin role verification
  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!active) return;
      setCurrentUser(user);
      if (!user) {
        setIsAdminMembership(false);
        setStaffRecords([]);
        setOrders([]);
        setPortalTokens({ manager: null, founder: null });
        setAuthReady(true);
        return;
      }
      if (isBootstrappedAdminUser(user)) {
        setIsAdminMembership(true);
        setAuthReady(true);
        return;
      }
      try {
        const isMember = await checkAdminMembership(user.uid);
        if (active) {
          setIsAdminMembership(isMember);
        }
      } catch {
        if (active) {
          setIsAdminMembership(false);
        }
      } finally {
        if (active) {
          setAuthReady(true);
        }
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  // Public live kitchen config & daily menu sync (no PII)
  useEffect(() => {
    const unsubConfig = subscribeToKitchenConfig((nextStatus, nextDelivery) => {
      setKitchenStatus(nextStatus);
      setDeliverySettings(nextDelivery);
    });
    const unsubDishes = subscribeToDishes((nextMenu, cloudPresent) => {
      setMenu(nextMenu);
      setHasCloudMenu(cloudPresent);
    });
    return () => {
      unsubConfig();
      unsubDishes();
    };
  }, []);

  // Authenticated live order sync (isolated by customerUid or admin/staff access)
  useEffect(() => {
    if (!authReady || !currentUser) {
      setOrders([]);
      return;
    }
    const unsubOrders = subscribeToOrders(currentUser.uid, isAdminUser, (nextOrders) => {
      setOrders(nextOrders);
    });
    return () => {
      unsubOrders();
    };
  }, [authReady, currentUser, isAdminUser]);

  // Team access directory sync (Owner only)
  useEffect(() => {
    if (!authReady || !isBootstrappedOwner) {
      setStaffRecords([]);
      return;
    }
    const unsubAdmins = subscribeToAdmins((nextAdmins) => {
      setStaffRecords(nextAdmins);
    });
    return () => {
      unsubAdmins();
    };
  }, [authReady, isBootstrappedOwner]);

  // Live meal slot clock & browser route listeners
  useEffect(() => {
    const clockTimer = window.setInterval(() => {
      setLiveMealSlot(detectLiveMealSlot());
    }, 30000);
    const handleRouteChange = () => {
      setActiveScreen(resolveInitialScreen());
    };
    window.addEventListener('popstate', handleRouteChange);
    window.addEventListener('hashchange', handleRouteChange);
    return () => {
      window.clearInterval(clockTimer);
      window.removeEventListener('popstate', handleRouteChange);
      window.removeEventListener('hashchange', handleRouteChange);
    };
  }, []);

  // Keep browser document title aligned with portal name
  useEffect(() => {
    if (activeScreen === 'manager') {
      document.title = 'Manager Portal — Flourish Kitchen';
    } else if (activeScreen === 'staff_kitchen') {
      document.title = 'Kitchen Display · Ready Board — Flourish Kitchen';
    } else if (activeScreen === 'cook' || activeScreen === 'admin') {
      document.title = 'Founder Portal — Flourish Kitchen';
    } else {
      document.title = 'Flourish Kitchen — Fresh Daily Homemade Menu';
    }
  }, [activeScreen]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.cart, JSON.stringify({ cart, selectedFlour }));
    } catch {
      // Ignore storage write errors
    }
  }, [cart, selectedFlour]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.orderType, orderType);
    } catch {
      // Ignore storage write errors
    }
  }, [orderType]);

  const handleNavigate = (screen: ScreenId, orderId?: string) => {
    if (orderId) {
      setActiveOrderId(orderId);
      try {
        localStorage.setItem(STORAGE_KEYS.activeOrderId, orderId);
      } catch {
        // Ignore storage write errors
      }
    }
    if (typeof window !== 'undefined') {
      const nextPath =
        screen === 'manager'
          ? '/manager'
          : screen === 'staff_kitchen'
            ? '/kitchen'
            : screen === 'cook' || screen === 'admin'
              ? '/owner'
              : screen === 'status'
                ? '/status'
                : '/';
      try {
        if (window.location.pathname !== nextPath) {
          window.history.pushState({}, '', nextPath);
        }
      } catch {
        // Ignore History API restrictions in iOS in-app browsers
      }
    }
    setActiveScreen(screen);
    try {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {
      window.scrollTo(0, 0);
    }
  };

  const clearActiveOrder = useCallback(() => {
    setActiveOrderId(null);
    try {
      localStorage.removeItem(STORAGE_KEYS.activeOrderId);
    } catch {
      // Ignore storage write errors
    }
  }, []);

  const handleSignIn = async () => {
    await signInWithGoogle();
  };

  const handleSignOut = async () => {
    setPortalTokens({ manager: null, founder: null });
    await signOutUser();
  };

  const handleUpdateQty = (itemId: string, delta: number) => {
    if (delta > 0 && activeOrderId) {
      const currentActive = orders.find((o) => o.id === activeOrderId);
      if (currentActive?.status === 'ready') {
        clearActiveOrder();
      }
    }
    setCart((prev) => {
      const nextQty = Math.max(0, (prev[itemId] || 0) + delta);
      const next = { ...prev };
      if (nextQty === 0) {
        delete next[itemId];
      } else {
        next[itemId] = nextQty;
      }
      return next;
    });
  };

  const handleToggleKitchenStatus = async () => {
    const nextStatus: KitchenStatus =
      kitchenStatus === 'Open Now' ? 'Taking Pre-orders' : 'Open Now';
    await saveKitchenStatusToFirestore(nextStatus);
  };

  const handleSaveDeliverySettings = async (nextSettings: DeliverySettings) => {
    await saveDeliverySettingsToFirestore(kitchenStatus, nextSettings);
  };

  const handleQueueItemsAndCheckout = (
    meal: 'breakfast' | 'lunch' | 'dinner',
    dishIds: string[]
  ) => {
    if (dishIds.length === 0) return;
    if (activeOrderId) {
      const currentActive = orders.find((o) => o.id === activeOrderId);
      if (currentActive?.status === 'ready') {
        clearActiveOrder();
      }
    }
    setActiveMeal(meal);
    setCart((prev) => {
      const next = { ...prev };
      for (const id of dishIds) {
        next[id] = Math.max(1, next[id] || 0);
      }
      return next;
    });
    handleNavigate('checkout');
  };

  const handlePlaceOrder = async (payload: {
    customerName: string;
    customerEmail?: string;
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
  }) => {
    if (!currentUser) {
      throw new Error('Please sign in with Google before placing your order.');
    }
    const createdOrder = await createVerifiedOrderInFirestore(currentUser, payload);
    setCart({});
    handleNavigate('status', createdOrder.id);
  };

  const handleUpdateOrderStatus = async (
    orderId: string,
    status: OrderStatus
  ): Promise<SmsNotificationInfo | undefined> => {
    const order = orders.find((o) => o.id === orderId);
    if (!order) return undefined;
    if (status === 'preparing') {
      return startQueuedOrderWithWhatsApp(order);
    }
    if (status === 'ready') {
      return markOrderReadyWithSms(order);
    }
    return undefined;
  };

  const handleSeedCloudMenu = async () => {
    await seedFullDefaultMenuToFirestore();
  };

  const handleAddDish = async (
    meal: MealTime,
    payload: { name: string; price: number; desc: string; customizable: boolean }
  ) => {
    if (!hasCloudMenu) {
      await seedMealToFirestore(meal, menu[meal]);
    }
    await addDishToFirestore(meal, payload);
  };

  const handleUpdateDish = async (
    meal: MealTime,
    id: string,
    patch: Partial<Pick<MenuItem, 'available' | 'price' | 'name'>>
  ) => {
    if (!hasCloudMenu) {
      await seedMealToFirestore(meal, menu[meal]);
    }
    const target = menu[meal].find((d) => d.id === id);
    if (!target) return;
    await updateDishInFirestore(target, patch);
  };

  const handleDeleteDish = async (meal: MealTime, id: string) => {
    if (!hasCloudMenu) {
      await seedMealToFirestore(
        meal,
        menu[meal].filter((d) => d.id !== id)
      );
      return;
    }
    await deleteDishFromFirestore(id);
  };

  const handleClearMealMenu = async (meal: MealTime) => {
    if (!hasCloudMenu) {
      const otherMeals: MealTime[] = (['breakfast', 'lunch', 'dinner', 'extras'] as MealTime[]).filter(
        (m) => m !== meal
      );
      for (const m of otherMeals) {
        await seedMealToFirestore(m, menu[m]);
      }
      return;
    }
    await clearMealInFirestore(menu[meal]);
  };

  const handleRestoreMealMenu = async (meal: MealTime) => {
    await seedMealToFirestore(meal, INITIAL_MENU[meal]);
  };

  const handleGrantStaff = async (
    uid: string,
    role: 'owner' | 'manager' | 'kitchen'
  ) => {
    await grantStaffAdmin(uid, role);
  };

  const handleRevokeStaff = async (uid: string) => {
    await revokeStaffAdmin(uid);
  };

  const handleSetPortalToken = (portal: 'manager' | 'founder', token: string | null) => {
    setPortalTokens((prev) => ({ ...prev, [portal]: token }));
  };

  const allItems = Object.values(menu).flat();
  const itemsById = new Map(allItems.map((item) => [item.id, item]));
  let cartCount = 0;
  let cartSubtotal = 0;
  for (const [id, qty] of Object.entries(cart)) {
    const item = itemsById.get(id);
    if (item && qty > 0) {
      cartCount += qty;
      cartSubtotal += getItemPrice(item, selectedFlour) * qty;
    }
  }
  const activeDeliveryBaseFee =
    deliverySettings.tiers.length > 0
      ? deliverySettings.tiers[0].fee
      : deliverySettings.defaultFee;
  const cartTotal =
    cartCount > 0 ? cartSubtotal + getDeliveryFee(orderType, activeDeliveryBaseFee) : 0;

  const isFounderPortal = activeScreen === 'cook' || activeScreen === 'admin';
  const isManagerPortal = activeScreen === 'manager';
  const isStaffPortal = activeScreen === 'staff_kitchen';
  const hideCustomerChrome = isFounderPortal || isManagerPortal || isStaffPortal;
  const activeOrder = activeOrderId
    ? orders.find((o) => o.id === activeOrderId) || null
    : null;
  const activeReadyText =
    activeOrder?.status === 'ready'
      ? activeOrder.orderType === 'dine_in'
        ? 'Your order is ready please come'
        : activeOrder.orderType === 'self_pickup'
          ? 'Your order is ready please pick up'
          : 'Your order is ready, will be delivered soon. Once the vehicle is booked, you will get the notification from their end for the delivery tracking.'
      : null;

  // Fire zero-key live in-app alert + chime + browser notification on order status changes
  useEffect(() => {
    if (!activeOrder) {
      prevActiveOrderRef.current = null;
      return;
    }
    const prev = prevActiveOrderRef.current;
    prevActiveOrderRef.current = { id: activeOrder.id, status: activeOrder.status };
    if (!prev || prev.id !== activeOrder.id || prev.status === activeOrder.status) {
      return;
    }
    let message: string | null = null;
    if (prev.status === 'queued' && activeOrder.status === 'preparing') {
      message = buildOrderStartedMessage(activeOrder);
    } else if (activeOrder.status === 'ready') {
      message = buildOrderReadySms(activeOrder);
    }
    if (!message) return;

    playKitchenBellChime();
    setLiveAlert({ orderId: activeOrder.id, message });
    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification(`Flourish Kitchen · Order #${activeOrder.id}`, { body: message });
      } catch {
        // Ignore browser notification errors in restricted iframes
      }
    }
  }, [activeOrder]);

  return (
    <div className="min-h-screen bg-surface text-on-surface flex flex-col">
      {!hideCustomerChrome && (
        <TopNav
          activeScreen={activeScreen}
          hasActiveOrder={Boolean(activeOrder)}
          cartCount={cartCount}
          cartTotal={cartTotal}
          onNavigate={(screen) => handleNavigate(screen)}
        />
      )}

      {!hideCustomerChrome && liveAlert && (
        <div
          role="status"
          aria-live="polite"
          className="bg-primary text-on-primary border-b border-success"
        >
          <div className="max-w-5xl mx-auto px-4 sm:px-6 py-2.5 flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold">
              <Bell className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{liveAlert.message}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setLiveAlert(null);
                  handleNavigate('status', liveAlert.orderId);
                }}
                className="px-3.5 py-1.5 rounded-full bg-secondary text-on-secondary font-label text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer"
              >
                View Order
              </button>
              <button
                type="button"
                aria-label="Dismiss order alert"
                onClick={() => setLiveAlert(null)}
                className="p-1.5 rounded-full hover:bg-success transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      )}

      {!hideCustomerChrome && !liveAlert && activeOrder && activeReadyText && activeScreen !== 'status' && (
        <div className="bg-primary text-on-primary animate-pulse ring-2 ring-success shadow-[0_0_20px_rgba(46,94,46,0.5)]">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 py-2.5 flex items-center justify-between gap-3 flex-wrap">
            <span className="text-xs sm:text-sm font-semibold">
              Order #{activeOrder.id}: {activeReadyText}
            </span>
            <button
              type="button"
              onClick={() => handleNavigate('status')}
              className="px-3.5 py-1.5 rounded-full bg-secondary text-on-secondary font-label text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer"
            >
              View Order Status
            </button>
          </div>
        </div>
      )}

      <main className="w-full max-w-5xl mx-auto px-4 sm:px-6 pt-5 sm:pt-7 flex-1">
        {activeScreen === 'menu' && (
          <MenuView
            kitchenStatus={kitchenStatus}
            deliverySettings={deliverySettings}
            activeMeal={activeMeal}
            liveMealSlot={liveMealSlot}
            onSelectMeal={setActiveMeal}
            orderType={orderType}
            onSelectOrderType={setOrderType}
            selectedFlour={selectedFlour}
            onSelectFlour={setSelectedFlour}
            menu={menu}
            cart={cart}
            onUpdateQty={handleUpdateQty}
            onQueueItemsAndCheckout={handleQueueItemsAndCheckout}
            onNavigate={(screen) => handleNavigate(screen)}
          />
        )}

        {activeScreen === 'checkout' && (
          <CheckoutView
            authReady={authReady}
            currentUser={currentUser}
            onSignIn={handleSignIn}
            menu={menu}
            cart={cart}
            selectedFlour={selectedFlour}
            activeMeal={activeMeal}
            orderType={orderType}
            deliverySettings={deliverySettings}
            onSelectOrderType={setOrderType}
            onUpdateQty={handleUpdateQty}
            onNavigate={(screen) => handleNavigate(screen)}
            onPlaceOrder={handlePlaceOrder}
          />
        )}

        {activeScreen === 'status' && (
          <OrderStatusView
            orders={orders}
            activeOrderId={activeOrderId}
            onClearCompletedOrder={clearActiveOrder}
            onNavigate={(screen) => handleNavigate(screen)}
          />
        )}

        {isStaffPortal && (
          <KitchenStaffView
            authReady={authReady}
            currentUser={currentUser}
            isAdminUser={isAdminUser}
            onSignIn={handleSignIn}
            onSignOut={handleSignOut}
            orders={orders}
            onUpdateOrderStatus={handleUpdateOrderStatus}
            onNavigate={handleNavigate}
          />
        )}

        {(isFounderPortal || isManagerPortal) && (
          <AdminShell
            key={activeScreen}
            initialTab={isManagerPortal || activeScreen === 'admin' ? 'admin' : 'sales'}
            portalRole={isManagerPortal ? 'manager' : 'founder'}
            authReady={authReady}
            currentUser={currentUser}
            isAdminUser={isAdminUser}
            isBootstrappedOwner={isBootstrappedOwner}
            staffRecords={staffRecords}
            portalToken={isManagerPortal ? portalTokens.manager : portalTokens.founder}
            onSetPortalToken={(token) =>
              handleSetPortalToken(isManagerPortal ? 'manager' : 'founder', token)
            }
            onSignIn={handleSignIn}
            onSignOut={handleSignOut}
            onGrantStaff={handleGrantStaff}
            onRevokeStaff={handleRevokeStaff}
            hasCloudMenu={hasCloudMenu}
            onSeedCloudMenu={handleSeedCloudMenu}
            kitchenStatus={kitchenStatus}
            onToggleKitchenStatus={handleToggleKitchenStatus}
            deliverySettings={deliverySettings}
            onSaveDeliverySettings={handleSaveDeliverySettings}
            orders={orders}
            menu={menu}
            onUpdateOrderStatus={handleUpdateOrderStatus}
            onAddDish={handleAddDish}
            onUpdateDish={handleUpdateDish}
            onDeleteDish={handleDeleteDish}
            onClearMealMenu={handleClearMealMenu}
            onRestoreMealMenu={handleRestoreMealMenu}
            onNavigate={handleNavigate}
          />
        )}
      </main>

      {!hideCustomerChrome && (
        <footer className="border-t border-outline-variant bg-surface-container-lowest mt-8">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-4 flex-wrap text-xs text-on-surface-variant">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                handleNavigate('menu');
              }}
              className="font-semibold text-on-surface hover:text-primary transition-colors"
            >
              Flourish Kitchen · 100% Pure Veg
            </a>
            <nav aria-label="Portal links" className="flex items-center gap-4 flex-wrap">
              <a
                href="/manager"
                onClick={(e) => {
                  e.preventDefault();
                  handleNavigate('manager');
                }}
                className="hover:text-primary font-medium transition-colors"
              >
                Manager Portal
              </a>
              <a
                href="/kitchen"
                onClick={(e) => {
                  e.preventDefault();
                  handleNavigate('staff_kitchen');
                }}
                className="hover:text-primary font-medium transition-colors"
              >
                Kitchen Display · Ready Board
              </a>
              <a
                href="/owner"
                onClick={(e) => {
                  e.preventDefault();
                  handleNavigate('cook');
                }}
                className="hover:text-primary font-medium transition-colors"
              >
                Founder Portal
              </a>
            </nav>
          </div>
        </footer>
      )}
    </div>
  );
}
