import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowLeft,
  BarChart3,
  Bike,
  Check,
  ChefHat,
  Copy,
  ExternalLink,
  Globe,
  KeyRound,
  Lock,
  LogOut,
  SlidersHorizontal,
  Trash2,
  UserPlus,
} from 'lucide-react';
import type {
  AdminStaffRecord,
  DeliverySettings,
  KitchenStatus,
  MealTime,
  MenuItem,
  Order,
  OrderStatus,
  ScreenId,
  SmsNotificationInfo,
} from '../types.ts';
import { getIstDateKey } from '../data/initialData.ts';
import { buildDailySalesSnapshot } from '../utils/dailySalesReport.ts';
import { AdminDeliveryEditorView } from './AdminDeliveryEditorView.tsx';
import { AdminMenuEditorView } from './AdminMenuEditorView.tsx';
import { AdminSalesReportView } from './AdminSalesReportView.tsx';
import { KitchenCookView } from './KitchenCookView.tsx';

interface AdminShellProps {
  initialTab: 'cook' | 'admin' | 'sales' | 'delivery';
  portalRole?: 'founder' | 'manager';
  authReady: boolean;
  currentUser: User | null;
  isAdminUser: boolean;
  isBootstrappedOwner: boolean;
  staffRecords: AdminStaffRecord[];
  portalToken: string | null;
  onSetPortalToken: (token: string | null) => void;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onGrantStaff: (uid: string, role: 'owner' | 'manager' | 'kitchen') => Promise<void>;
  onRevokeStaff: (uid: string) => Promise<void>;
  hasCloudMenu: boolean;
  onSeedCloudMenu: () => Promise<void>;
  kitchenStatus: KitchenStatus;
  onToggleKitchenStatus: () => void;
  deliverySettings: DeliverySettings;
  onSaveDeliverySettings: (settings: DeliverySettings) => Promise<void>;
  orders: Order[];
  menu: Record<MealTime, MenuItem[]>;
  onUpdateOrderStatus: (
    orderId: string,
    status: OrderStatus
  ) => Promise<SmsNotificationInfo | undefined>;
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
  onNavigate: (screen: ScreenId, orderId?: string) => void;
}

interface PortalLinkDef {
  id: 'customer' | 'manager' | 'kitchen' | 'founder';
  label: string;
  subtitle: string;
  path: string;
  screen: ScreenId;
}

const ALL_PORTAL_LINKS: PortalLinkDef[] = [
  {
    id: 'customer',
    label: 'Flourish Kitchen',
    subtitle: 'Customer ordering & checkout',
    path: '/',
    screen: 'menu',
  },
  {
    id: 'manager',
    label: 'Manager Portal',
    subtitle: 'Office menu & orders console',
    path: '/manager',
    screen: 'manager',
  },
  {
    id: 'kitchen',
    label: 'Kitchen Display · Ready Board',
    subtitle: 'Cook Ready board & customer alerts',
    path: '/kitchen',
    screen: 'staff_kitchen',
  },
  {
    id: 'founder',
    label: 'Founder Portal',
    subtitle: 'Full sales, orders, menu & team access',
    path: '/owner',
    screen: 'cook',
  },
];

export function AdminShell({
  initialTab,
  portalRole = 'founder',
  authReady,
  currentUser,
  isAdminUser,
  isBootstrappedOwner,
  staffRecords,
  portalToken,
  onSetPortalToken,
  onSignIn,
  onSignOut,
  onGrantStaff,
  onRevokeStaff,
  hasCloudMenu,
  onSeedCloudMenu,
  kitchenStatus,
  onToggleKitchenStatus,
  deliverySettings,
  onSaveDeliverySettings,
  orders,
  menu,
  onUpdateOrderStatus,
  onAddDish,
  onUpdateDish,
  onDeleteDish,
  onClearMealMenu,
  onRestoreMealMenu,
  onNavigate,
}: AdminShellProps) {
  const isManager = portalRole === 'manager';
  const portalName = isManager ? 'Manager Portal' : 'Founder Portal';
  const founderBypassManagerPasscode = isManager && isBootstrappedOwner;

  const [activeTab, setActiveTab] = useState<'cook' | 'admin' | 'delivery' | 'sales'>(initialTab);
  const [authError, setAuthError] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState<PortalLinkDef['id'] | null>(null);
  const [linksOpen, setLinksOpen] = useState<boolean>(!isManager);
  const [staffOpen, setStaffOpen] = useState(false);
  const [passcodePanelOpen, setPasscodePanelOpen] = useState(false);

  // Server-backed separate portal passcode status
  const [passcodeStatusLoaded, setPasscodeStatusLoaded] = useState(false);
  const [passcodeConfigured, setPasscodeConfigured] = useState(true);
  const [passcodeEnvControlled, setPasscodeEnvControlled] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [confirmPasscodeInput, setConfirmPasscodeInput] = useState('');
  const [passcodeError, setPasscodeError] = useState<string | null>(null);
  const [passcodeBusy, setPasscodeBusy] = useState(false);

  // Change passcode form state (inside unlocked portal)
  const [changeTargetPortal, setChangeTargetPortal] = useState<'manager' | 'founder'>(portalRole);
  const [currentCode, setCurrentCode] = useState('');
  const [newCode, setNewCode] = useState('');
  const [confirmNewCode, setConfirmNewCode] = useState('');
  const [changeMsg, setChangeMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [changingPasscode, setChangingPasscode] = useState(false);

  // Team Access state (Founder only)
  const [newStaffUid, setNewStaffUid] = useState('');
  const [newStaffRole, setNewStaffRole] = useState<'manager' | 'kitchen' | 'owner'>('manager');
  const [savingStaff, setSavingStaff] = useState(false);

  useEffect(() => {
    if (founderBypassManagerPasscode) {
      setPasscodeStatusLoaded(true);
      setPasscodeError(null);
      return;
    }
    let active = true;
    setPasscodeStatusLoaded(false);
    setPasscodeError(null);
    fetch(`/api/portal-auth/status?portal=${portalRole}`, {
      cache: 'no-store',
      headers: portalToken ? { Authorization: `Bearer ${portalToken}` } : undefined,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            configured?: boolean;
            envControlled?: boolean;
            authenticated?: boolean;
          } | null
        ) => {
          if (!active || !data) return;
          setPasscodeConfigured(Boolean(data.configured));
          setPasscodeEnvControlled(Boolean(data.envControlled));
          if (portalToken && !data.authenticated) {
            onSetPortalToken(null);
          }
        }
      )
      .catch(() => {
        // Ignore transient network errors
      })
      .finally(() => {
        if (active) setPasscodeStatusLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [founderBypassManagerPasscode, portalRole, portalToken, onSetPortalToken]);

  useEffect(() => {
    if (!currentUser || !isAdminUser) return;
    if (!founderBypassManagerPasscode && !portalToken) return;

    const timer = window.setTimeout(() => {
      const todayKey = getIstDateKey();
      const snapshot = buildDailySalesSnapshot(orders, todayKey, 'date');
      fetch('/api/reports/daily-sales/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ snapshot }),
      }).catch(() => {
        // Ignore transient sync errors
      });
    }, 1500);

    return () => {
      window.clearTimeout(timer);
    };
  }, [currentUser, isAdminUser, founderBypassManagerPasscode, portalToken, orders]);

  const handleCopyPortalLink = (link: PortalLinkDef) => {
    const url = typeof window !== 'undefined' ? `${window.location.origin}${link.path}` : link.path;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(url).catch(() => {});
    }
    setCopiedLink(link.id);
    window.setTimeout(() => setCopiedLink(null), 2000);
  };

  const handleSetupPasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasscodeError(null);
    const trimmed = passcodeInput.trim();
    if (trimmed.length < 4) {
      setPasscodeError('Passcode must be at least 4 characters.');
      return;
    }
    if (trimmed !== confirmPasscodeInput.trim()) {
      setPasscodeError('Passcodes do not match. Please enter the same passcode twice.');
      return;
    }
    setPasscodeBusy(true);
    try {
      const res = await fetch('/api/portal-auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ portal: portalRole, passcode: trimmed }),
      });
      const data = (await res.json().catch(() => ({}))) as { token?: string; error?: string };
      if (!res.ok || !data.token) {
        throw new Error(data.error || 'Could not save passcode.');
      }
      setPasscodeConfigured(true);
      setPasscodeInput('');
      setConfirmPasscodeInput('');
      onSetPortalToken(data.token);
    } catch (err) {
      setPasscodeError(err instanceof Error ? err.message : 'Unable to set passcode.');
    } finally {
      setPasscodeBusy(false);
    }
  };

  const handleUnlockPasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasscodeError(null);
    const trimmed = passcodeInput.trim();
    if (!trimmed) {
      setPasscodeError(`Enter the ${portalName} passcode.`);
      return;
    }
    setPasscodeBusy(true);
    try {
      const res = await fetch('/api/portal-auth/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ portal: portalRole, passcode: trimmed }),
      });
      const data = (await res.json().catch(() => ({}))) as { token?: string; error?: string };
      if (!res.ok || !data.token) {
        throw new Error(data.error || 'Incorrect passcode.');
      }
      setPasscodeInput('');
      onSetPortalToken(data.token);
    } catch (err) {
      setPasscodeError(err instanceof Error ? err.message : 'Incorrect passcode.');
    } finally {
      setPasscodeBusy(false);
    }
  };

  const handleChangePasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    setChangeMsg(null);
    if (!portalToken) {
      setChangeMsg({ type: 'err', text: 'Please unlock the portal first.' });
      return;
    }
    const cleanNew = newCode.trim();
    if (cleanNew.length < 4) {
      setChangeMsg({ type: 'err', text: 'New passcode must be at least 4 characters.' });
      return;
    }
    if (cleanNew !== confirmNewCode.trim()) {
      setChangeMsg({ type: 'err', text: 'New passcodes do not match.' });
      return;
    }
    setChangingPasscode(true);
    try {
      const res = await fetch('/api/portal-auth/change', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${portalToken}`,
        },
        body: JSON.stringify({
          targetPortal: isManager ? 'manager' : changeTargetPortal,
          currentPasscode: currentCode.trim(),
          newPasscode: cleanNew,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        updated?: boolean;
        token?: string;
        error?: string;
      };
      if (!res.ok || !data.updated) {
        throw new Error(data.error || 'Failed to update passcode.');
      }
      if (data.token) {
        onSetPortalToken(data.token);
      }
      setCurrentCode('');
      setNewCode('');
      setConfirmNewCode('');
      const updatedLabel =
        (isManager ? 'manager' : changeTargetPortal) === 'founder'
          ? 'Founder Portal'
          : 'Manager Portal';
      setChangeMsg({
        type: 'ok',
        text: `${updatedLabel} passcode updated successfully.`,
      });
    } catch (err) {
      setChangeMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to change passcode.',
      });
    } finally {
      setChangingPasscode(false);
    }
  };

  if (!authReady) {
    return (
      <div className="pb-12">
        <div className="max-w-md mx-auto bg-surface-container-lowest border border-outline-variant rounded-2xl p-8 text-center text-sm text-on-surface-variant">
          Verifying portal access...
        </div>
      </div>
    );
  }

  // Layer 1: Authorized Google Sign-In Gate (protects Firestore rules)
  if (!currentUser || !isAdminUser) {
    return (
      <div className="pb-12">
        <header className="bg-surface-container-lowest border border-outline-variant rounded-2xl px-4 py-3.5 mb-6 flex items-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('menu')}
            aria-label="Back to Flourish Kitchen"
            className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-full bg-surface-container-low text-on-surface hover:bg-primary-container transition-colors shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" aria-hidden="true" />
          </button>
          <div className="flex flex-col">
            <h1 className="font-display text-2xl font-bold text-on-surface leading-tight">
              {portalName}
            </h1>
            <p className="text-xs sm:text-sm text-on-surface-variant">
              Flourish Kitchen ·{' '}
              {isManager
                ? 'Office Menu Editor & Live Kitchen Orders'
                : 'Founder Console, Auto-Print & Daily Menu'}
            </p>
          </div>
        </header>

        <section className="max-w-md mx-auto bg-surface-container-lowest border border-outline-variant rounded-2xl p-6 sm:p-8 flex flex-col items-center text-center gap-5">
          <div className="w-14 h-14 rounded-full bg-primary-container text-primary flex items-center justify-center">
            <Lock className="w-6 h-6" aria-hidden="true" />
          </div>

          {!currentUser ? (
            <>
              <div className="flex flex-col gap-1">
                <h2 className="font-headline text-xl font-bold text-on-surface">
                  {portalName} Sign-In Required
                </h2>
                <p className="text-xs sm:text-sm text-on-surface-variant">
                  {isManager
                    ? 'Sign in with your authorized office manager Google account, then enter your Manager Portal passcode.'
                    : 'Sign in with the founder Google account, then enter your Founder Portal passcode.'}
                </p>
              </div>

              {authError && (
                <p role="alert" className="text-xs font-medium text-error">
                  {authError}
                </p>
              )}

              <button
                type="button"
                onClick={async () => {
                  setAuthError(null);
                  try {
                    await onSignIn();
                  } catch (err) {
                    setAuthError(err instanceof Error ? err.message : 'Sign-in cancelled.');
                  }
                }}
                className="w-full min-h-[46px] rounded-full bg-primary text-on-primary font-label text-sm font-semibold hover:bg-success transition-colors cursor-pointer"
              >
                Sign in with Google
              </button>
            </>
          ) : (
            <>
              <div className="flex flex-col gap-1.5">
                <h2 className="font-headline text-xl font-bold text-on-surface">
                  Authorization Needed
                </h2>
                <p className="text-xs sm:text-sm text-on-surface-variant">
                  Signed in as <strong>{currentUser.email}</strong>. Share this ID in{' '}
                  <strong>Founder Portal → Team Access</strong> to grant{' '}
                  {isManager ? 'Manager' : 'Founder / Staff'} access:
                </p>
                <div className="bg-surface-container-low rounded-xl px-3 py-2 font-mono text-xs text-on-surface break-all select-all">
                  {currentUser.uid}
                </div>
              </div>
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-full border border-outline-variant text-xs font-semibold text-on-surface hover:border-primary cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Switch Google Account</span>
              </button>
            </>
          )}
        </section>
      </div>
    );
  }

  // Layer 2: Role-specific Changeable Passcode Gate (bypassed for verified Founder opening Manager Portal)
  if (!founderBypassManagerPasscode && (!passcodeStatusLoaded || !portalToken)) {
    return (
      <div className="pb-12">
        <header className="bg-surface-container-lowest border border-outline-variant rounded-2xl px-4 py-3.5 mb-6 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('menu')}
              aria-label="Back to Flourish Kitchen"
              className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-full bg-surface-container-low text-on-surface hover:bg-primary-container transition-colors shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-5 h-5" aria-hidden="true" />
            </button>
            <div className="flex flex-col">
              <h1 className="font-display text-2xl font-bold text-on-surface leading-tight">
                {portalName}
              </h1>
              <p className="text-xs sm:text-sm text-on-surface-variant">
                Flourish Kitchen · Verified as {currentUser.email}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-full bg-surface-container-low text-on-surface-variant hover:text-on-surface font-label text-xs font-semibold cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </header>

        {!passcodeStatusLoaded ? (
          <div className="max-w-md mx-auto bg-surface-container-lowest border border-outline-variant rounded-2xl p-8 text-center text-sm text-on-surface-variant">
            Checking {portalName} passcode status...
          </div>
        ) : !passcodeConfigured ? (
          <section className="max-w-md mx-auto bg-surface-container-lowest border border-outline-variant rounded-2xl p-6 sm:p-8 flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-full bg-primary-container text-primary flex items-center justify-center shrink-0">
                <KeyRound className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="flex flex-col">
                <h2 className="font-headline text-lg font-bold text-on-surface">
                  Create {portalName} Passcode
                </h2>
                <p className="text-xs text-on-surface-variant">
                  First-time setup · Must be different from the{' '}
                  {isManager ? 'Founder Portal' : 'Manager Portal'} passcode.
                </p>
              </div>
            </div>

            <form onSubmit={handleSetupPasscode} className="flex flex-col gap-3">
              <label className="flex flex-col gap-1 text-xs font-semibold text-on-surface">
                <span>New {portalName} Passcode (4+ characters)</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={passcodeInput}
                  onChange={(e) => setPasscodeInput(e.target.value)}
                  placeholder={`Enter ${portalName} passcode`}
                  className="rounded-xl bg-surface-container-low border border-outline-variant px-3.5 py-2.5 text-sm text-on-surface focus:border-primary focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1 text-xs font-semibold text-on-surface">
                <span>Confirm Passcode</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={confirmPasscodeInput}
                  onChange={(e) => setConfirmPasscodeInput(e.target.value)}
                  placeholder="Re-enter passcode"
                  className="rounded-xl bg-surface-container-low border border-outline-variant px-3.5 py-2.5 text-sm text-on-surface focus:border-primary focus:outline-none"
                />
              </label>

              {passcodeError && (
                <p role="alert" className="text-xs font-medium text-error">
                  {passcodeError}
                </p>
              )}

              <button
                type="submit"
                disabled={passcodeBusy}
                className="w-full min-h-[46px] rounded-full bg-primary text-on-primary font-label text-sm font-semibold hover:bg-success transition-colors cursor-pointer disabled:opacity-60"
              >
                {passcodeBusy ? 'Saving...' : `Save & Open ${portalName}`}
              </button>
            </form>
          </section>
        ) : (
          <section className="max-w-md mx-auto bg-surface-container-lowest border border-outline-variant rounded-2xl p-6 sm:p-8 flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-full bg-primary-container text-primary flex items-center justify-center shrink-0">
                <Lock className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="flex flex-col">
                <h2 className="font-headline text-lg font-bold text-on-surface">
                  Unlock {portalName}
                </h2>
                <p className="text-xs text-on-surface-variant">
                  Enter the dedicated {portalName} passcode to continue. You can change this passcode anytime inside.
                </p>
              </div>
            </div>

            <form onSubmit={handleUnlockPasscode} className="flex flex-col gap-3">
              <label className="flex flex-col gap-1 text-xs font-semibold text-on-surface">
                <span>{portalName} Passcode</span>
                <input
                  type="password"
                  autoComplete="current-password"
                  value={passcodeInput}
                  onChange={(e) => setPasscodeInput(e.target.value)}
                  placeholder={`Enter ${portalName} passcode`}
                  className="rounded-xl bg-surface-container-low border border-outline-variant px-3.5 py-2.5 text-sm text-on-surface focus:border-primary focus:outline-none"
                />
              </label>

              {passcodeError && (
                <p role="alert" className="text-xs font-medium text-error">
                  {passcodeError}
                </p>
              )}

              <button
                type="submit"
                disabled={passcodeBusy}
                className="w-full min-h-[46px] rounded-full bg-primary text-on-primary font-label text-sm font-semibold hover:bg-success transition-colors cursor-pointer disabled:opacity-60"
              >
                {passcodeBusy ? 'Verifying...' : `Unlock ${portalName}`}
              </button>
            </form>
          </section>
        )}
      </div>
    );
  }

  return (
    <div className="pb-12">
      {/* Management Header */}
      <header className="bg-surface-container-lowest border border-outline-variant rounded-2xl px-4 py-3.5 mb-5 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => onNavigate('menu')}
            aria-label="Back to Flourish Kitchen storefront"
            className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-full bg-surface-container-low text-on-surface hover:bg-primary-container transition-colors shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" aria-hidden="true" />
          </button>
          <div className="flex flex-col min-w-0">
            <h1 className="font-display text-2xl font-bold text-on-surface leading-tight">
              {activeTab === 'cook'
                ? 'Kitchen Orders'
                : activeTab === 'delivery'
                  ? 'Delivery Charges'
                  : activeTab === 'sales'
                    ? 'Sales Reports'
                    : 'Daily Menu Editor'}
            </h1>
            <p className="text-xs sm:text-sm text-on-surface-variant">
              Flourish Kitchen · {portalName}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={() => setLinksOpen((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-full font-label text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              linksOpen
                ? 'bg-primary text-on-primary'
                : 'bg-surface-container-low text-on-surface hover:bg-primary-container'
            }`}
          >
            <Globe className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Website Links (4)</span>
          </button>

          {(!founderBypassManagerPasscode || portalToken) && (
            <button
              type="button"
              onClick={() => {
                setChangeMsg(null);
                setPasscodePanelOpen((prev) => !prev);
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-full font-label text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                passcodePanelOpen
                  ? 'bg-primary text-on-primary'
                  : 'bg-surface-container-low text-on-surface hover:bg-primary-container'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Change Passcode</span>
            </button>
          )}

          {isBootstrappedOwner && (
            <button
              type="button"
              onClick={() => setStaffOpen((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-full font-label text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                staffOpen
                  ? 'bg-primary text-on-primary'
                  : 'bg-surface-container-low text-on-surface hover:bg-primary-container'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Team Access</span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleKitchenStatus}
            className="px-3.5 py-2 min-h-[38px] rounded-full bg-primary-container text-on-primary-container font-label text-xs font-semibold hover:opacity-90 transition-opacity whitespace-nowrap cursor-pointer"
          >
            Status: {kitchenStatus}
          </button>

          {!founderBypassManagerPasscode && (
            <button
              type="button"
              onClick={() => onSetPortalToken(null)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-full bg-surface-container-low text-on-surface-variant hover:text-on-surface font-label text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Lock</span>
            </button>
          )}

          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-full bg-surface-container-low text-on-surface-variant hover:text-on-surface font-label text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </div>
      </header>

      {/* Website Links Panel */}
      {linksOpen && (
        <section
          aria-label="Flourish Kitchen website links"
          className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-4 mb-5 flex flex-col gap-3"
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h2 className="font-title text-sm font-semibold text-on-surface">
              Portal Website Links
            </h2>
            <span className="text-xs text-on-surface-variant">
              Copy or open each dedicated website link
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {ALL_PORTAL_LINKS.map((link) => {
              const fullUrl =
                typeof window !== 'undefined'
                  ? `${window.location.origin}${link.path}`
                  : link.path;
              const isCopied = copiedLink === link.id;
              return (
                <div
                  key={link.id}
                  className="bg-surface-container-low border border-outline-variant rounded-xl p-3 flex flex-col justify-between gap-2.5"
                >
                  <div className="flex flex-col gap-0.5 min-w-0">
                    <span className="font-label text-xs font-bold text-on-surface truncate">
                      {link.label}
                    </span>
                    <span className="text-[11px] text-on-surface-variant truncate">
                      {link.subtitle}
                    </span>
                    <span className="font-mono text-[11px] text-primary truncate">
                      {fullUrl}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleCopyPortalLink(link)}
                      className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-full bg-surface-container-lowest border border-outline-variant text-on-surface hover:border-primary font-label text-xs font-semibold cursor-pointer"
                    >
                      {isCopied ? (
                        <Check className="w-3 h-3 text-primary" aria-hidden="true" />
                      ) : (
                        <Copy className="w-3 h-3" aria-hidden="true" />
                      )}
                      <span>{isCopied ? 'Copied!' : 'Copy'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate(link.screen)}
                      className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-full bg-primary text-on-primary hover:bg-success font-label text-xs font-semibold cursor-pointer"
                    >
                      <span>Open</span>
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Change Passcode Panel */}
      {passcodePanelOpen && (
        <section
          aria-label="Change portal passcode"
          className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-4 mb-5 flex flex-col gap-3"
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h2 className="font-title text-sm font-semibold text-on-surface">
              Change Portal Passcode
            </h2>
            <span className="text-xs text-on-surface-variant">
              Manager Portal and Founder Portal always keep separate passcodes
            </span>
          </div>

          {passcodeEnvControlled && (isManager || changeTargetPortal === portalRole) ? (
            <p className="text-xs text-on-surface-variant">
              This portal&apos;s passcode is currently set via Secrets (
              <code className="font-mono">
                {portalRole === 'manager' ? 'MANAGER_PASSCODE' : 'FOUNDER_PASSCODE'}
              </code>
              ). Update or clear that secret in Settings → Secrets to change it here.
            </p>
          ) : (
            <form
              onSubmit={handleChangePasscode}
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 items-end"
            >
              {!isManager && (
                <label className="flex flex-col gap-1 text-xs font-semibold text-on-surface">
                  <span>Portal to Update</span>
                  <select
                    value={changeTargetPortal}
                    onChange={(e) =>
                      setChangeTargetPortal(e.target.value as 'manager' | 'founder')
                    }
                    className="rounded-xl bg-surface-container-low border border-outline-variant px-3 py-2 text-xs text-on-surface focus:border-primary focus:outline-none"
                  >
                    <option value="founder">Founder Portal</option>
                    <option value="manager">Manager Portal</option>
                  </select>
                </label>
              )}

              <label className="flex flex-col gap-1 text-xs font-semibold text-on-surface">
                <span>Current {portalName} Passcode</span>
                <input
                  type="password"
                  autoComplete="current-password"
                  value={currentCode}
                  onChange={(e) => setCurrentCode(e.target.value)}
                  placeholder="Current passcode"
                  className="rounded-xl bg-surface-container-low border border-outline-variant px-3 py-2 text-xs text-on-surface focus:border-primary focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1 text-xs font-semibold text-on-surface">
                <span>New Passcode (4+ chars)</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={newCode}
                  onChange={(e) => setNewCode(e.target.value)}
                  placeholder="New passcode"
                  className="rounded-xl bg-surface-container-low border border-outline-variant px-3 py-2 text-xs text-on-surface focus:border-primary focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1 text-xs font-semibold text-on-surface">
                <span>Confirm New Passcode</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={confirmNewCode}
                  onChange={(e) => setConfirmNewCode(e.target.value)}
                  placeholder="Confirm new passcode"
                  className="rounded-xl bg-surface-container-low border border-outline-variant px-3 py-2 text-xs text-on-surface focus:border-primary focus:outline-none"
                />
              </label>

              <div className="sm:col-span-2 lg:col-span-4 flex items-center justify-between gap-3 flex-wrap pt-1">
                {changeMsg ? (
                  <p
                    role="status"
                    className={`text-xs font-semibold ${
                      changeMsg.type === 'ok' ? 'text-success' : 'text-error'
                    }`}
                  >
                    {changeMsg.text}
                  </p>
                ) : (
                  <span className="text-xs text-on-surface-variant">
                    Changeable anytime without affecting customer orders.
                  </span>
                )}
                <button
                  type="submit"
                  disabled={changingPasscode}
                  className="px-5 py-2 rounded-full bg-primary text-on-primary font-label text-xs font-semibold hover:bg-success transition-colors cursor-pointer disabled:opacity-60"
                >
                  {changingPasscode ? 'Updating...' : 'Update Passcode'}
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {isBootstrappedOwner && staffOpen && (
        <section className="bg-surface-container-lowest border border-outline-variant rounded-2xl p-4 mb-5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h2 className="font-title text-sm font-semibold text-on-surface">
              Authorized Team Members (Manager Portal &amp; Kitchen Display)
            </h2>
            <span className="text-xs text-on-surface-variant">
              Founder ({currentUser.email}) always has access
            </span>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newStaffUid.trim()) return;
              setSavingStaff(true);
              try {
                await onGrantStaff(newStaffUid.trim(), newStaffRole);
                setNewStaffUid('');
              } finally {
                setSavingStaff(false);
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-[1fr_160px_auto] gap-2"
          >
            <input
              type="text"
              value={newStaffUid}
              onChange={(e) => setNewStaffUid(e.target.value)}
              placeholder="Paste staff Google User ID (from their sign-in screen)"
              className="rounded-xl bg-surface-container-low border border-outline-variant px-3 py-2 font-mono text-xs text-on-surface focus:border-primary focus:outline-none"
            />
            <select
              value={newStaffRole}
              onChange={(e) =>
                setNewStaffRole(e.target.value as 'manager' | 'kitchen' | 'owner')
              }
              className="rounded-xl bg-surface-container-low border border-outline-variant px-3 py-2 text-xs text-on-surface focus:border-primary focus:outline-none"
            >
              <option value="manager">Manager Portal</option>
              <option value="kitchen">Kitchen Ready Board</option>
              <option value="owner">Co-Founder</option>
            </select>
            <button
              type="submit"
              disabled={savingStaff}
              className="px-4 py-2 rounded-full bg-primary text-on-primary font-label text-xs font-semibold hover:bg-success transition-colors cursor-pointer disabled:opacity-60"
            >
              {savingStaff ? 'Adding...' : 'Grant Access'}
            </button>
          </form>

          {staffRecords.length > 0 && (
            <div className="flex flex-col gap-1.5 pt-1">
              {staffRecords.map((staff) => (
                <div
                  key={staff.uid}
                  className="flex items-center justify-between gap-2 bg-surface-container-low rounded-xl px-3 py-2 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-semibold uppercase text-primary shrink-0">
                      {staff.role}
                    </span>
                    <span className="font-mono text-on-surface truncate">{staff.uid}</span>
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove ${staff.uid}`}
                    onClick={() => onRevokeStaff(staff.uid)}
                    className="text-error hover:opacity-80 p-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Tabs: Kitchen Orders vs Menu vs Delivery vs Sales Report */}
      <div
        role="tablist"
        aria-label={isManager ? 'Manager Portal sections' : 'Founder Portal sections'}
        className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 bg-surface-container-low p-1.5 rounded-xl mb-6"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'sales'}
          onClick={() => setActiveTab('sales')}
          className={`inline-flex items-center justify-center gap-1.5 py-2.5 px-2 min-h-[44px] rounded-lg font-label text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
            activeTab === 'sales'
              ? 'bg-primary text-on-primary shadow-sm'
              : 'text-on-surface-variant hover:bg-surface-container-lowest hover:text-on-surface'
          }`}
        >
          <BarChart3 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="truncate">Sales Report</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'cook'}
          onClick={() => setActiveTab('cook')}
          className={`inline-flex items-center justify-center gap-1.5 py-2.5 px-2 min-h-[44px] rounded-lg font-label text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
            activeTab === 'cook'
              ? 'bg-primary text-on-primary shadow-sm'
              : 'text-on-surface-variant hover:bg-surface-container-lowest hover:text-on-surface'
          }`}
        >
          <ChefHat className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="truncate">
            Orders ({orders.filter((o) => o.status !== 'ready').length})
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'admin'}
          onClick={() => setActiveTab('admin')}
          className={`inline-flex items-center justify-center gap-1.5 py-2.5 px-2 min-h-[44px] rounded-lg font-label text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
            activeTab === 'admin'
              ? 'bg-primary text-on-primary shadow-sm'
              : 'text-on-surface-variant hover:bg-surface-container-lowest hover:text-on-surface'
          }`}
        >
          <SlidersHorizontal className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="truncate">Menu</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'delivery'}
          onClick={() => setActiveTab('delivery')}
          className={`inline-flex items-center justify-center gap-1.5 py-2.5 px-2 min-h-[44px] rounded-lg font-label text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
            activeTab === 'delivery'
              ? 'bg-primary text-on-primary shadow-sm'
              : 'text-on-surface-variant hover:bg-surface-container-lowest hover:text-on-surface'
          }`}
        >
          <Bike className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="truncate">Delivery</span>
        </button>
      </div>

      {activeTab === 'cook' ? (
        <KitchenCookView
          orders={orders}
          onUpdateOrderStatus={onUpdateOrderStatus}
          onNavigate={onNavigate}
        />
      ) : activeTab === 'sales' ? (
        <AdminSalesReportView orders={orders} />
      ) : activeTab === 'delivery' ? (
        <AdminDeliveryEditorView
          deliverySettings={deliverySettings}
          onSaveDeliverySettings={onSaveDeliverySettings}
        />
      ) : (
        <AdminMenuEditorView
          menu={menu}
          hasCloudMenu={hasCloudMenu}
          onSeedCloudMenu={onSeedCloudMenu}
          onAddDish={onAddDish}
          onUpdateDish={onUpdateDish}
          onDeleteDish={onDeleteDish}
          onClearMealMenu={onClearMealMenu}
          onRestoreMealMenu={onRestoreMealMenu}
        />
      )}
    </div>
  );
}
