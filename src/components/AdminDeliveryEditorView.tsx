import { useEffect, useState } from 'react';
import { Bike, Check, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { DEFAULT_DELIVERY_TIERS } from '../data/initialData.ts';
import type { DeliverySettings, DeliveryTier } from '../types.ts';

interface AdminDeliveryEditorViewProps {
  deliverySettings: DeliverySettings;
  onSaveDeliverySettings: (settings: DeliverySettings) => Promise<void>;
}

function sortTiers(tiers: DeliveryTier[]): DeliveryTier[] {
  return [...tiers].sort((a, b) => a.maxKm - b.maxKm || a.fee - b.fee);
}

export function AdminDeliveryEditorView({
  deliverySettings,
  onSaveDeliverySettings,
}: AdminDeliveryEditorViewProps) {
  const [defaultFeeDraft, setDefaultFeeDraft] = useState(String(deliverySettings.defaultFee));
  const [savingDefault, setSavingDefault] = useState(false);
  const [savedDefaultFeedback, setSavedDefaultFeedback] = useState(false);

  const [addFormOpen, setAddFormOpen] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [newMaxKm, setNewMaxKm] = useState('');
  const [newFee, setNewFee] = useState('');
  const [addingTier, setAddingTier] = useState(false);

  const [labelDrafts, setLabelDrafts] = useState<Record<string, string>>({});
  const [kmDrafts, setKmDrafts] = useState<Record<string, string>>({});
  const [feeDrafts, setFeeDrafts] = useState<Record<string, string>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    setDefaultFeeDraft(String(deliverySettings.defaultFee));
  }, [deliverySettings.defaultFee]);

  const tiers = sortTiers(deliverySettings.tiers);
  const lowestFee =
    tiers.length > 0
      ? Math.min(...tiers.map((t) => t.fee))
      : deliverySettings.defaultFee;
  const highestFee =
    tiers.length > 0
      ? Math.max(...tiers.map((t) => t.fee))
      : deliverySettings.defaultFee;

  const commitDefaultFee = async () => {
    const parsed = parseInt(defaultFeeDraft, 10);
    if (Number.isNaN(parsed) || parsed < 0 || parsed > 500) {
      setErrorMsg('Default delivery fee must be between ₹0 and ₹500.');
      setDefaultFeeDraft(String(deliverySettings.defaultFee));
      return;
    }
    setErrorMsg(null);
    setSavingDefault(true);
    try {
      await onSaveDeliverySettings({
        defaultFee: parsed,
        tiers: deliverySettings.tiers,
      });
      setSavedDefaultFeedback(true);
      window.setTimeout(() => setSavedDefaultFeedback(false), 1800);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save default delivery fee.');
    } finally {
      setSavingDefault(false);
    }
  };

  const handleAddTier = async () => {
    const trimmedLabel = newLabel.trim().slice(0, 60);
    const parsedKm = parseFloat(newMaxKm);
    const parsedFee = parseInt(newFee, 10);

    if (!trimmedLabel) {
      setErrorMsg('Please enter a distance label (for example: Within 3 km).');
      return;
    }
    if (Number.isNaN(parsedKm) || parsedKm <= 0 || parsedKm > 100) {
      setErrorMsg('Max distance must be between 1 and 100 km.');
      return;
    }
    if (Number.isNaN(parsedFee) || parsedFee < 0 || parsedFee > 500) {
      setErrorMsg('Delivery charge must be between ₹0 and ₹500.');
      return;
    }
    if (tiers.length >= 10) {
      setErrorMsg('You can add up to 10 distance slabs.');
      return;
    }

    setErrorMsg(null);
    setAddingTier(true);
    try {
      const nextTier: DeliveryTier = {
        id: `tier-${Date.now()}`,
        label: trimmedLabel,
        maxKm: Math.round(parsedKm * 10) / 10,
        fee: parsedFee,
      };
      await onSaveDeliverySettings({
        defaultFee: deliverySettings.defaultFee,
        tiers: sortTiers([...deliverySettings.tiers, nextTier]),
      });
      setNewLabel('');
      setNewMaxKm('');
      setNewFee('');
      setAddFormOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to add distance slab.');
    } finally {
      setAddingTier(false);
    }
  };

  const handleUpdateTier = async (
    tier: DeliveryTier,
    patch: Partial<Pick<DeliveryTier, 'label' | 'maxKm' | 'fee'>>
  ) => {
    const nextLabel = (patch.label ?? tier.label).trim().slice(0, 60);
    const nextKm = patch.maxKm ?? tier.maxKm;
    const nextFee = patch.fee ?? tier.fee;

    if (!nextLabel || nextKm <= 0 || nextKm > 100 || nextFee < 0 || nextFee > 500) {
      setErrorMsg('Keep distance between 1–100 km and charge between ₹0–₹500.');
      return;
    }

    setErrorMsg(null);
    setBusyId(tier.id);
    try {
      const updated = deliverySettings.tiers.map((t) =>
        t.id === tier.id ? { ...t, label: nextLabel, maxKm: nextKm, fee: nextFee } : t
      );
      await onSaveDeliverySettings({
        defaultFee: deliverySettings.defaultFee,
        tiers: sortTiers(updated),
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update distance slab.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteTier = async (tierId: string) => {
    setErrorMsg(null);
    setBusyId(tierId);
    try {
      await onSaveDeliverySettings({
        defaultFee: deliverySettings.defaultFee,
        tiers: deliverySettings.tiers.filter((t) => t.id !== tierId),
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to remove distance slab.');
    } finally {
      setBusyId(null);
    }
  };

  const handleLoadDefaults = async () => {
    setErrorMsg(null);
    setAddingTier(true);
    try {
      await onSaveDeliverySettings({
        defaultFee: DEFAULT_DELIVERY_TIERS[0].fee,
        tiers: DEFAULT_DELIVERY_TIERS.map((t) => ({ ...t })),
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load default distance slabs.');
    } finally {
      setAddingTier(false);
    }
  };

  const handleClearAllTiers = async () => {
    setErrorMsg(null);
    setAddingTier(true);
    try {
      await onSaveDeliverySettings({
        defaultFee: deliverySettings.defaultFee,
        tiers: [],
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to clear distance slabs.');
    } finally {
      setAddingTier(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Quick Stats Row */}
      <section aria-label="Delivery summary" className="grid grid-cols-3 gap-3">
        <div className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-3.5 flex flex-col items-center">
          <span className="font-mono text-xl font-bold text-on-surface tabular-nums">
            {tiers.length}
          </span>
          <span className="text-xs text-on-surface-variant">Distance Slabs</span>
        </div>
        <div className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-3.5 flex flex-col items-center">
          <span className="font-mono text-xl font-bold text-success tabular-nums">
            ₹{lowestFee}
          </span>
          <span className="text-xs text-on-surface-variant">Lowest Fee</span>
        </div>
        <div className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-3.5 flex flex-col items-center">
          <span className="font-mono text-xl font-bold text-on-surface tabular-nums">
            ₹{highestFee}
          </span>
          <span className="text-xs text-on-surface-variant">Highest Fee</span>
        </div>
      </section>

      {errorMsg && (
        <div
          role="alert"
          className="bg-error-container text-on-error-container border border-error rounded-xl px-4 py-3 text-xs sm:text-sm font-medium"
        >
          {errorMsg}
        </div>
      )}

      {/* Default Flat Delivery Charge */}
      <section
        aria-label="Default delivery fee"
        className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
      >
        <div className="flex flex-col gap-1">
          <h2 className="font-headline text-lg font-bold text-on-surface">
            Default Flat Delivery Charge
          </h2>
          <p className="text-xs sm:text-sm text-on-surface-variant">
            {tiers.length === 0
              ? 'Applied to all Delivery orders. Add distance slabs below to charge based on distance.'
              : 'Used as fallback when no distance slab is selected.'}
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <div className="inline-flex items-center gap-1 bg-surface-container-low border border-outline-variant rounded-xl px-3 py-2 focus-within:border-primary">
            <span className="font-mono text-sm font-semibold text-on-surface-variant">₹</span>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={500}
              aria-label="Default flat delivery fee in rupees"
              value={defaultFeeDraft}
              onChange={(e) => setDefaultFeeDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  void commitDefaultFee();
                }
              }}
              className="w-16 bg-transparent font-mono text-base font-bold text-on-surface tabular-nums focus:outline-none"
            />
          </div>
          <button
            type="button"
            disabled={savingDefault}
            onClick={() => void commitDefaultFee()}
            className="inline-flex items-center gap-1.5 bg-primary text-on-primary px-4 py-2.5 min-h-[42px] rounded-full font-label text-sm font-semibold hover:bg-success transition-colors whitespace-nowrap disabled:opacity-60 cursor-pointer"
          >
            {savedDefaultFeedback ? (
              <>
                <Check className="w-4 h-4" aria-hidden="true" />
                <span>Saved</span>
              </>
            ) : savingDefault ? (
              <span>Saving...</span>
            ) : (
              <span>Save Fee</span>
            )}
          </button>
        </div>
      </section>

      {/* Distance Slab Actions */}
      <section aria-label="Distance slab actions" className="flex items-center justify-between gap-3 flex-wrap">
        <button
          type="button"
          onClick={() => setAddFormOpen((prev) => !prev)}
          className="inline-flex items-center gap-1.5 bg-primary text-on-primary px-5 py-2.5 min-h-[44px] rounded-full font-label text-sm font-semibold hover:bg-success transition-colors whitespace-nowrap cursor-pointer"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          <span>Add Distance Slab</span>
        </button>

        {tiers.length > 0 && (
          <button
            type="button"
            disabled={addingTier}
            onClick={() => void handleClearAllTiers()}
            className="inline-flex items-center gap-1.5 bg-error-container text-on-error-container px-4 py-2.5 min-h-[44px] rounded-full font-label text-sm font-semibold hover:opacity-90 transition-opacity whitespace-nowrap disabled:opacity-60 cursor-pointer"
          >
            <Trash2 className="w-4 h-4" aria-hidden="true" />
            <span>Switch to Flat Fee</span>
          </button>
        )}
      </section>

      {/* Add Distance Slab Inline Drawer */}
      {addFormOpen && (
        <section
          aria-label="Add distance delivery slab"
          className="bg-surface-container-lowest border border-primary rounded-2xl p-5 flex flex-col gap-3.5"
        >
          <h2 className="font-headline text-lg font-bold text-on-surface">
            Add Distance-Based Charge
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_130px_130px] gap-3">
            <input
              type="text"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="Distance label (e.g., 3 – 6 km)"
              className="w-full rounded-xl bg-surface-container-lowest border border-outline-variant px-3.5 py-2.5 text-sm text-on-surface focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
            />
            <input
              type="number"
              inputMode="decimal"
              min={1}
              max={100}
              value={newMaxKm}
              onChange={(e) => setNewMaxKm(e.target.value)}
              placeholder="Max km"
              className="w-full rounded-xl bg-surface-container-lowest border border-outline-variant px-3.5 py-2.5 font-mono text-sm text-on-surface focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
            />
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={500}
              value={newFee}
              onChange={(e) => setNewFee(e.target.value)}
              placeholder="₹ Charge"
              className="w-full rounded-xl bg-surface-container-lowest border border-outline-variant px-3.5 py-2.5 font-mono text-sm text-on-surface focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>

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
              disabled={addingTier}
              onClick={() => void handleAddTier()}
              className="bg-primary text-on-primary px-5 py-2 min-h-[40px] rounded-full font-label text-sm font-semibold hover:bg-success transition-colors disabled:opacity-60 cursor-pointer"
            >
              {addingTier ? 'Saving...' : 'Save Slab'}
            </button>
          </div>
        </section>
      )}

      {/* Distance Slabs List */}
      <section aria-label="Distance slabs list" className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {tiers.length === 0 ? (
          <div className="md:col-span-2 bg-surface-container-lowest border border-outline-variant rounded-2xl p-8 text-center flex flex-col items-center gap-3">
            <Bike className="w-7 h-7 text-on-surface-variant" aria-hidden="true" />
            <p className="font-title text-base font-semibold text-on-surface">
              Using flat delivery fee (₹{deliverySettings.defaultFee})
            </p>
            <p className="text-xs sm:text-sm text-on-surface-variant max-w-md">
              Want to charge different amounts by distance? Add your own slabs or load the default 3 / 6 / 10 km slabs below.
            </p>
            <button
              type="button"
              disabled={addingTier}
              onClick={() => void handleLoadDefaults()}
              className="mt-1 inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-full border border-outline-variant text-xs font-semibold text-on-surface hover:border-primary transition-colors disabled:opacity-60 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Load 3 / 6 / 10 km Presets</span>
            </button>
          </div>
        ) : (
          tiers.map((tier) => {
            const draftLabel = labelDrafts[tier.id] ?? tier.label;
            const draftKm = kmDrafts[tier.id] ?? String(tier.maxKm);
            const draftFee = feeDrafts[tier.id] ?? String(tier.fee);
            const isBusy = busyId === tier.id;

            return (
              <article
                key={tier.id}
                className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-5 flex flex-col justify-between gap-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex flex-col gap-1 min-w-0 flex-1">
                    <span className="text-[11px] font-semibold text-on-surface-variant">
                      Distance Label
                    </span>
                    <input
                      type="text"
                      aria-label={`Distance label for ${tier.label}`}
                      value={draftLabel}
                      onChange={(e) =>
                        setLabelDrafts((prev) => ({ ...prev, [tier.id]: e.target.value }))
                      }
                      onBlur={() => {
                        const raw = labelDrafts[tier.id];
                        if (raw !== undefined && raw.trim() && raw.trim() !== tier.label) {
                          void handleUpdateTier(tier, { label: raw.trim() });
                        }
                        setLabelDrafts((prev) => {
                          const next = { ...prev };
                          delete next[tier.id];
                          return next;
                        });
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                      }}
                      className="font-title text-base font-semibold text-on-surface bg-transparent border border-transparent hover:border-outline-variant focus:border-primary focus:bg-surface-container-low rounded-lg px-2 py-1 -ml-2 focus:outline-none w-full"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={isBusy}
                    aria-label={`Delete ${tier.label}`}
                    onClick={() => void handleDeleteTier(tier.id)}
                    className="p-2 min-w-[38px] min-h-[38px] rounded-full text-error hover:bg-error-container transition-colors disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-3 pt-3 border-t border-surface-container-low flex-wrap">
                  <label className="inline-flex items-center gap-1.5 text-xs text-on-surface-variant">
                    <span>Up to</span>
                    <input
                      type="number"
                      inputMode="decimal"
                      min={1}
                      max={100}
                      aria-label={`Max km for ${tier.label}`}
                      value={draftKm}
                      onChange={(e) =>
                        setKmDrafts((prev) => ({ ...prev, [tier.id]: e.target.value }))
                      }
                      onBlur={() => {
                        const raw = kmDrafts[tier.id];
                        if (raw !== undefined) {
                          const parsed = parseFloat(raw);
                          if (!Number.isNaN(parsed) && parsed > 0 && parsed <= 100 && parsed !== tier.maxKm) {
                            void handleUpdateTier(tier, { maxKm: Math.round(parsed * 10) / 10 });
                          }
                        }
                        setKmDrafts((prev) => {
                          const next = { ...prev };
                          delete next[tier.id];
                          return next;
                        });
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                      }}
                      className="w-16 rounded-lg bg-surface-container-low border border-outline-variant px-2 py-1.5 font-mono text-sm font-semibold text-on-surface text-center tabular-nums focus:border-primary focus:outline-none"
                    />
                    <span>km</span>
                  </label>

                  <label className="inline-flex items-center gap-1 bg-surface-container-low border border-outline-variant rounded-lg px-2.5 py-1.5 focus-within:border-primary">
                    <span className="font-mono text-sm font-semibold text-on-surface-variant">₹</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={500}
                      aria-label={`Delivery charge for ${tier.label}`}
                      value={draftFee}
                      onChange={(e) =>
                        setFeeDrafts((prev) => ({ ...prev, [tier.id]: e.target.value }))
                      }
                      onBlur={() => {
                        const raw = feeDrafts[tier.id];
                        if (raw !== undefined) {
                          const parsed = parseInt(raw, 10);
                          if (!Number.isNaN(parsed) && parsed >= 0 && parsed <= 500 && parsed !== tier.fee) {
                            void handleUpdateTier(tier, { fee: parsed });
                          }
                        }
                        setFeeDrafts((prev) => {
                          const next = { ...prev };
                          delete next[tier.id];
                          return next;
                        });
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                      }}
                      className="w-14 bg-transparent font-mono text-sm font-bold text-on-surface text-right tabular-nums focus:outline-none"
                    />
                  </label>
                </div>
              </article>
            );
          })
        )}
      </section>
    </div>
  );
}
