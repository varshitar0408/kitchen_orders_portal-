import { useState } from 'react';
import { Plus, RotateCcw, Trash2, UtensilsCrossed } from 'lucide-react';
import { MEAL_META } from '../data/initialData.ts';
import type { MealTime, MenuItem } from '../types.ts';
import { VegIndicator } from './VegIndicator.tsx';

interface AdminMenuEditorViewProps {
  menu: Record<MealTime, MenuItem[]>;
  hasCloudMenu: boolean;
  onSeedCloudMenu: () => Promise<void>;
  onAddDish: (
    meal: MealTime,
    payload: { name: string; price: number; desc: string; customizable: boolean }
  ) => Promise<void>;
  onUpdateDish: (
    meal: MealTime,
    id: string,
    patch: Partial<Pick<MenuItem, 'available' | 'price' | 'name'>>
  ) => Promise<void>;
  onDeleteDish: (meal: MealTime, id: string) => Promise<void>;
  onClearMealMenu: (meal: MealTime) => Promise<void>;
  onRestoreMealMenu: (meal: MealTime) => Promise<void>;
}

export function AdminMenuEditorView({
  menu,
  hasCloudMenu,
  onSeedCloudMenu,
  onAddDish,
  onUpdateDish,
  onDeleteDish,
  onClearMealMenu,
  onRestoreMealMenu,
}: AdminMenuEditorViewProps) {
  const [currentMeal, setCurrentMeal] = useState<MealTime>('lunch');
  const [addFormOpen, setAddFormOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPrice, setNewPrice] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newFlourSupport, setNewFlourSupport] = useState(true);
  const [saving, setSaving] = useState(false);
  const [seedingCloud, setSeedingCloud] = useState(false);
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [nameDrafts, setNameDrafts] = useState<Record<string, string>>({});

  const list = menu[currentMeal] || [];
  const availableCount = list.filter((d) => d.available).length;
  const soldOutCount = list.length - availableCount;

  const handleSaveNewDish = async () => {
    const trimmedName = newName.trim();
    const parsedPrice = parseInt(newPrice, 10);
    if (!trimmedName || Number.isNaN(parsedPrice) || parsedPrice <= 0) return;

    setSaving(true);
    try {
      await onAddDish(currentMeal, {
        name: trimmedName,
        price: parsedPrice,
        desc:
          newDesc.trim() ||
          'Freshly prepared homestyle dish made to order in Chef Sonam’s kitchen.',
        customizable: newFlourSupport,
      });
      setNewName('');
      setNewPrice('');
      setNewDesc('');
      setNewFlourSupport(true);
      setAddFormOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const handlePriceCommit = async (dish: MenuItem) => {
    const raw = priceDrafts[dish.id];
    if (raw === undefined) return;
    const parsed = parseInt(raw, 10);
    if (!Number.isNaN(parsed) && parsed > 0 && parsed !== dish.price) {
      await onUpdateDish(currentMeal, dish.id, { price: parsed });
    }
    setPriceDrafts((prev) => {
      const next = { ...prev };
      delete next[dish.id];
      return next;
    });
  };

  const handleNameCommit = async (dish: MenuItem) => {
    const raw = nameDrafts[dish.id];
    if (raw === undefined) return;
    const trimmed = raw.trim();
    if (trimmed && trimmed !== dish.name) {
      await onUpdateDish(currentMeal, dish.id, { name: trimmed });
    }
    setNameDrafts((prev) => {
      const next = { ...prev };
      delete next[dish.id];
      return next;
    });
  };

  const meals: MealTime[] = ['breakfast', 'lunch', 'dinner'];

  return (
    <div className="flex flex-col gap-5">
      {/* Quick Stats Row */}
      <section aria-label="Menu summary" className="grid grid-cols-3 gap-3">
        <div className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-3.5 flex flex-col items-center">
          <span className="font-mono text-xl font-bold text-on-surface tabular-nums">
            {list.length}
          </span>
          <span className="text-xs text-on-surface-variant">Dishes</span>
        </div>
        <div className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-3.5 flex flex-col items-center">
          <span className="font-mono text-xl font-bold text-success tabular-nums">
            {availableCount}
          </span>
          <span className="text-xs text-on-surface-variant">Available</span>
        </div>
        <div className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-3.5 flex flex-col items-center">
          <span className="font-mono text-xl font-bold text-error tabular-nums">
            {soldOutCount}
          </span>
          <span className="text-xs text-on-surface-variant">Sold Out</span>
        </div>
      </section>

      {/* Meal Slot Selector */}
      <section aria-label="Meal slot selector">
        <div
          role="tablist"
          aria-label="Admin meal tabs"
          className="grid grid-cols-3 gap-1.5 bg-surface-container-low p-1.5 rounded-xl"
        >
          {meals.map((meal) => {
            const active = currentMeal === meal;
            return (
              <button
                key={meal}
                role="tab"
                aria-selected={active}
                onClick={() => setCurrentMeal(meal)}
                className={`py-2.5 px-2 min-h-[42px] rounded-lg font-label text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-primary text-on-primary shadow-sm'
                    : 'text-on-surface-variant hover:bg-surface-container-lowest hover:text-on-surface'
                }`}
              >
                {MEAL_META[meal].label}
              </button>
            );
          })}
        </div>
      </section>

      {!hasCloudMenu && (
        <section className="bg-primary-container text-on-primary-container border border-primary rounded-2xl p-4 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex flex-col gap-0.5 text-xs sm:text-sm">
            <strong className="font-semibold">Cloud Menu Not Initialized Yet</strong>
            <span>
              Currently displaying default menu dishes. Sync them to Firestore once or start adding/editing dishes directly.
            </span>
          </div>
          <button
            type="button"
            disabled={seedingCloud}
            onClick={async () => {
              setSeedingCloud(true);
              try {
                await onSeedCloudMenu();
              } finally {
                setSeedingCloud(false);
              }
            }}
            className="px-4 py-2 min-h-[38px] rounded-full bg-primary text-on-primary font-label text-xs font-semibold hover:bg-success transition-colors whitespace-nowrap disabled:opacity-60 cursor-pointer"
          >
            {seedingCloud ? 'Syncing...' : 'Sync Default Menu to Cloud'}
          </button>
        </section>
      )}

      {/* Action Controls */}
      <section aria-label="Menu actions" className="flex items-center justify-between gap-3 flex-wrap">
        <button
          type="button"
          onClick={() => setAddFormOpen((prev) => !prev)}
          className="inline-flex items-center gap-1.5 bg-primary text-on-primary px-5 py-2.5 min-h-[44px] rounded-full font-label text-sm font-semibold hover:bg-success transition-colors whitespace-nowrap cursor-pointer"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          <span>Add New Dish</span>
        </button>

        <button
          type="button"
          onClick={() => onClearMealMenu(currentMeal)}
          className="inline-flex items-center gap-1.5 bg-error-container text-on-error-container px-4 py-2.5 min-h-[44px] rounded-full font-label text-sm font-semibold hover:opacity-90 transition-opacity whitespace-nowrap cursor-pointer"
        >
          <Trash2 className="w-4 h-4" aria-hidden="true" />
          <span>Clear Slot</span>
        </button>
      </section>

      {/* Add Dish Inline Drawer */}
      {addFormOpen && (
        <section
          aria-label="Add Dish to Today's Menu"
          className="bg-surface-container-lowest border border-primary rounded-2xl p-5 flex flex-col gap-3.5"
        >
          <h2 className="font-headline text-lg font-bold text-on-surface">
            Add Dish to {MEAL_META[currentMeal].label} Slot
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_130px] gap-3">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Dish name (e.g., Bhindi Masala)"
              className="w-full rounded-xl bg-surface-container-lowest border border-outline-variant px-3.5 py-2.5 text-sm text-on-surface focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
            />
            <input
              type="number"
              inputMode="numeric"
              value={newPrice}
              onChange={(e) => setNewPrice(e.target.value)}
              placeholder="₹ Price"
              className="w-full rounded-xl bg-surface-container-lowest border border-outline-variant px-3.5 py-2.5 font-mono text-sm text-on-surface focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>

          <input
            type="text"
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            placeholder="Short description (optional)"
            className="w-full rounded-xl bg-surface-container-lowest border border-outline-variant px-3.5 py-2.5 text-sm text-on-surface focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
          />

          <label className="inline-flex items-center gap-2 text-sm text-on-surface cursor-pointer w-fit">
            <input
              type="checkbox"
              checked={newFlourSupport}
              onChange={(e) => setNewFlourSupport(e.target.checked)}
              className="rounded border-outline-variant text-primary focus:ring-primary"
            />
            <span>Supports fresh flour selection</span>
          </label>

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => setAddFormOpen(false)}
              className="px-4 py-2 min-h-[40px] rounded-full font-label text-sm font-semibold text-on-surface-variant hover:text-on-surface cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveNewDish}
              className="bg-primary text-on-primary px-5 py-2 min-h-[40px] rounded-full font-label text-sm font-semibold hover:bg-success transition-colors disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Dish'}
            </button>
          </div>
        </section>
      )}

      {/* Dish List */}
      <section aria-label="Dishes list" className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {list.length === 0 ? (
          <div className="md:col-span-2 bg-surface-container-lowest border border-outline-variant rounded-2xl p-8 text-center flex flex-col items-center gap-3">
            <UtensilsCrossed className="w-7 h-7 text-on-surface-variant" aria-hidden="true" />
            <p className="font-title text-base font-semibold text-on-surface">
              Menu cleared for {MEAL_META[currentMeal].label}
            </p>
            <p className="text-xs sm:text-sm text-on-surface-variant">
              Tap &ldquo;Add New Dish&rdquo; to enter today&apos;s fresh items quickly.
            </p>
            <button
              type="button"
              onClick={() => onRestoreMealMenu(currentMeal)}
              className="mt-1 inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-full border border-outline-variant text-xs font-semibold text-on-surface hover:border-primary transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Restore Default {MEAL_META[currentMeal].label} Menu</span>
            </button>
          </div>
        ) : (
          list.map((dish) => {
            const draftPrice = priceDrafts[dish.id] ?? String(dish.price);
            const draftName = nameDrafts[dish.id] ?? dish.name;
            return (
              <article
                key={dish.id}
                className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-5 flex flex-col justify-between gap-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <span className="mt-2 shrink-0">
                      <VegIndicator />
                    </span>
                    <div className="flex flex-col gap-1 min-w-0 flex-1">
                      <input
                        type="text"
                        aria-label={`Dish name for ${dish.name}`}
                        value={draftName}
                        onChange={(e) =>
                          setNameDrafts((prev) => ({
                            ...prev,
                            [dish.id]: e.target.value,
                          }))
                        }
                        onBlur={() => handleNameCommit(dish)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            (e.target as HTMLInputElement).blur();
                          }
                        }}
                        className="font-title text-base font-semibold text-on-surface bg-transparent border border-transparent hover:border-outline-variant focus:border-primary focus:bg-surface-container-low rounded-lg px-2 py-1 -ml-2 focus:outline-none w-full"
                      />
                      {dish.customizable && (
                        <span className="text-xs text-on-surface-variant">
                          Supports fresh flour selection
                        </span>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      onUpdateDish(currentMeal, dish.id, { available: !dish.available })
                    }
                    className={`px-3 py-1.5 min-h-[34px] rounded-full font-label text-xs font-semibold shrink-0 transition-colors whitespace-nowrap cursor-pointer ${
                      dish.available
                        ? 'bg-primary-container text-on-primary-container'
                        : 'bg-error-container text-on-error-container'
                    }`}
                  >
                    {dish.available ? 'Available' : 'Sold Out'}
                  </button>
                </div>

                <footer className="flex items-center justify-between gap-3 pt-3 border-t border-surface-container-low flex-wrap">
                  <label className="inline-flex items-center gap-2">
                    <span className="text-xs text-on-surface-variant">Price (₹)</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      value={draftPrice}
                      onChange={(e) =>
                        setPriceDrafts((prev) => ({
                          ...prev,
                          [dish.id]: e.target.value,
                        }))
                      }
                      onBlur={() => handlePriceCommit(dish)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          (e.target as HTMLInputElement).blur();
                        }
                      }}
                      className="w-20 rounded-lg bg-surface-container-low border border-outline-variant px-2.5 py-1.5 font-mono text-sm text-on-surface tabular-nums focus:border-primary focus:outline-none"
                    />
                  </label>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateDish(currentMeal, dish.id, { available: !dish.available })
                      }
                      className="font-label text-xs font-semibold text-primary hover:underline min-h-[36px] px-2 whitespace-nowrap cursor-pointer"
                    >
                      {dish.available ? 'Mark Sold Out' : 'Mark Available'}
                    </button>

                    <button
                      type="button"
                      aria-label={`Delete ${dish.name}`}
                      onClick={() => onDeleteDish(currentMeal, dish.id)}
                      className="inline-flex items-center justify-center min-w-[36px] min-h-[36px] rounded-lg text-error hover:bg-error-container transition-colors cursor-pointer"
                      title="Delete dish"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </footer>
              </article>
            );
          })
        )}
      </section>
    </div>
  );
}
