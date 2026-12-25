import { useState } from 'react';
import { Bike, CheckCircle2, Clock, Search, ShoppingBag, Store, Utensils, Wheat, X } from 'lucide-react';
import {
  BRAND_LOGO_URL,
  FLOURS,
  INITIAL_MENU,
  MEAL_META,
  MEAL_WINDOWS,
  ORDER_TYPE_META,
  getDeliveryFee,
  getDeliveryShortDesc,
  getFlourObj,
  getItemPrice,
  isMealOrderingOpen,
} from '../data/initialData.ts';
import type {
  DeliverySettings,
  KitchenStatus,
  MealTime,
  MenuItem,
  OrderType,
  ScreenId,
} from '../types.ts';
import { VegIndicator } from './VegIndicator.tsx';

interface MenuViewProps {
  kitchenStatus: KitchenStatus;
  deliverySettings: DeliverySettings;
  activeMeal: 'breakfast' | 'lunch' | 'dinner';
  liveMealSlot: 'breakfast' | 'lunch' | 'dinner' | null;
  onSelectMeal: (meal: 'breakfast' | 'lunch' | 'dinner') => void;
  orderType: OrderType;
  onSelectOrderType: (orderType: OrderType) => void;
  selectedFlour: string;
  onSelectFlour: (flourName: string) => void;
  menu: Record<MealTime, MenuItem[]>;
  cart: Record<string, number>;
  onUpdateQty: (itemId: string, delta: number) => void;
  onQueueItemsAndCheckout?: (meal: 'breakfast' | 'lunch' | 'dinner', dishIds: string[]) => void;
  onNavigate: (screen: ScreenId) => void;
}

export function MenuView({
  kitchenStatus,
  deliverySettings,
  activeMeal,
  liveMealSlot,
  onSelectMeal,
  orderType,
  onSelectOrderType,
  selectedFlour,
  onSelectFlour,
  menu,
  cart,
  onUpdateQty,
  onQueueItemsAndCheckout,
  onNavigate,
}: MenuViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [closedPopupMeal, setClosedPopupMeal] = useState<'breakfast' | 'lunch' | 'dinner' | null>(null);
  const [selectedQueueIds, setSelectedQueueIds] = useState<string[]>([]);
  const [queuedNotice, setQueuedNotice] = useState<{
    meal: 'breakfast' | 'lunch' | 'dinner';
    text: string;
  } | null>(null);
  const [queuedByMeal, setQueuedByMeal] = useState<
    Record<'breakfast' | 'lunch' | 'dinner', string[]>
  >(() => {
    const empty: Record<'breakfast' | 'lunch' | 'dinner', string[]> = {
      breakfast: [],
      lunch: [],
      dinner: [],
    };
    try {
      const raw = localStorage.getItem('flourish_meal_queue_v2');
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<Record<'breakfast' | 'lunch' | 'dinner', unknown>>;
        for (const m of ['breakfast', 'lunch', 'dinner'] as const) {
          if (Array.isArray(parsed[m])) {
            empty[m] = (parsed[m] as unknown[]).map(String);
          }
        }
      }
    } catch {
      // Ignore storage read errors
    }
    return empty;
  });
  const flourObj = getFlourObj(selectedFlour);
  const activeMealOpenNow = isMealOrderingOpen(activeMeal);
  const activeMealWindow = MEAL_WINDOWS[activeMeal];

  const getMealDishes = (meal: MealTime): MenuItem[] => {
    const cloudList = menu[meal] || [];
    if (cloudList.length > 0) return cloudList;
    return meal === 'extras' ? [] : INITIAL_MENU[meal];
  };

  const openClosedMealPopup = (meal: 'breakfast' | 'lunch' | 'dinner', clickedItem?: MenuItem) => {
    const availableInMeal = getMealDishes(meal).filter((d) => d.available);
    const savedNames = new Set(queuedByMeal[meal] || []);
    const preselected = new Set<string>();
    for (const dish of availableInMeal) {
      if (savedNames.has(dish.name)) {
        preselected.add(dish.id);
      }
    }
    if (clickedItem && clickedItem.available) {
      preselected.add(clickedItem.id);
    }
    setSelectedQueueIds([...preselected]);
    setClosedPopupMeal(meal);
  };

  const handleRequestQtyChange = (item: MenuItem, delta: number) => {
    if (
      delta > 0 &&
      (item.meal === 'breakfast' || item.meal === 'lunch' || item.meal === 'dinner') &&
      !isMealOrderingOpen(item.meal)
    ) {
      openClosedMealPopup(item.meal, item);
      return;
    }
    onUpdateQty(item.id, delta);
  };

  const toggleQueueSelection = (dishId: string) => {
    setSelectedQueueIds((prev) =>
      prev.includes(dishId) ? prev.filter((id) => id !== dishId) : [...prev, dishId]
    );
  };

  const handleSaveMealQueue = () => {
    if (!closedPopupMeal) return;
    const meal = closedPopupMeal;
    const mealWin = MEAL_WINDOWS[meal];
    const mealLabel = MEAL_META[meal].label;
    const dishes = getMealDishes(meal).filter((d) => selectedQueueIds.includes(d.id));
    const dishNames = dishes.map((d) => d.name);

    for (const dish of dishes) {
      if (dish.available) {
        onUpdateQty(dish.id, Math.max(1, cart[dish.id] || 1));
      }
    }

    const nextMap = { ...queuedByMeal, [meal]: dishNames };
    setQueuedByMeal(nextMap);
    try {
      localStorage.setItem('flourish_meal_queue_v2', JSON.stringify(nextMap));
    } catch {
      // Ignore storage write errors
    }
    setClosedPopupMeal(null);
    if (dishNames.length > 0) {
      setQueuedNotice({
        meal,
        text: `Added to cart! Saved in your ${mealLabel} queue: ${dishNames.join(', ')}. Come back when the kitchen opens at ${mealWin.startLabel} to complete your order.`,
      });
    } else {
      setQueuedNotice(null);
    }
  };

  const handleAddQueuedToCart = (meal: 'breakfast' | 'lunch' | 'dinner') => {
    if (!isMealOrderingOpen(meal)) {
      openClosedMealPopup(meal);
      return;
    }
    const savedNames = new Set(queuedByMeal[meal] || []);
    for (const dish of getMealDishes(meal)) {
      if (savedNames.has(dish.name) && dish.available && !cart[dish.id]) {
        onUpdateQty(dish.id, 1);
      }
    }
  };

  const handleClearMealQueue = (meal: 'breakfast' | 'lunch' | 'dinner') => {
    const nextMap = { ...queuedByMeal, [meal]: [] };
    setQueuedByMeal(nextMap);
    try {
      localStorage.setItem('flourish_meal_queue_v2', JSON.stringify(nextMap));
    } catch {
      // Ignore storage write errors
    }
    if (queuedNotice?.meal === meal) {
      setQueuedNotice(null);
    }
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const mealItems = getMealDishes(activeMeal).filter((item) =>
    normalizedQuery
      ? item.name.toLowerCase().includes(normalizedQuery) ||
        item.desc.toLowerCase().includes(normalizedQuery)
      : true
  );
  const extrasItems = (menu.extras || []).filter((item) =>
    normalizedQuery
      ? item.name.toLowerCase().includes(normalizedQuery) ||
        item.desc.toLowerCase().includes(normalizedQuery)
      : true
  );

  const allItems = [
    ...getMealDishes('breakfast'),
    ...getMealDishes('lunch'),
    ...getMealDishes('dinner'),
    ...(menu.extras || []),
  ];
  const itemsById = new Map(allItems.map((item) => [item.id, item]));

  let cartCount = 0;
  let cartTotal = 0;
  const cartEntries: Array<{ item: MenuItem; qty: number; unitPrice: number; lineTotal: number }> = [];

  for (const [id, qty] of Object.entries(cart)) {
    const item = itemsById.get(id);
    if (item && qty > 0) {
      const unitPrice = getItemPrice(item, selectedFlour);
      const lineTotal = unitPrice * qty;
      cartCount += qty;
      cartTotal += lineTotal;
      cartEntries.push({ item, qty, unitPrice, lineTotal });
    }
  }
  const baseDeliveryFee =
    deliverySettings.tiers.length > 0
      ? Math.min(...deliverySettings.tiers.map((t) => t.fee))
      : deliverySettings.defaultFee;
  const deliveryFee = cartCount > 0 ? getDeliveryFee(orderType, baseDeliveryFee) : 0;
  const grandTotal = cartTotal + deliveryFee;

  const mealTabs: Array<'breakfast' | 'lunch' | 'dinner'> = ['breakfast', 'lunch', 'dinner'];
  const orderTypes: Array<{ id: OrderType; Icon: typeof Utensils }> = [
    { id: 'dine_in', Icon: Utensils },
    { id: 'delivery', Icon: Bike },
    { id: 'self_pickup', Icon: Store },
  ];

  const renderDishRow = (item: MenuItem) => {
    const qty = cart[item.id] || 0;
    const unitPrice = getItemPrice(item, selectedFlour);

    return (
      <article
        key={item.id}
        className={`py-4 px-4 sm:px-5 flex items-start justify-between gap-4 transition-opacity ${
          item.available ? '' : 'opacity-60'
        }`}
      >
        <div className="flex flex-col gap-1 min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <VegIndicator />
            {item.customizable && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary">
                <Wheat className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{selectedFlour} Atta</span>
              </span>
            )}
            {!item.available && (
              <span className="text-xs font-semibold text-error">· Sold Out</span>
            )}
          </div>

          <h3 className="font-title text-base font-semibold text-on-surface">
            {item.name}
          </h3>

          <span className="font-mono text-sm font-semibold text-on-surface tabular-nums">
            ₹{unitPrice}
          </span>

          <p className="text-xs sm:text-sm text-on-surface-variant leading-relaxed max-w-xl">
            {item.desc}
          </p>
        </div>

        <div className="shrink-0 pt-1 w-28 flex justify-end">
          {!item.available ? (
            <span className="inline-flex items-center justify-center w-full min-h-[40px] px-3 py-1.5 rounded-lg bg-surface-container-low text-on-surface-variant font-label text-xs font-semibold">
              Sold Out
            </span>
          ) : qty === 0 ? (
            <button
              type="button"
              onClick={() => handleRequestQtyChange(item, 1)}
              className="w-full min-h-[40px] bg-surface-container-lowest text-primary border border-primary px-4 py-1.5 rounded-lg font-label text-sm font-semibold hover:bg-primary-container transition-colors whitespace-nowrap shadow-xs cursor-pointer"
            >
              ADD
            </button>
          ) : (
            <div className="w-full min-h-[40px] inline-flex items-center justify-between bg-primary text-on-primary rounded-lg overflow-hidden shadow-xs">
              <button
                type="button"
                aria-label={`Decrease quantity of ${item.name}`}
                onClick={() => handleRequestQtyChange(item, -1)}
                className="px-3 py-2 font-label text-base font-semibold hover:bg-success transition-colors cursor-pointer"
              >
                −
              </button>
              <span className="px-1 font-mono text-sm font-semibold tabular-nums">
                {qty}
              </span>
              <button
                type="button"
                aria-label={`Increase quantity of ${item.name}`}
                onClick={() => handleRequestQtyChange(item, 1)}
                className="px-3 py-2 font-label text-base font-semibold hover:bg-success transition-colors cursor-pointer"
              >
                +
              </button>
            </div>
          )}
        </div>
      </article>
    );
  };

  return (
    <div className="pb-28 lg:pb-12">
      {/* Swiggy-style Restaurant Storefront Card */}
      <section className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-4 sm:p-6 mb-5">
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div className="flex items-center gap-4 min-w-0">
              <img
                src={BRAND_LOGO_URL}
                alt="Flourish Kitchen by Chef Sonam"
                className="w-16 h-16 sm:w-20 sm:h-20 rounded-full object-cover border border-outline-variant shrink-0 bg-surface"
              />
              <div className="flex flex-col min-w-0 gap-0.5">
                <h1 className="font-display text-xl sm:text-3xl font-bold text-on-surface leading-tight text-balance">
                  Flourish Kitchen by Chef Sonam
                </h1>
                <p className="text-xs sm:text-sm font-medium text-primary">
                  Kitchen of Only Good Things
                </p>
                <p className="text-xs sm:text-sm text-on-surface-variant">
                  We grind fresh atta every morning. No maida. No old atta.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 text-xs font-semibold shrink-0">
              <span className="inline-flex items-center gap-1.5 text-on-surface">
                <Clock className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                <span>20–25 mins</span>
              </span>
              <span aria-hidden="true" className="text-outline-variant">·</span>
              <span className="px-3 py-1.5 rounded-full bg-primary-container text-on-primary-container">
                {kitchenStatus}
              </span>
            </div>
          </div>

          {/* Clean Unboxed Trust Strip */}
          <div className="border-t border-surface-container-low pt-3 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs font-semibold text-on-surface-variant">
            <span className="inline-flex items-center gap-1.5 text-on-surface">
              <VegIndicator size="sm" />
              <span>100% PURE VEG</span>
            </span>
            <span aria-hidden="true">·</span>
            <span className="text-on-surface">HOMEMADE</span>
            <span aria-hidden="true">·</span>
            <span className="text-on-surface">FRESH DAILY</span>
            <span aria-hidden="true">·</span>
            <span>No preservatives</span>
            <span aria-hidden="true">·</span>
            <span>No artificial colors</span>
          </div>
        </div>
      </section>

      {/* Order Mode Section: Dine-In / Delivery / Self Pickup */}
      <section aria-label="Order preference" className="mb-6">
        <div className="grid grid-cols-3 gap-2 sm:gap-3">
          {orderTypes.map(({ id, Icon }) => {
            const active = orderType === id;
            const meta = ORDER_TYPE_META[id];
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => onSelectOrderType(id)}
                className={`flex items-center gap-2.5 sm:gap-3 p-3 sm:px-4 rounded-xl border transition-colors text-left cursor-pointer ${
                  active
                    ? 'bg-primary-container border-primary text-on-primary-container'
                    : 'bg-surface-container-lowest border-outline-variant text-on-surface hover:border-primary'
                }`}
              >
                <span
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                    active ? 'bg-primary text-on-primary' : 'bg-surface-container-low text-on-surface-variant'
                  }`}
                >
                  <Icon className="w-4 h-4" aria-hidden="true" />
                </span>
                <div className="flex flex-col min-w-0">
                  <span className="font-label text-xs sm:text-sm font-semibold truncate">
                    {meta.label}
                  </span>
                  <span className="text-[11px] text-on-surface-variant truncate hidden sm:block">
                    {id === 'delivery'
                      ? getDeliveryShortDesc(deliverySettings.defaultFee, deliverySettings.tiers)
                      : meta.shortDesc}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_340px] gap-6 items-start">
        <div className="flex flex-col gap-5 min-w-0">
          {/* Swiggy-Style Dish Search */}
          <div className="relative flex items-center">
            <Search
              className="w-4 h-4 text-on-surface-variant absolute left-3.5 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={`Search in ${MEAL_META[activeMeal].label} or Extras...`}
              aria-label="Search menu dishes"
              className="w-full rounded-xl bg-surface-container-lowest border border-outline-variant pl-10 pr-10 py-2.5 text-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery('')}
                className="absolute right-3 p-1 text-on-surface-variant hover:text-on-surface cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>

          {/* 3 Meal-Time Tabs Only (Breakfast, Lunch, Dinner) */}
          <section aria-label="Meal times">
            <div
              role="tablist"
              aria-label="Meal times"
              className="grid grid-cols-3 gap-1.5 bg-surface-container-low p-1.5 rounded-xl"
            >
              {mealTabs.map((meal) => {
                const isSelected = activeMeal === meal;
                const isLiveNow = liveMealSlot === meal;
                const meta = MEAL_META[meal];
                return (
                  <button
                    key={meal}
                    role="tab"
                    id={`tab-${meal}`}
                    aria-selected={isSelected}
                    onClick={() => onSelectMeal(meal)}
                    className={`flex flex-col items-center justify-center py-2.5 px-2 rounded-lg transition-colors min-h-[52px] cursor-pointer ${
                      isSelected
                        ? 'bg-primary text-on-primary shadow-sm'
                        : 'text-on-surface-variant hover:bg-surface-container-lowest hover:text-on-surface'
                    }`}
                  >
                    <span className="font-label text-xs sm:text-sm font-semibold whitespace-nowrap">
                      {meta.label}
                      {isLiveNow ? ' · Live' : ''}
                    </span>
                    <span
                      className={`text-[10px] sm:text-[11px] whitespace-nowrap ${
                        isSelected ? 'opacity-90' : 'text-on-surface-variant'
                      }`}
                    >
                      {meta.window}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Dynamic Choose Your Flour Selector (Lunch & Dinner only) */}
          {(activeMeal === 'lunch' || activeMeal === 'dinner') && (
            <section aria-label="Choose Your Flour" className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h2 className="font-headline text-base sm:text-lg font-bold text-on-surface">
                  Choose Your Flour
                </h2>
                <span className="font-mono text-xs font-medium text-on-secondary-container tabular-nums">
                  {flourObj.name} · ₹{flourObj.price} · {flourObj.benefit}
                </span>
              </div>

              <div className="flex items-stretch gap-2 overflow-x-auto no-scrollbar pb-1">
                {FLOURS.map((flour) => {
                  const active = flour.name === selectedFlour;
                  return (
                    <button
                      key={flour.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onSelectFlour(flour.name)}
                      className={`shrink-0 flex flex-col items-start justify-center px-3.5 py-2 min-h-[50px] rounded-xl border transition-colors text-left cursor-pointer ${
                        active
                          ? 'bg-primary text-on-primary border-primary'
                          : 'bg-surface-container-lowest text-on-surface border-outline-variant hover:border-primary'
                      }`}
                    >
                      <div className="flex items-center gap-2 whitespace-nowrap">
                        <span className="font-label text-xs sm:text-sm font-semibold">
                          {flour.name}
                        </span>
                        <span
                          className={`font-mono text-xs font-semibold tabular-nums ${
                            active ? 'text-secondary-container' : 'text-primary'
                          }`}
                        >
                          ₹{flour.price}
                        </span>
                      </div>
                      <span
                        className={`text-[11px] whitespace-nowrap ${
                          active ? 'text-on-primary/85' : 'text-on-surface-variant'
                        }`}
                      >
                        {flour.benefit}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Main Meal Menu */}
          <section
            id="panel-menu"
            role="tabpanel"
            aria-labelledby={`tab-${activeMeal}`}
            className="flex flex-col gap-3"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h2 className="font-headline text-lg font-bold text-on-surface">
                {MEAL_META[activeMeal].label} ({mealItems.length})
              </h2>
              <span className="text-xs text-on-surface-variant">
                {MEAL_META[activeMeal].window}
                {!activeMealOpenNow ? ' · Closed Now' : ' · Live Now'}
              </span>
            </div>

            {!activeMealOpenNow && (
              <div className="bg-secondary-container text-on-secondary-container border border-secondary rounded-xl px-4 py-3 text-xs sm:text-sm font-medium flex items-center justify-between gap-3 flex-wrap">
                <span>
                  Kitchen is closed for {MEAL_META[activeMeal].label} right now. Orders are
                  accepted only from <strong>{activeMealWindow.orderWindowLabel}</strong>.
                </span>
                <button
                  type="button"
                  onClick={() => openClosedMealPopup(activeMeal)}
                  className="px-3.5 py-1.5 rounded-full bg-primary text-on-primary font-label text-xs font-semibold hover:bg-success transition-colors whitespace-nowrap cursor-pointer"
                >
                  Preorder
                </button>
              </div>
            )}

            {(queuedByMeal[activeMeal].length > 0 || queuedNotice?.meal === activeMeal) && (
              <div
                role="status"
                className="bg-primary-container text-on-primary-container border border-primary rounded-xl px-4 py-3 text-xs sm:text-sm font-medium flex items-start justify-between gap-3"
              >
                <span className="inline-flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    {queuedNotice?.meal === activeMeal
                      ? queuedNotice.text
                      : `Your ${MEAL_META[activeMeal].label} queue for ${activeMealWindow.startLabel}: ${queuedByMeal[activeMeal].join(', ')}`}
                  </span>
                </span>
                <div className="flex items-center gap-3 shrink-0">
                  {activeMealOpenNow && queuedByMeal[activeMeal].length > 0 && (
                    <button
                      type="button"
                      onClick={() => handleAddQueuedToCart(activeMeal)}
                      className="px-3 py-1.5 rounded-full bg-primary text-on-primary font-label text-xs font-semibold hover:bg-success transition-colors whitespace-nowrap cursor-pointer"
                    >
                      Add to Cart
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleClearMealQueue(activeMeal)}
                    className="text-xs font-semibold underline hover:opacity-80 shrink-0 cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
              </div>
            )}

            {mealItems.length === 0 ? (
              <div className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-8 text-center flex flex-col items-center gap-2">
                <Wheat className="w-6 h-6 text-on-surface-variant" aria-hidden="true" />
                <p className="font-title text-sm font-semibold text-on-surface">
                  {normalizedQuery
                    ? `No dishes matching "${searchQuery}"`
                    : `No dishes listed for ${MEAL_META[activeMeal].label}`}
                </p>
              </div>
            ) : (
              <div className="bg-surface-container-lowest border border-outline-variant rounded-2xl divide-y divide-surface-container-low">
                {mealItems.map(renderDishRow)}
              </div>
            )}
          </section>

          {/* Add-ons & Extras Section */}
          {extrasItems.length > 0 && (
            <section aria-label="Add-ons and Extras" className="flex flex-col gap-3 pt-1">
              <div className="flex items-center justify-between">
                <h2 className="font-headline text-base sm:text-lg font-bold text-on-surface">
                  Add-ons &amp; Extras ({extrasItems.length})
                </h2>
                <span className="text-xs text-on-surface-variant">Fresh sides</span>
              </div>

              <div className="bg-surface-container-lowest border border-outline-variant rounded-2xl divide-y divide-surface-container-low">
                {extrasItems.map(renderDishRow)}
              </div>
            </section>
          )}
        </div>

        {/* Desktop Sticky Cart Panel */}
        <aside className="hidden lg:flex flex-col gap-4 bg-surface-container-lowest border border-outline-variant rounded-2xl p-5 sticky top-20">
          <div className="flex items-center justify-between border-b border-surface-container-low pb-3">
            <h2 className="font-headline text-lg font-bold text-on-surface">Your Cart</h2>
            <span className="text-xs font-semibold text-primary">
              {ORDER_TYPE_META[orderType].label}
            </span>
          </div>

          {cartEntries.length === 0 ? (
            <div className="py-8 text-center flex flex-col items-center gap-2">
              <ShoppingBag className="w-7 h-7 text-on-surface-variant" aria-hidden="true" />
              <p className="text-sm font-semibold text-on-surface">Cart empty</p>
              <p className="text-xs text-on-surface-variant">
                Good food is always cooking! Add dishes from the menu to get started.
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-3">
                {cartEntries.map(({ item, qty, lineTotal }) => (
                  <div key={item.id} className="flex items-center justify-between gap-2 text-sm">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <VegIndicator size="sm" />
                      <span className="truncate text-on-surface">{item.name}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <div className="inline-flex items-center border border-outline-variant rounded-md text-xs">
                        <button
                          type="button"
                          aria-label={`Remove one ${item.name}`}
                          onClick={() => handleRequestQtyChange(item, -1)}
                          className="px-2 py-0.5 hover:bg-surface-container-low cursor-pointer"
                        >
                          −
                        </button>
                        <span className="px-1.5 font-mono tabular-nums">{qty}</span>
                        <button
                          type="button"
                          aria-label={`Add one ${item.name}`}
                          onClick={() => handleRequestQtyChange(item, 1)}
                          className="px-2 py-0.5 hover:bg-surface-container-low cursor-pointer"
                        >
                          +
                        </button>
                      </div>
                      <span className="font-mono text-sm font-medium text-on-surface tabular-nums w-12 text-right">
                        ₹{lineTotal}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="border-t border-surface-container-low pt-3 flex flex-col gap-1.5 text-xs">
                <div className="flex items-center justify-between text-on-surface-variant">
                  <span>Items Subtotal</span>
                  <span className="font-mono tabular-nums text-on-surface">₹{cartTotal}</span>
                </div>
                <div className="flex items-center justify-between text-on-surface-variant">
                  <span>Delivery Charge</span>
                  <span className="font-mono tabular-nums text-on-surface">
                    {deliveryFee > 0 ? `₹${deliveryFee}` : 'Free'}
                  </span>
                </div>
              </div>

              <div className="border-t border-outline-variant pt-3 flex items-center justify-between">
                <span className="font-title text-base font-semibold text-on-surface">
                  To Pay
                </span>
                <span className="font-mono text-lg font-bold text-primary tabular-nums">
                  ₹{grandTotal}
                </span>
              </div>

              <button
                type="button"
                onClick={() => onNavigate('checkout')}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 bg-primary text-on-primary px-5 py-2.5 rounded-full font-label text-sm font-semibold hover:bg-success transition-colors cursor-pointer"
              >
                <ShoppingBag className="w-4 h-4" aria-hidden="true" />
                <span>Proceed to Checkout &amp; UPI</span>
              </button>
            </>
          )}
        </aside>
      </div>

      {/* Mobile / Tablet Sticky Bottom Cart Bar */}
      {cartCount > 0 && (
        <div className="lg:hidden fixed bottom-0 left-0 right-0 z-30 px-4 pb-4 pt-2 pointer-events-none">
          <div className="max-w-lg mx-auto pointer-events-auto">
            <div className="bg-primary text-on-primary rounded-2xl px-4 py-3 shadow-lg flex items-center justify-between gap-4">
              <div className="flex flex-col">
                <span className="font-label text-xs opacity-90 tabular-nums">
                  {cartCount} {cartCount === 1 ? 'item' : 'items'} · {ORDER_TYPE_META[orderType].label}
                  {deliveryFee > 0 ? ` (+₹${deliveryFee} delivery)` : ''}
                </span>
                <span className="font-mono text-base font-semibold tabular-nums">
                  ₹{grandTotal}
                </span>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('checkout')}
                className="inline-flex items-center gap-2 bg-secondary text-on-secondary px-4 py-2 min-h-[42px] rounded-full font-label text-sm font-semibold hover:opacity-95 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ShoppingBag className="w-4 h-4" aria-hidden="true" />
                <span>View Cart</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Closed Kitchen Popup Modal with Selectable Meal Items for Next Time */}
      {closedPopupMeal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="meal-closed-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-on-surface/50 p-4"
        >
          <div className="bg-surface-container-lowest border border-outline-variant rounded-2xl max-w-lg w-full p-5 sm:p-6 flex flex-col gap-4 shadow-xl max-h-[88vh]">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-full bg-secondary-container text-on-secondary-container flex items-center justify-center shrink-0">
                  <Clock className="w-5 h-5" aria-hidden="true" />
                </div>
                <div>
                  <h2
                    id="meal-closed-title"
                    className="font-headline text-lg font-bold text-on-surface leading-tight"
                  >
                    Kitchen is Closed Now
                  </h2>
                  <p className="text-xs font-semibold text-primary">
                    {MEAL_META[closedPopupMeal].label} hours:{' '}
                    {MEAL_WINDOWS[closedPopupMeal].windowLabel}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close popup"
                onClick={() => setClosedPopupMeal(null)}
                className="p-1.5 rounded-full text-on-surface-variant hover:bg-surface-container-low cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <p className="text-xs sm:text-sm text-on-surface-variant leading-relaxed">
              Kitchen is closed now for {MEAL_META[closedPopupMeal].label.toLowerCase()}, so orders
              are not accepted before{' '}
              <strong className="text-on-surface">{MEAL_WINDOWS[closedPopupMeal].startLabel}</strong>{' '}
              or after{' '}
              <strong className="text-on-surface">{MEAL_WINDOWS[closedPopupMeal].endLabel}</strong>.
              Select the items you would like to order for next time—you will be in the queue and
              once the kitchen opens your order will be ready to place.
            </p>

            {/* Full selectable list of dishes for this meal */}
            <div className="border border-outline-variant rounded-xl divide-y divide-surface-container-low overflow-y-auto max-h-64 bg-surface">
              {getMealDishes(closedPopupMeal).length === 0 ? (
                <p className="p-4 text-xs text-on-surface-variant text-center">
                  No items listed for {MEAL_META[closedPopupMeal].label} yet.
                </p>
              ) : (
                getMealDishes(closedPopupMeal).map((dish) => {
                  const checked = selectedQueueIds.includes(dish.id);
                  const unitPrice = getItemPrice(dish, selectedFlour);
                  return (
                    <label
                      key={dish.id}
                      className={`flex items-center justify-between gap-3 px-3.5 py-2.5 cursor-pointer transition-colors ${
                        checked ? 'bg-primary-container/60' : 'hover:bg-surface-container-low'
                      } ${!dish.available ? 'opacity-50 pointer-events-none' : ''}`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!dish.available}
                          onChange={() => toggleQueueSelection(dish.id)}
                          className="rounded border-outline-variant text-primary focus:ring-primary shrink-0"
                        />
                        <VegIndicator size="sm" />
                        <div className="flex flex-col min-w-0">
                          <span className="font-title text-sm font-semibold text-on-surface truncate">
                            {dish.name}
                          </span>
                          {!dish.available && (
                            <span className="text-[11px] font-semibold text-error">Sold Out</span>
                          )}
                        </div>
                      </div>
                      <span className="font-mono text-xs sm:text-sm font-semibold text-on-surface tabular-nums shrink-0">
                        ₹{unitPrice}
                      </span>
                    </label>
                  );
                })
              )}
            </div>

            <div className="flex items-center justify-between gap-2.5 flex-wrap pt-1">
              <span className="text-xs font-medium text-on-surface-variant">
                {selectedQueueIds.length} item{selectedQueueIds.length === 1 ? '' : 's'} selected
                for queue
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setClosedPopupMeal(null)}
                  className="px-4 py-2 min-h-[42px] rounded-full border border-outline-variant text-on-surface hover:border-primary font-label text-xs sm:text-sm font-semibold cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={selectedQueueIds.length === 0}
                  onClick={handleSaveMealQueue}
                  className="px-5 py-2 min-h-[42px] rounded-full bg-primary text-on-primary hover:bg-success font-label text-xs sm:text-sm font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                >
                  Pay &amp; Queue Order ({selectedQueueIds.length})
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
