import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  buildOrderReadySms,
  buildOrderStartedMessage,
  getDeliveryFee,
  getInitialState,
  getIstDateKey,
  getIstMinutesOfDay,
  getItemPrice,
  getOrderReadyStatusText,
  INITIAL_MENU,
  isMealOrderingOpen,
  isValidBankUtr,
  normalizePhoneForSms,
} from './src/data/initialData.ts';
import {
  buildDailySalesSnapshot,
  formatDailySalesReportText,
  formatReadableDateKey,
  parseEmailList,
  parsePhoneList,
  type DailySalesChannelResult,
  type DailySalesReportConfigResponse,
  type DailySalesSendResult,
  type DailySalesSnapshot,
} from './src/utils/dailySalesReport.ts';
import type {
  KitchenState,
  KitchenStatus,
  MealTime,
  MenuItem,
  Order,
  OrderStatus,
  OrderType,
  PaymentStatus,
  SmsNotificationInfo,
} from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, 'data');
const STATE_FILE = path.join(DATA_DIR, 'kitchen-state-v9.json');
const PORTAL_AUTH_FILE = path.join(DATA_DIR, 'portal-auth.json');
const QUEUED_DISPATCH_FILE = path.join(DATA_DIR, 'queued-dispatch.json');
const DAILY_SALES_FILE = path.join(DATA_DIR, 'daily-sales-report.json');

const DAILY_REPORT_SEND_MINUTES_IST = 21 * 60 + 35; // 9:35 PM IST
const DAILY_REPORT_SEND_LABEL = '9:35 PM IST';
const DEFAULT_DAILY_REPORT_EMAILS = (() => {
  const fromEnv = parseEmailList(process.env.DAILY_REPORT_EMAIL);
  return fromEnv.length > 0 ? fromEnv : ['chefsonam@flourishfoods.in'];
})();
const DEFAULT_DAILY_REPORT_PHONES = parsePhoneList(process.env.DAILY_REPORT_PHONE);

interface DailySalesStore {
  recipientEmails: string[];
  recipientPhones: string[];
  autoEnabled: boolean;
  lastSentDateIst?: string;
  lastSentAt?: string;
  lastResult?: DailySalesSendResult;
  autoAttemptsDateIst?: string;
  autoAttemptsCount?: number;
  latestSnapshot?: DailySalesSnapshot;
}

function loadDailySalesStore(): DailySalesStore {
  try {
    if (fs.existsSync(DAILY_SALES_FILE)) {
      const raw = fs.readFileSync(DAILY_SALES_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<DailySalesStore>;
      if (parsed && typeof parsed === 'object') {
        const hasEmails = Array.isArray(parsed.recipientEmails);
        const hasPhones = Array.isArray(parsed.recipientPhones);
        const emails = hasEmails ? parseEmailList(parsed.recipientEmails) : [];
        const phones = hasPhones ? parsePhoneList(parsed.recipientPhones) : [];
        const bothEmpty = emails.length === 0 && phones.length === 0;
        return {
          recipientEmails: bothEmpty
            ? DEFAULT_DAILY_REPORT_EMAILS
            : hasEmails
              ? emails
              : DEFAULT_DAILY_REPORT_EMAILS,
          recipientPhones: bothEmpty
            ? DEFAULT_DAILY_REPORT_PHONES
            : hasPhones
              ? phones
              : DEFAULT_DAILY_REPORT_PHONES,
          autoEnabled: typeof parsed.autoEnabled === 'boolean' ? parsed.autoEnabled : true,
          lastSentDateIst:
            typeof parsed.lastSentDateIst === 'string' ? parsed.lastSentDateIst : undefined,
          lastSentAt: typeof parsed.lastSentAt === 'string' ? parsed.lastSentAt : undefined,
          lastResult: parsed.lastResult,
          autoAttemptsDateIst:
            typeof parsed.autoAttemptsDateIst === 'string' ? parsed.autoAttemptsDateIst : undefined,
          autoAttemptsCount:
            typeof parsed.autoAttemptsCount === 'number' ? parsed.autoAttemptsCount : 0,
          latestSnapshot: parsed.latestSnapshot,
        };
      }
    }
  } catch (err) {
    console.warn('Could not read daily sales report store:', err);
  }
  return {
    recipientEmails: [...DEFAULT_DAILY_REPORT_EMAILS],
    recipientPhones: [...DEFAULT_DAILY_REPORT_PHONES],
    autoEnabled: true,
    autoAttemptsCount: 0,
  };
}

function saveDailySalesStore(store: DailySalesStore): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(DAILY_SALES_FILE, JSON.stringify(store, null, 2), 'utf-8');
  } catch (err) {
    console.warn('Failed to persist daily sales report store:', err);
  }
}

function safeNonNegNumber(val: unknown): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(Math.round(n * 100) / 100, 100_000_000);
}

function sanitizeDailySalesSnapshot(raw: unknown): DailySalesSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const dateKey = typeof obj.dateKey === 'string' ? obj.dateKey.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;

  const sanitizeBucket = (src: unknown) => {
    const b = src && typeof src === 'object' ? (src as Record<string, unknown>) : {};
    return {
      count: Math.round(safeNonNegNumber(b.count)),
      amount: safeNonNegNumber(b.amount),
    };
  };

  const rawByMode =
    obj.byMode && typeof obj.byMode === 'object' ? (obj.byMode as Record<string, unknown>) : {};
  const rawByMeal =
    obj.byMeal && typeof obj.byMeal === 'object' ? (obj.byMeal as Record<string, unknown>) : {};
  const rawDishes = Array.isArray(obj.topDishes) ? obj.topDishes : [];

  const topDishes = rawDishes
    .slice(0, 50)
    .map((d) => {
      const item = d && typeof d === 'object' ? (d as Record<string, unknown>) : {};
      const name = typeof item.name === 'string' ? item.name.trim().slice(0, 100) : '';
      if (!name) return null;
      return {
        name,
        qty: Math.round(safeNonNegNumber(item.qty)),
        revenue: safeNonNegNumber(item.revenue),
      };
    })
    .filter((entry): entry is { name: string; qty: number; revenue: number } => entry !== null);

  const rawPeriod = obj.periodType;
  const periodType =
    rawPeriod === 'date' || rawPeriod === 'week' || rawPeriod === 'month' || rawPeriod === 'all'
      ? rawPeriod
      : undefined;
  const readableDate =
    typeof obj.readableDate === 'string' && obj.readableDate.trim()
      ? obj.readableDate.trim().slice(0, 80)
      : formatReadableDateKey(dateKey);

  return {
    dateKey,
    readableDate,
    periodType,
    totalReceived: safeNonNegNumber(obj.totalReceived),
    totalSubtotal: safeNonNegNumber(obj.totalSubtotal),
    totalDeliveryFees: safeNonNegNumber(obj.totalDeliveryFees),
    totalOrders: Math.round(safeNonNegNumber(obj.totalOrders)),
    paidOrdersCount: Math.round(safeNonNegNumber(obj.paidOrdersCount)),
    avgOrderValue: safeNonNegNumber(obj.avgOrderValue),
    readyCount: Math.round(safeNonNegNumber(obj.readyCount)),
    preparingCount: Math.round(safeNonNegNumber(obj.preparingCount)),
    queuedCount: Math.round(safeNonNegNumber(obj.queuedCount)),
    grossAllAmount: safeNonNegNumber(obj.grossAllAmount),
    byMode: {
      delivery: sanitizeBucket(rawByMode.delivery),
      self_pickup: sanitizeBucket(rawByMode.self_pickup),
      dine_in: sanitizeBucket(rawByMode.dine_in),
    },
    byMeal: {
      breakfast: sanitizeBucket(rawByMeal.breakfast),
      lunch: sanitizeBucket(rawByMeal.lunch),
      dinner: sanitizeBucket(rawByMeal.dinner),
      extras: sanitizeBucket(rawByMeal.extras),
    },
    topDishes,
    updatedAt: new Date().toISOString(),
  };
}

const dailySalesStore: DailySalesStore = loadDailySalesStore();
let dailyReportSending = false;

interface QueuedDispatchEntry {
  id: string;
  customerName: string;
  customerEmail?: string;
  phone: string;
  orderType: OrderType;
  mealSlot: 'breakfast' | 'lunch' | 'dinner';
  createdAt: string;
  dispatched: boolean;
  dispatchedAt?: string;
  smsNotification?: SmsNotificationInfo;
}

function loadQueuedDispatchStore(): QueuedDispatchEntry[] {
  try {
    if (fs.existsSync(QUEUED_DISPATCH_FILE)) {
      const raw = fs.readFileSync(QUEUED_DISPATCH_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed as QueuedDispatchEntry[];
      }
    }
  } catch (err) {
    console.warn('Could not read queued dispatch store:', err);
  }
  return [];
}

function saveQueuedDispatchStore(entries: QueuedDispatchEntry[]): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(QUEUED_DISPATCH_FILE, JSON.stringify(entries.slice(-200), null, 2), 'utf-8');
  } catch (err) {
    console.warn('Failed to persist queued dispatch store:', err);
  }
}

const queuedDispatchStore: QueuedDispatchEntry[] = loadQueuedDispatchStore();
const queuedDispatchingIds = new Set<string>();

type PortalRole = 'manager' | 'founder';

interface StoredPasscodeRecord {
  salt: string;
  hash: string;
  updatedAt: string;
}

interface PortalAuthStore {
  manager?: StoredPasscodeRecord;
  founder?: StoredPasscodeRecord;
}

function loadPortalAuthStore(): PortalAuthStore {
  try {
    if (fs.existsSync(PORTAL_AUTH_FILE)) {
      const raw = fs.readFileSync(PORTAL_AUTH_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as PortalAuthStore;
      if (parsed && typeof parsed === 'object') {
        return parsed;
      }
    }
  } catch (err) {
    console.warn('Could not read portal auth store, initializing empty:', err);
  }
  return {};
}

function savePortalAuthStore(store: PortalAuthStore): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(PORTAL_AUTH_FILE, JSON.stringify(store, null, 2), 'utf-8');
  } catch (err) {
    console.warn('Failed to persist portal auth store:', err);
  }
}

const portalAuthStore: PortalAuthStore = loadPortalAuthStore();
const PORTAL_TOKEN_SECRET =
  process.env.PORTAL_TOKEN_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

function hashPasscode(passcode: string): StoredPasscodeRecord {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return { salt, hash, updatedAt: new Date().toISOString() };
}

function timingSafeCompareString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyPasscodeHash(passcode: string, record: StoredPasscodeRecord): boolean {
  const derived = crypto.scryptSync(passcode, record.salt, 64);
  const expected = Buffer.from(record.hash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function getEnvPasscode(portal: PortalRole): string {
  return portal === 'manager'
    ? process.env.MANAGER_PASSCODE?.trim() || ''
    : process.env.FOUNDER_PASSCODE?.trim() || '';
}

function isPortalPasscodeConfigured(portal: PortalRole): boolean {
  return Boolean(getEnvPasscode(portal) || portalAuthStore[portal]);
}

function verifyPortalPasscode(portal: PortalRole, candidate: string): boolean {
  const envCode = getEnvPasscode(portal);
  if (envCode) {
    return timingSafeCompareString(candidate, envCode);
  }
  const stored = portalAuthStore[portal];
  if (!stored) return false;
  return verifyPasscodeHash(candidate, stored);
}

function matchesOtherPortalPasscode(targetPortal: PortalRole, candidate: string): boolean {
  const otherPortal: PortalRole = targetPortal === 'manager' ? 'founder' : 'manager';
  if (!isPortalPasscodeConfigured(otherPortal)) return false;
  return verifyPortalPasscode(otherPortal, candidate);
}

function signPortalToken(portal: PortalRole): string {
  const payload = Buffer.from(
    JSON.stringify({ portal, exp: Date.now() + 12 * 60 * 60 * 1000 }),
    'utf8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', PORTAL_TOKEN_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifyPortalToken(token: string, expectedPortal?: PortalRole): PortalRole | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  const expectedSig = crypto
    .createHmac('sha256', PORTAL_TOKEN_SECRET)
    .update(payloadB64)
    .digest('base64url');
  const sigBuf = Buffer.from(sigB64, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      portal?: string;
      exp?: number;
    };
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    if (parsed.portal !== 'manager' && parsed.portal !== 'founder') return null;
    if (expectedPortal && parsed.portal !== expectedPortal) return null;
    return parsed.portal;
  } catch {
    return null;
  }
}

function extractBearerToken(req: express.Request): string {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return '';
  return header.slice('Bearer '.length).trim();
}

function loadState(): KitchenState {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as KitchenState;
      if (parsed && parsed.menu && Array.isArray(parsed.orders)) {
        return parsed;
      }
    }
  } catch (err) {
    console.warn('Could not read persisted kitchen state, resetting to defaults:', err);
  }
  const initial = getInitialState();
  saveState(initial);
  return initial;
}

function saveState(state: KitchenState): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf-8');
  } catch (err) {
    console.warn('Failed to persist kitchen state:', err);
  }
}

let state: KitchenState = loadState();

function isValidMeal(meal: string): meal is MealTime {
  return meal === 'breakfast' || meal === 'lunch' || meal === 'dinner' || meal === 'extras';
}

function isValidOrderType(orderType: string): orderType is OrderType {
  return orderType === 'dine_in' || orderType === 'delivery' || orderType === 'self_pickup';
}

function getNextOrderId(): string {
  let maxNum = 1048;
  for (const order of state.orders) {
    const match = order.id.match(/^FK-(\d+)$/);
    if (match) {
      const num = parseInt(match[1], 10);
      if (num > maxNum) maxNum = num;
    }
  }
  return `FK-${maxNum + 1}`;
}

function buildAuthoritativeOrderItems(
  rawItems: Array<{
    id?: string;
    name?: string;
    qty?: number;
    unitPrice?: number;
    customizable?: boolean;
  }>,
  flourName: string
) {
  const allMenuItems = Object.values(INITIAL_MENU).flat();
  const byId = new Map(allMenuItems.map((m) => [m.id, m]));
  const items: Order['items'] = [];

  for (const entry of rawItems) {
    const id = String(entry?.id ?? '').trim();
    const qty = Math.max(0, Math.floor(Number(entry?.qty ?? 0)));
    if (!id || qty <= 0) continue;

    const defaultDish = byId.get(id);
    const customPrice = Math.round(Number(entry?.unitPrice ?? 0));
    const unitPrice =
      customPrice > 0
        ? customPrice
        : defaultDish
          ? getItemPrice(defaultDish, flourName)
          : 0;
    if (unitPrice <= 0) continue;

    const name = String(entry?.name || defaultDish?.name || '').trim();
    if (!name) continue;

    const customizable = Boolean(
      entry?.customizable !== undefined ? entry.customizable : defaultDish?.customizable
    );

    items.push({
      id,
      name,
      qty,
      unitPrice,
      lineTotal: unitPrice * qty,
      customizable,
      flourName: customizable ? flourName : 'Standard',
    });
  }
  return items;
}

async function startServer() {
  const app = express();
  app.use(express.json());

  app.get('/api/state', (_req, res) => {
    res.json(state);
  });

  app.get('/api/portal-auth/status', (req, res) => {
    const portalRaw = String(req.query.portal ?? '').toLowerCase();
    const portal: PortalRole | null =
      portalRaw === 'manager' || portalRaw === 'founder' ? portalRaw : null;
    if (!portal) {
      res.status(400).json({ error: 'Valid portal parameter (manager or founder) is required.' });
      return;
    }
    const token = extractBearerToken(req);
    const verifiedRole = token ? verifyPortalToken(token, portal) : null;
    res.json({
      portal,
      configured: isPortalPasscodeConfigured(portal),
      envControlled: Boolean(getEnvPasscode(portal)),
      authenticated: verifiedRole === portal,
    });
  });

  app.post('/api/portal-auth/setup', (req, res) => {
    const portalRaw = String(req.body?.portal ?? '').toLowerCase();
    const portal: PortalRole | null =
      portalRaw === 'manager' || portalRaw === 'founder' ? portalRaw : null;
    const passcode = String(req.body?.passcode ?? '').trim();

    if (!portal) {
      res.status(400).json({ error: 'Valid portal (manager or founder) is required.' });
      return;
    }
    if (passcode.length < 4 || passcode.length > 64) {
      res.status(400).json({ error: 'Passcode must be between 4 and 64 characters.' });
      return;
    }
    if (isPortalPasscodeConfigured(portal)) {
      res.status(409).json({
        error: 'A passcode is already set for this portal. Enter it to unlock or change it inside.',
      });
      return;
    }
    if (matchesOtherPortalPasscode(portal, passcode)) {
      res.status(400).json({
        error: 'Manager Portal and Founder Portal must have different passcodes.',
      });
      return;
    }

    portalAuthStore[portal] = hashPasscode(passcode);
    savePortalAuthStore(portalAuthStore);

    res.status(201).json({
      token: signPortalToken(portal),
      configured: true,
    });
  });

  app.post('/api/portal-auth/unlock', (req, res) => {
    const portalRaw = String(req.body?.portal ?? '').toLowerCase();
    const portal: PortalRole | null =
      portalRaw === 'manager' || portalRaw === 'founder' ? portalRaw : null;
    const passcode = String(req.body?.passcode ?? '').trim();

    if (!portal || !passcode) {
      res.status(400).json({ error: 'Portal and passcode are required.' });
      return;
    }
    if (!isPortalPasscodeConfigured(portal)) {
      res.status(400).json({ error: 'No passcode has been set yet. Create one first.' });
      return;
    }
    if (!verifyPortalPasscode(portal, passcode)) {
      res.status(401).json({ error: 'Incorrect passcode. Please try again.' });
      return;
    }

    res.json({
      token: signPortalToken(portal),
      configured: true,
    });
  });

  app.post('/api/portal-auth/change', (req, res) => {
    const token = extractBearerToken(req);
    const actorPortal = token ? verifyPortalToken(token) : null;
    if (!actorPortal) {
      res.status(401).json({ error: 'Please unlock the portal first before changing a passcode.' });
      return;
    }

    const targetRaw = String(req.body?.targetPortal ?? actorPortal).toLowerCase();
    const targetPortal: PortalRole | null =
      targetRaw === 'manager' || targetRaw === 'founder' ? targetRaw : null;
    if (!targetPortal) {
      res.status(400).json({ error: 'Valid target portal is required.' });
      return;
    }
    if (actorPortal !== 'founder' && actorPortal !== targetPortal) {
      res.status(403).json({ error: 'Manager Portal can only change the Manager Portal passcode.' });
      return;
    }
    if (getEnvPasscode(targetPortal)) {
      res.status(409).json({
        error: `This passcode is set via environment Secrets (${
          targetPortal === 'manager' ? 'MANAGER_PASSCODE' : 'FOUNDER_PASSCODE'
        }). Update it in Settings -> Secrets.`,
      });
      return;
    }

    const currentPasscode = String(req.body?.currentPasscode ?? '').trim();
    const newPasscode = String(req.body?.newPasscode ?? '').trim();

    if (!verifyPortalPasscode(actorPortal, currentPasscode)) {
      res.status(401).json({
        error: `Current ${actorPortal === 'founder' ? 'Founder Portal' : 'Manager Portal'} passcode is incorrect.`,
      });
      return;
    }
    if (newPasscode.length < 4 || newPasscode.length > 64) {
      res.status(400).json({ error: 'New passcode must be between 4 and 64 characters.' });
      return;
    }
    if (matchesOtherPortalPasscode(targetPortal, newPasscode)) {
      res.status(400).json({
        error: 'Manager Portal and Founder Portal must have different passcodes.',
      });
      return;
    }

    portalAuthStore[targetPortal] = hashPasscode(newPasscode);
    savePortalAuthStore(portalAuthStore);

    res.json({
      updated: true,
      targetPortal,
      token: actorPortal === targetPortal ? signPortalToken(targetPortal) : undefined,
    });
  });

  app.patch('/api/kitchen-status', (req, res) => {
    const requested = req.body?.kitchenStatus as KitchenStatus | undefined;
    if (requested === 'Open Now' || requested === 'Taking Pre-orders') {
      state.kitchenStatus = requested;
    } else {
      state.kitchenStatus = state.kitchenStatus === 'Open Now' ? 'Taking Pre-orders' : 'Open Now';
    }
    saveState(state);
    res.json({ kitchenStatus: state.kitchenStatus });
  });

  app.post('/api/menu/:meal', (req, res) => {
    const { meal } = req.params;
    if (!isValidMeal(meal)) {
      res.status(400).json({ error: 'Invalid meal time' });
      return;
    }

    const name = String(req.body?.name ?? '').trim();
    const price = Number(req.body?.price);
    const desc =
      String(req.body?.desc ?? '').trim() ||
      'Freshly prepared homestyle dish made to order in Chef Sonam’s kitchen.';
    const customizable = Boolean(req.body?.customizable ?? false);

    if (!name || !Number.isFinite(price) || price <= 0) {
      res.status(400).json({ error: 'Valid dish name and positive price are required' });
      return;
    }

    const roundedPrice = Math.round(price);
    const basePrice = customizable ? Math.max(0, roundedPrice - 15) : roundedPrice;

    const newItem: MenuItem = {
      id: `custom-${Date.now()}`,
      meal,
      name,
      basePrice,
      price: roundedPrice,
      desc,
      image: '',
      customizable,
      isFlourPriced: false,
      available: true,
    };

    state.menu[meal].unshift(newItem);
    saveState(state);
    res.status(201).json({ item: newItem, menu: state.menu });
  });

  app.patch('/api/menu/:meal/:id', (req, res) => {
    const { meal, id } = req.params;
    if (!isValidMeal(meal)) {
      res.status(400).json({ error: 'Invalid meal time' });
      return;
    }

    const item = state.menu[meal].find((d) => d.id === id);
    if (!item) {
      res.status(404).json({ error: 'Dish not found' });
      return;
    }

    if (typeof req.body?.available === 'boolean') {
      item.available = req.body.available;
    }

    if (req.body?.price !== undefined) {
      const parsed = Math.round(Number(req.body.price));
      if (Number.isFinite(parsed) && parsed > 0) {
        item.price = parsed;
        if (item.customizable && !item.isFlourPriced) {
          item.basePrice = Math.max(0, parsed - 15);
        } else if (!item.customizable) {
          item.basePrice = parsed;
        }
      }
    }

    if (typeof req.body?.name === 'string' && req.body.name.trim()) {
      item.name = req.body.name.trim();
    }

    saveState(state);
    res.json({ item, menu: state.menu });
  });

  app.delete('/api/menu/:meal/:id', (req, res) => {
    const { meal, id } = req.params;
    if (!isValidMeal(meal)) {
      res.status(400).json({ error: 'Invalid meal time' });
      return;
    }
    state.menu[meal] = state.menu[meal].filter((d) => d.id !== id);
    saveState(state);
    res.json({ menu: state.menu });
  });

  app.delete('/api/menu/:meal', (req, res) => {
    const { meal } = req.params;
    if (!isValidMeal(meal)) {
      res.status(400).json({ error: 'Invalid meal time' });
      return;
    }
    state.menu[meal] = [];
    saveState(state);
    res.json({ menu: state.menu });
  });

  app.post('/api/menu/:meal/restore', (req, res) => {
    const { meal } = req.params;
    if (!isValidMeal(meal)) {
      res.status(400).json({ error: 'Invalid meal time' });
      return;
    }
    state.menu[meal] = structuredClone(INITIAL_MENU[meal]);
    saveState(state);
    res.json({ menu: state.menu });
  });

  app.get('/api/payments/config', (_req, res) => {
    const keyId = process.env.RAZORPAY_KEY_ID?.trim() || '';
    const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim() || '';
    const gatewayAvailable = Boolean(keyId && keySecret);
    res.json({
      gatewayAvailable,
      razorpayKeyId: gatewayAvailable ? keyId : undefined,
    });
  });

  app.post('/api/payments/razorpay/order', async (req, res) => {
    const keyId = process.env.RAZORPAY_KEY_ID?.trim() || '';
    const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim() || '';
    if (!keyId || !keySecret) {
      res.status(503).json({
        error: 'Automatic payment gateway is not configured. Please add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in Secrets.',
      });
      return;
    }

    const orderTypeRaw = String(req.body?.orderType ?? 'delivery');
    const orderType: OrderType = isValidOrderType(orderTypeRaw) ? orderTypeRaw : 'delivery';
    const flourName = String(req.body?.flourName ?? 'Khapli').trim() || 'Khapli';
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    const items = buildAuthoritativeOrderItems(rawItems, flourName);

    if (items.length === 0) {
      res.status(400).json({ error: 'Valid menu items are required.' });
      return;
    }

    const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
    const rawDeliveryFee = Number(req.body?.deliveryFee);
    const deliveryFee = getDeliveryFee(
      orderType,
      Number.isFinite(rawDeliveryFee) && rawDeliveryFee >= 0 && rawDeliveryFee <= 500
        ? rawDeliveryFee
        : undefined
    );
    const total = subtotal + deliveryFee;
    const amountPaise = Math.round(total * 100);

    try {
      const authHeader = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`;
      const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          Authorization: authHeader,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: amountPaise,
          currency: 'INR',
          receipt: `fk_${Date.now()}`,
        }),
      });
      const rzpData = (await rzpRes.json()) as { id?: string; error?: { description?: string } };
      if (!rzpRes.ok || !rzpData.id) {
        res.status(502).json({
          error: rzpData.error?.description || 'Failed to initiate payment order.',
        });
        return;
      }
      res.json({
        razorpayOrderId: rzpData.id,
        amountPaise,
        currency: 'INR',
        keyId,
        total,
      });
    } catch {
      res.status(502).json({ error: 'Unable to reach Razorpay payment gateway.' });
    }
  });

  app.post('/api/payments/razorpay/verify', async (req, res) => {
    const keyId = process.env.RAZORPAY_KEY_ID?.trim() || '';
    const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim() || '';
    if (!keyId || !keySecret) {
      res.status(503).json({ error: 'Payment gateway not configured.' });
      return;
    }

    const razorpayOrderId = String(req.body?.razorpay_order_id ?? '').trim();
    const razorpayPaymentId = String(req.body?.razorpay_payment_id ?? '').trim();
    const razorpaySignature = String(req.body?.razorpay_signature ?? '').trim();

    if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
      res.status(400).json({ error: 'Missing payment verification details.' });
      return;
    }

    const expectedSig = crypto
      .createHmac('sha256', keySecret)
      .update(`${razorpayOrderId}|${razorpayPaymentId}`)
      .digest('hex');

    const sigMatches =
      expectedSig.length === razorpaySignature.length &&
      crypto.timingSafeEqual(Buffer.from(expectedSig), Buffer.from(razorpaySignature));

    if (!sigMatches) {
      res.status(400).json({ error: 'Payment signature verification failed. Order not placed.' });
      return;
    }

    const orderTypeRaw = String(req.body?.orderType ?? 'delivery');
    const orderType: OrderType = isValidOrderType(orderTypeRaw) ? orderTypeRaw : 'delivery';
    const flourName = String(req.body?.flourName ?? 'Khapli').trim() || 'Khapli';
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    const items = buildAuthoritativeOrderItems(rawItems, flourName);

    if (items.length === 0) {
      res.status(400).json({ error: 'Valid cart items are required.' });
      return;
    }

    const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
    const rawDeliveryFee = Number(req.body?.deliveryFee);
    const deliveryFee = getDeliveryFee(
      orderType,
      Number.isFinite(rawDeliveryFee) && rawDeliveryFee >= 0 && rawDeliveryFee <= 500
        ? rawDeliveryFee
        : undefined
    );
    const total = subtotal + deliveryFee;
    const expectedPaise = Math.round(total * 100);

    try {
      const authHeader = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`;
      const payRes = await fetch(
        `https://api.razorpay.com/v1/payments/${encodeURIComponent(razorpayPaymentId)}`,
        { headers: { Authorization: authHeader } }
      );
      const payData = (await payRes.json()) as {
        status?: string;
        amount?: number;
        order_id?: string;
        acquirer_data?: { rrn?: string };
      };
      if (
        !payRes.ok ||
        payData.order_id !== razorpayOrderId ||
        payData.amount !== expectedPaise ||
        (payData.status !== 'captured' && payData.status !== 'authorized')
      ) {
        res.status(400).json({
          error: 'Exact payment has not been captured by the bank yet. Order not placed.',
        });
        return;
      }

      const verifiedRef = payData.acquirer_data?.rrn || razorpayPaymentId;
      res.json({
        verified: true,
        utr: verifiedRef,
        paymentStatus: 'received',
        items,
        subtotal,
        deliveryFee,
        total,
      });
    } catch {
      res.status(502).json({ error: 'Could not verify payment with Razorpay.' });
    }
  });

  app.post('/api/orders', (req, res) => {
    const keyId = process.env.RAZORPAY_KEY_ID?.trim() || '';
    const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim() || '';
    if (keyId && keySecret) {
      res.status(403).json({
        error: 'Automatic payment verification is active. Orders are placed only after Razorpay confirms payment.',
      });
      return;
    }

    const customerName = String(req.body?.customerName ?? '').trim();
    const phone = String(req.body?.phone ?? '').trim();
    const orderTypeRaw = String(req.body?.orderType ?? 'delivery');
    const orderType: OrderType = isValidOrderType(orderTypeRaw) ? orderTypeRaw : 'delivery';
    const address = String(req.body?.address ?? '').trim();
    const notes = String(req.body?.notes ?? '').trim();
    const utr = String(req.body?.utr ?? '').replace(/\s+/g, '').trim();
    const paidAmount = Number(req.body?.paidAmount);
    const flourName = String(req.body?.flourName ?? 'Khapli').trim() || 'Khapli';
    const mealSlotRaw = String(req.body?.mealSlot ?? 'lunch');
    const mealSlot: MealTime = isValidMeal(mealSlotRaw) ? mealSlotRaw : 'lunch';
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    const items = buildAuthoritativeOrderItems(rawItems, flourName);
    const cleanedPhone = phone.replace(/\D/g, '');

    if (!customerName || cleanedPhone.length < 10 || items.length === 0) {
      res.status(400).json({
        error: 'Valid customer name, 10-digit phone number, and cart items are required.',
      });
      return;
    }
    if (orderType === 'delivery' && !address) {
      res.status(400).json({ error: 'Delivery address is required for Delivery orders.' });
      return;
    }

    const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
    const rawDeliveryFee = Number(req.body?.deliveryFee);
    const deliveryFee = getDeliveryFee(
      orderType,
      Number.isFinite(rawDeliveryFee) && rawDeliveryFee >= 0 && rawDeliveryFee <= 500
        ? rawDeliveryFee
        : undefined
    );
    const total = subtotal + deliveryFee;

    if (total <= 0 || !Number.isFinite(paidAmount) || paidAmount !== total) {
      res.status(400).json({
        error: `Payment of exact ₹${total} is required before placing the order.`,
      });
      return;
    }

    if (!isValidBankUtr(utr)) {
      res.status(400).json({
        error: 'Please enter a valid 12-digit UTR number from your UPI payment receipt.',
      });
      return;
    }

    if (state.orders.some((existing) => existing.utr === utr)) {
      res.status(409).json({
        error: 'This UTR number has already been used. Please complete a new UPI payment and enter its UTR.',
      });
      return;
    }

    const now = new Date().toISOString();
    const newOrder: Order = {
      id: getNextOrderId(),
      customerName,
      phone,
      orderType,
      address:
        address ||
        (orderType === 'dine_in'
          ? 'Dine-In at Flourish Kitchen'
          : 'Self Pickup at Flourish Kitchen'),
      notes,
      utr,
      paymentStatus: 'received',
      flourName,
      mealSlot,
      items,
      subtotal,
      deliveryFee,
      total,
      status: 'preparing',
      createdAt: now,
      updatedAt: now,
    };

    state.orders.unshift(newOrder);
    saveState(state);
    res.status(201).json({ order: newOrder, orders: state.orders });
  });

  function buildClassicEmailHtml(subject: string, message: string, order?: Order): string {
    const itemsHtml = order?.items
      ? order.items
          .map(
            (it) => `
        <tr>
          <td style="padding: 10px 16px; border-bottom: 1px solid #edf2f7; font-size: 14px; color: #2d3748;">
            ${it.qty}× ${it.name} ${it.customizable ? `(${it.flourName} Atta)` : ''}
          </td>
          <td style="padding: 10px 16px; border-bottom: 1px solid #edf2f7; font-size: 14px; color: #2d3748; text-align: right; font-family: monospace;">
            ₹${it.lineTotal}
          </td>
        </tr>`
          )
          .join('')
      : '';

    const totalHtml = order
      ? `
        <table style="width: 100%; border-collapse: collapse; margin-top: 20px; background: #fdfbf7; border-radius: 12px; overflow: hidden; border: 1px solid #e2e8f0;">
          <tr>
            <th colspan="2" style="padding: 12px 16px; background: #2E5E2E; color: #ffffff; font-size: 13px; text-transform: uppercase; letter-spacing: 1px; text-align: left;">Order Summary · #${order.id}</th>
          </tr>
          ${itemsHtml}
          <tr>
            <td style="padding: 14px 16px; font-weight: bold; font-size: 15px; color: #1a202c; border-top: 2px solid #cbd5e0;">Total Amount Payable</td>
            <td style="padding: 14px 16px; font-weight: bold; font-size: 16px; color: #2E5E2E; text-align: right; font-family: monospace; border-top: 2px solid #cbd5e0;">₹${order.total}</td>
          </tr>
        </table>
      `
      : '';

    return `
      <!DOCTYPE html>
      <html lang="en">
      <head>
        <meta charset="UTF-8">
        <title>${subject}</title>
      </head>
      <body style="margin: 0; padding: 0; background-color: #f7faf7; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
        <div style="max-width: 600px; margin: 40px auto; background: #ffffff; border-radius: 20px; overflow: hidden; border: 1px solid #e2e8f0; box-shadow: 0 8px 24px rgba(0,0,0,0.06);">
          <!-- Header -->
          <div style="background-color: #2E5E2E; color: #ffffff; padding: 32px; text-align: center;">
            <h1 style="margin: 0; font-family: Georgia, serif; font-size: 24px; font-weight: normal; letter-spacing: 0.5px;">Flourish Kitchen</h1>
            <p style="margin: 8px 0 0 0; font-size: 12px; letter-spacing: 2px; text-transform: uppercase; opacity: 0.85;">by Chef Sonam · 100% Pure Veg &amp; Fresh</p>
          </div>
          <!-- Body -->
          <div style="padding: 36px; color: #2d3748; line-height: 1.6;">
            <h2 style="margin-top: 0; font-size: 19px; color: #1a202c; font-weight: 600; font-family: Georgia, serif;">${subject}</h2>
            <p style="font-size: 15px; white-space: pre-line; margin-bottom: 24px; color: #4a5568;">${message}</p>
            ${totalHtml}
            <div style="margin-top: 36px; padding-top: 24px; border-top: 1px solid #edf2f7; text-align: center; font-size: 12px; color: #718096;">
              <p style="margin: 0;">Thank you for choosing Flourish Kitchen.</p>
              <p style="margin: 4px 0 0 0;">Stone-ground fresh daily with traditional homestyle purity.</p>
            </div>
          </div>
        </div>
      </body>
      </html>
    `;
  }

  async function sendOrderEmailViaResend(
    toEmail: string,
    subject: string,
    message: string,
    order?: Order
  ): Promise<SmsNotificationInfo | null> {
    const resendKey = process.env.RESEND_API_KEY?.trim() || '';
    const emailFrom =
      process.env.EMAIL_FROM?.trim() || 'Flourish Kitchen <onboarding@resend.dev>';
    const cleanTo = toEmail.trim();
    if (!resendKey || !cleanTo || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanTo)) {
      return null;
    }
    try {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: emailFrom,
          to: [cleanTo],
          subject,
          text: message,
          html: buildClassicEmailHtml(subject, message, order),
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as { message?: string };
      if (!resp.ok) {
        return {
          status: 'failed',
          to: `Email ${cleanTo}`,
          message,
          error: data.message || 'Resend failed to deliver email.',
        };
      }
      return {
        status: 'sent',
        to: `Email ${cleanTo}`,
        message,
        sentAt: new Date().toISOString(),
      };
    } catch {
      return {
        status: 'failed',
        to: `Email ${cleanTo}`,
        message,
        error: 'Network error while reaching Resend email API.',
      };
    }
  }

  async function sendOrderWhatsAppMessage(
    order: Order,
    message: string,
    kind: 'started' | 'ready' | 'update' = 'update'
  ): Promise<SmsNotificationInfo | null> {
    const { e164 } = normalizePhoneForSms(order.phone || '');
    const waDigits = e164.replace(/\D/g, '');

    const greenInstanceId = process.env.GREEN_API_INSTANCE_ID?.trim() || '';
    const greenToken = process.env.GREEN_API_TOKEN?.trim() || '';
    const greenApiUrlRaw = (process.env.GREEN_API_URL?.trim() || 'https://api.green-api.com').replace(
      /\/+$/,
      ''
    );

    if (greenInstanceId && greenToken) {
      if (!waDigits) {
        return {
          status: 'failed',
          to: 'WhatsApp missing',
          message,
          error: 'Customer phone number is missing.',
        };
      }
      try {
        const resp = await fetch(
          `${greenApiUrlRaw}/waInstance${encodeURIComponent(greenInstanceId)}/sendMessage/${encodeURIComponent(greenToken)}`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              chatId: `${waDigits}@c.us`,
              message,
            }),
          }
        );
        const data = (await resp.json().catch(() => ({}))) as {
          idMessage?: string;
          message?: string;
          error?: string;
        };
        if (!resp.ok || !data.idMessage) {
          return {
            status: 'failed',
            to: `WhatsApp ${e164}`,
            message,
            error:
              resp.status === 466
                ? 'Green API free-plan monthly/chat quota reached (HTTP 466). Upgrade your Green API plan or review allowed chats in console.green-api.com.'
                : data.message ||
                  data.error ||
                  `Green API failed to send WhatsApp message (HTTP ${resp.status}).`,
          };
        }
        return {
          status: 'sent',
          to: `WhatsApp ${e164}`,
          message,
          sentAt: new Date().toISOString(),
        };
      } catch {
        return {
          status: 'failed',
          to: `WhatsApp ${e164}`,
          message,
          error: 'Network error while reaching Green API.',
        };
      }
    }

    const waToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim() || '';
    const waPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() || '';

    if (waToken && waPhoneId) {
      if (!waDigits) {
        return {
          status: 'failed',
          to: 'WhatsApp missing',
          message,
          error: 'Customer phone number is missing.',
        };
      }
      try {
        const resp = await fetch(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(waPhoneId)}/messages`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${waToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              messaging_product: 'whatsapp',
              to: waDigits,
              type: 'text',
              text: { body: message },
            }),
          }
        );
        const data = (await resp.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        if (!resp.ok) {
          return {
            status: 'failed',
            to: `WhatsApp ${e164}`,
            message,
            error: data.error?.message || 'WhatsApp Cloud API failed to send message.',
          };
        }
        return {
          status: 'sent',
          to: `WhatsApp ${e164}`,
          message,
          sentAt: new Date().toISOString(),
        };
      } catch {
        return {
          status: 'failed',
          to: `WhatsApp ${e164}`,
          message,
          error: 'Network error while reaching WhatsApp Cloud API.',
        };
      }
    }

    const twilioSid = process.env.TWILIO_ACCOUNT_SID?.trim() || '';
    const twilioToken = process.env.TWILIO_AUTH_TOKEN?.trim() || '';
    const twilioWaFrom = process.env.TWILIO_WHATSAPP_FROM?.trim() || '';
    const contentSidForKind =
      kind === 'ready'
        ? process.env.TWILIO_WHATSAPP_READY_CONTENT_SID?.trim() ||
          process.env.TWILIO_WHATSAPP_CONTENT_SID?.trim() ||
          ''
        : kind === 'started'
          ? process.env.TWILIO_WHATSAPP_STARTED_CONTENT_SID?.trim() ||
            process.env.TWILIO_WHATSAPP_CONTENT_SID?.trim() ||
            ''
          : process.env.TWILIO_WHATSAPP_CONTENT_SID?.trim() || '';

    if (twilioSid && twilioToken && twilioWaFrom) {
      if (!e164) {
        return {
          status: 'failed',
          provider: 'twilio',
          to: 'WhatsApp missing',
          message,
          error: 'Customer phone number is missing.',
        };
      }
      try {
        const auth = Buffer.from(`${twilioSid}:${twilioToken}`).toString('base64');
        const fromVal = twilioWaFrom.startsWith('whatsapp:')
          ? twilioWaFrom
          : `whatsapp:${twilioWaFrom}`;
        const params: Record<string, string> = {
          To: `whatsapp:${e164}`,
          From: fromVal,
        };
        if (contentSidForKind) {
          const shortStatus =
            kind === 'ready'
              ? getOrderReadyStatusText(order.orderType)
              : 'Our kitchen is now open and preparing your order';
          params.ContentSid = contentSidForKind;
          params.ContentVariables = JSON.stringify({
            '1': order.customerName || 'Customer',
            '2': order.id,
            '3': shortStatus,
            '4': 'Flourish Kitchen by Chef Sonam',
          });
        } else {
          params.Body = message;
        }
        const resp = await fetch(
          `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(twilioSid)}/Messages.json`,
          {
            method: 'POST',
            headers: {
              Authorization: `Basic ${auth}`,
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: new URLSearchParams(params),
          }
        );
        const data = (await resp.json().catch(() => ({}))) as {
          message?: string;
          code?: number;
        };
        if (!resp.ok) {
          const rawErr = data.message || 'Twilio WhatsApp failed to deliver message.';
          const isTemplateError =
            /contentsid|content sid|template/i.test(rawErr) || data.code === 63016;
          return {
            status: 'failed',
            provider: 'twilio',
            to: `WhatsApp ${e164}`,
            message,
            error: isTemplateError
              ? `Twilio needs a WhatsApp template (add TWILIO_WHATSAPP_CONTENT_SID in Secrets). Raw: ${rawErr}${data.code ? ` (code ${data.code})` : ''}`
              : data.code
                ? `${rawErr} (code ${data.code})`
                : rawErr,
          };
        }
        return {
          status: 'sent',
          provider: 'twilio',
          to: `WhatsApp ${e164}`,
          message,
          sentAt: new Date().toISOString(),
        };
      } catch {
        return {
          status: 'failed',
          provider: 'twilio',
          to: `WhatsApp ${e164}`,
          message,
          error: 'Network error while reaching Twilio WhatsApp.',
        };
      }
    }

    return null;
  }

  async function sendOrderNotificationMessage(
    order: Order,
    message: string,
    emailSubject?: string,
    kind: 'started' | 'ready' | 'update' = 'update'
  ): Promise<SmsNotificationInfo> {
    const cleanEmail = (order.customerEmail || '').trim();
    const hasValidEmail = Boolean(cleanEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail));
    const subject = emailSubject || `Flourish Kitchen: Order #${order.id} Update`;

    const [emailRes, waRes] = await Promise.all([
      hasValidEmail ? sendOrderEmailViaResend(cleanEmail, subject, message, order) : Promise.resolve(null),
      sendOrderWhatsAppMessage(order, message, kind),
    ]);

    if (emailRes?.status === 'sent' && waRes?.status === 'sent') {
      return {
        status: 'sent',
        to: 'Email+WA',
        message,
        sentAt: new Date().toISOString(),
      };
    }

    if (emailRes?.status === 'sent') {
      return {
        ...emailRes,
        error:
          waRes?.status === 'failed'
            ? `WhatsApp note: ${waRes.error || 'failed'}`.slice(0, 200)
            : undefined,
      };
    }

    if (waRes?.status === 'sent') {
      return {
        ...waRes,
        error:
          emailRes?.status === 'failed'
            ? `Email note: ${emailRes.error || 'failed'}`.slice(0, 200)
            : undefined,
      };
    }

    if (emailRes?.status === 'failed' && waRes?.status === 'failed') {
      return {
        status: 'failed',
        to: 'Email+WA',
        message,
        error: `Email: ${emailRes.error || 'failed'} | WhatsApp: ${waRes.error || 'failed'}`.slice(
          0,
          200
        ),
      };
    }

    if (waRes?.status === 'failed') {
      return waRes;
    }

    if (emailRes?.status === 'failed') {
      return emailRes;
    }

    if (!hasValidEmail) {
      return {
        status: 'failed',
        to: 'Email missing',
        message,
        error: 'No customer email saved on this order.',
      };
    }

    return {
      status: 'unconfigured',
      to: `Email ${cleanEmail}`,
      message,
    };
  }

  app.get('/api/orders/sms-status', (_req, res) => {
    const resendConfigured = Boolean(process.env.RESEND_API_KEY?.trim());
    const greenApiConfigured = Boolean(
      process.env.GREEN_API_INSTANCE_ID?.trim() && process.env.GREEN_API_TOKEN?.trim()
    );
    const waCloudConfigured = Boolean(
      process.env.WHATSAPP_ACCESS_TOKEN?.trim() && process.env.WHATSAPP_PHONE_NUMBER_ID?.trim()
    );
    const twilioWaConfigured = Boolean(
      process.env.TWILIO_ACCOUNT_SID?.trim() &&
        process.env.TWILIO_AUTH_TOKEN?.trim() &&
        process.env.TWILIO_WHATSAPP_FROM?.trim()
    );
    const whatsappConfigured = greenApiConfigured || waCloudConfigured || twilioWaConfigured;
    res.json({
      smsGatewayConfigured: resendConfigured || whatsappConfigured,
      emailConfigured: resendConfigured,
      whatsappConfigured,
      greenApiConfigured,
      provider:
        resendConfigured && whatsappConfigured
          ? 'email_and_whatsapp'
          : whatsappConfigured
            ? greenApiConfigured
              ? 'green_api'
              : waCloudConfigured
                ? 'whatsapp_cloud'
                : 'twilio_whatsapp'
            : resendConfigured
              ? 'resend_email'
              : null,
    });
  });

  app.get('/api/orders/whatsapp-check', async (_req, res) => {
    const greenInstanceId = process.env.GREEN_API_INSTANCE_ID?.trim() || '';
    const greenToken = process.env.GREEN_API_TOKEN?.trim() || '';
    const greenApiUrlRaw = (process.env.GREEN_API_URL?.trim() || 'https://api.green-api.com').replace(
      /\/+$/,
      ''
    );
    const greenApiConfigured = Boolean(greenInstanceId && greenToken);
    let greenApiState: string | undefined;
    if (greenApiConfigured) {
      try {
        const gResp = await fetch(
          `${greenApiUrlRaw}/waInstance${encodeURIComponent(greenInstanceId)}/getStateInstance/${encodeURIComponent(greenToken)}`
        );
        if (gResp.ok) {
          const gData = (await gResp.json().catch(() => ({}))) as { stateInstance?: string };
          greenApiState = gData.stateInstance || 'unknown';
        } else {
          greenApiState = `HTTP ${gResp.status}`;
        }
      } catch {
        greenApiState = 'network_error';
      }
    }

    const twilioSid = process.env.TWILIO_ACCOUNT_SID?.trim() || '';
    const twilioToken = process.env.TWILIO_AUTH_TOKEN?.trim() || '';
    const twilioWaFrom = process.env.TWILIO_WHATSAPP_FROM?.trim() || '';
    const isSandbox = twilioWaFrom.includes('14155238886');
    const sidStartsWithAC = twilioSid.startsWith('AC');
    const sidStartsWithSK = twilioSid.startsWith('SK');
    const fromStartsWithWhatsapp = twilioWaFrom.startsWith('whatsapp:');
    const fromHasPlus = twilioWaFrom.includes('+');
    const fromDigitLen = twilioWaFrom.replace(/\D/g, '').length;
    const hasContentSid = Boolean(process.env.TWILIO_WHATSAPP_CONTENT_SID?.trim());
    const hasStartedContentSid = Boolean(process.env.TWILIO_WHATSAPP_STARTED_CONTENT_SID?.trim());
    const hasReadyContentSid = Boolean(process.env.TWILIO_WHATSAPP_READY_CONTENT_SID?.trim());
    let templates: Array<{ sid: string; friendlyName: string; language: string }> = [];
    let templateLookupError: string | undefined;

    if (twilioSid && twilioToken) {
      try {
        const auth = Buffer.from(`${twilioSid}:${twilioToken}`).toString('base64');
        const resp = await fetch('https://content.twilio.com/v1/Content?PageSize=20', {
          headers: { Authorization: `Basic ${auth}` },
        });
        if (resp.ok) {
          const data = (await resp.json().catch(() => ({}))) as {
            contents?: Array<{ sid?: string; friendly_name?: string; language?: string }>;
          };
          templates = (data.contents || []).map((t) => ({
            sid: String(t.sid || ''),
            friendlyName: String(t.friendly_name || ''),
            language: String(t.language || ''),
          }));
        } else {
          const errBody = (await resp.json().catch(() => ({}))) as { message?: string; code?: number };
          templateLookupError = `HTTP ${resp.status}${errBody.code ? ` (${errBody.code})` : ''}${errBody.message ? `: ${errBody.message}` : ''}`;
        }
      } catch {
        templateLookupError = 'network_error';
      }
    }

    res.json({
      greenApiConfigured,
      greenApiHasCustomUrl: Boolean(process.env.GREEN_API_URL?.trim()),
      greenApiState,
      twilioConfigured: Boolean(twilioSid && twilioToken && twilioWaFrom),
      sidStartsWithAC,
      sidStartsWithSK,
      fromType: !twilioWaFrom ? 'missing' : isSandbox ? 'sandbox' : 'custom',
      fromStartsWithWhatsapp,
      fromHasPlus,
      fromDigitLen,
      hasContentSid,
      hasStartedContentSid,
      hasReadyContentSid,
      templateCount: templates.length,
      templates,
      templateLookupError,
    });
  });

  app.patch('/api/orders/:id/status', async (req, res) => {
    const { id } = req.params;
    const order = state.orders.find((o) => o.id === id);
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }

    const previousStatus = order.status;
    const requested = req.body?.status as OrderStatus | undefined;
    if (requested === 'queued' || requested === 'preparing' || requested === 'ready') {
      order.status = requested;
    } else {
      order.status = order.status === 'preparing' ? 'ready' : 'preparing';
    }
    order.updatedAt = new Date().toISOString();

    if (order.status === 'preparing' && previousStatus === 'queued') {
      order.smsNotification = await sendOrderNotificationMessage(
        order,
        buildOrderStartedMessage(order),
        `Flourish Kitchen: Order #${order.id} Started Preparing`,
        'started'
      );
    } else if (
      order.status === 'ready' &&
      (previousStatus !== 'ready' || order.smsNotification?.status !== 'sent')
    ) {
      order.smsNotification = await sendOrderNotificationMessage(
        order,
        buildOrderReadySms(order),
        `Flourish Kitchen: Order #${order.id} is Ready`,
        'ready'
      );
    }

    saveState(state);
    res.json({ order, orders: state.orders });
  });

  app.post('/api/orders/:id/notify-started', async (req, res) => {
    const { id } = req.params;
    const bodyPhone = String(req.body?.phone ?? '').trim();
    const bodyName = String(req.body?.customerName ?? '').trim();
    const bodyEmail = String(req.body?.customerEmail ?? '').trim();
    const bodyTypeRaw = String(req.body?.orderType ?? 'delivery');
    const bodyType: OrderType = isValidOrderType(bodyTypeRaw) ? bodyTypeRaw : 'delivery';

    const existingOrder = state.orders.find((o) => o.id === id);
    const targetOrder =
      existingOrder ||
      (bodyPhone || bodyEmail
        ? ({
            id,
            customerName: bodyName || 'Customer',
            customerEmail: bodyEmail || undefined,
            phone: bodyPhone,
            orderType: bodyType,
          } as Order)
        : null);

    if (!targetOrder) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }

    const queueEntry = queuedDispatchStore.find((entry) => entry.id === id);
    if (queueEntry?.dispatched && queueEntry.smsNotification?.status === 'sent') {
      res.json({ smsNotification: queueEntry.smsNotification });
      return;
    }

    const smsNotification = await sendOrderNotificationMessage(
      targetOrder,
      buildOrderStartedMessage(targetOrder),
      `Flourish Kitchen: Order #${targetOrder.id} Started Preparing`,
      'started'
    );
    if (existingOrder) {
      existingOrder.smsNotification = smsNotification;
      existingOrder.updatedAt = new Date().toISOString();
      saveState(state);
    }
    if (queueEntry) {
      queueEntry.dispatched = true;
      queueEntry.dispatchedAt = new Date().toISOString();
      queueEntry.smsNotification = smsNotification;
      saveQueuedDispatchStore(queuedDispatchStore);
    }
    res.json({ smsNotification });
  });

  app.post('/api/orders/queue-schedule', (req, res) => {
    const id = String(req.body?.id ?? '')
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 40);
    const customerName = String(req.body?.customerName ?? '')
      .trim()
      .slice(0, 100);
    const customerEmail = String(req.body?.customerEmail ?? '')
      .trim()
      .slice(0, 160);
    const phone = String(req.body?.phone ?? '')
      .replace(/[^0-9+\-\s]/g, '')
      .trim()
      .slice(0, 20);
    const orderTypeRaw = String(req.body?.orderType ?? 'delivery');
    const orderType: OrderType = isValidOrderType(orderTypeRaw) ? orderTypeRaw : 'delivery';
    const mealSlotRaw = String(req.body?.mealSlot ?? '');
    if (
      !id ||
      !customerName ||
      phone.replace(/\D/g, '').length < 10 ||
      (mealSlotRaw !== 'breakfast' && mealSlotRaw !== 'lunch' && mealSlotRaw !== 'dinner')
    ) {
      res.status(400).json({ error: 'Valid queued order details are required.' });
      return;
    }

    const existing = queuedDispatchStore.find((entry) => entry.id === id);
    if (!existing) {
      queuedDispatchStore.push({
        id,
        customerName,
        customerEmail: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)
          ? customerEmail
          : undefined,
        phone,
        orderType,
        mealSlot: mealSlotRaw,
        createdAt: new Date().toISOString(),
        dispatched: false,
      });
      saveQueuedDispatchStore(queuedDispatchStore);
    }
    res.status(201).json({ scheduled: true, id, mealSlot: mealSlotRaw });
  });

  app.get('/api/orders/queue-dispatch', (_req, res) => {
    res.json({
      items: queuedDispatchStore.map((entry) => ({
        id: entry.id,
        dispatched: entry.dispatched,
        dispatchedAt: entry.dispatchedAt,
        smsNotification: entry.smsNotification,
      })),
    });
  });

  app.post('/api/orders/:id/notify-ready', async (req, res) => {
    const { id } = req.params;
    const bodyPhone = String(req.body?.phone ?? '').trim();
    const bodyName = String(req.body?.customerName ?? '').trim();
    const bodyEmail = String(req.body?.customerEmail ?? '').trim();
    const bodyTypeRaw = String(req.body?.orderType ?? 'delivery');
    const bodyType: OrderType = isValidOrderType(bodyTypeRaw) ? bodyTypeRaw : 'delivery';

    const existingOrder = state.orders.find((o) => o.id === id);
    const targetOrder =
      existingOrder ||
      (bodyPhone || bodyEmail
        ? ({
            id,
            customerName: bodyName || 'Customer',
            customerEmail: bodyEmail || undefined,
            phone: bodyPhone,
            orderType: bodyType,
          } as Order)
        : null);

    if (!targetOrder) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }

    const smsNotification = await sendOrderNotificationMessage(
      targetOrder,
      buildOrderReadySms(targetOrder),
      `Flourish Kitchen: Order #${targetOrder.id} is Ready`,
      'ready'
    );
    if (existingOrder) {
      existingOrder.smsNotification = smsNotification;
      existingOrder.updatedAt = new Date().toISOString();
      saveState(state);
    }
    res.json({ smsNotification });
  });

  app.patch('/api/orders/:id/payment', (req, res) => {
    const { id } = req.params;
    const order = state.orders.find((o) => o.id === id);
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }

    const requested = req.body?.paymentStatus as PaymentStatus | undefined;
    if (requested === 'pending' || requested === 'received') {
      order.paymentStatus = requested;
    } else {
      order.paymentStatus = order.paymentStatus === 'pending' ? 'received' : 'pending';
    }
    order.updatedAt = new Date().toISOString();
    saveState(state);
    res.json({ order, orders: state.orders });
  });

  function buildDailySalesConfigResponse(): DailySalesReportConfigResponse {
    const todayKey = getIstDateKey();
    const hasSnapshotForToday = dailySalesStore.latestSnapshot?.dateKey === todayKey;
    return {
      recipientEmails: dailySalesStore.recipientEmails,
      recipientPhones: dailySalesStore.recipientPhones,
      autoEnabled: dailySalesStore.autoEnabled,
      sendTimeLabel: DAILY_REPORT_SEND_LABEL,
      sendMinutesIst: DAILY_REPORT_SEND_MINUTES_IST,
      lastSentDateIst: dailySalesStore.lastSentDateIst,
      lastSentAt: dailySalesStore.lastSentAt,
      lastResult: dailySalesStore.lastResult,
      hasSnapshotForToday,
      snapshotUpdatedAt: hasSnapshotForToday
        ? dailySalesStore.latestSnapshot?.updatedAt
        : undefined,
    };
  }

  async function dispatchDailySalesReport(
    snapshot: DailySalesSnapshot,
    options?: {
      recipientEmails?: string[];
      recipientPhones?: string[];
      markAutoSentDate?: boolean;
    }
  ): Promise<DailySalesSendResult> {
    const emailsToSend = options?.recipientEmails ?? dailySalesStore.recipientEmails;
    const phonesToSend = options?.recipientPhones ?? dailySalesStore.recipientPhones;
    const reportText = formatDailySalesReportText(snapshot);
    const subjectPrefix =
      snapshot.periodType === 'week'
        ? 'Weekly Sales Report'
        : snapshot.periodType === 'month'
          ? 'Monthly Sales Report'
          : snapshot.periodType === 'all'
            ? 'Sales Report Summary'
            : 'Daily Sales Report';
    const subject = `Flourish Kitchen ${subjectPrefix} · ${snapshot.readableDate}`;

    const emailTasks = emailsToSend.map(async (email): Promise<DailySalesChannelResult> => {
      const res = await sendOrderEmailViaResend(email, subject, reportText);
      if (!res) {
        return {
          target: email,
          status: 'unconfigured',
          error: 'Email service (Resend) is not configured.',
        };
      }
      return {
        target: email,
        status: res.status,
        error: res.error,
        sentAt: res.sentAt,
      };
    });

    const whatsappTasks = phonesToSend.map(async (phone): Promise<DailySalesChannelResult> => {
      const res = await sendOrderWhatsAppMessage(
        { id: `REPORT-${snapshot.dateKey}`, phone } as Order,
        reportText,
        'update'
      );
      if (!res) {
        return {
          target: phone,
          status: 'unconfigured',
          error: 'WhatsApp service is not configured.',
        };
      }
      return {
        target: phone,
        status: res.status,
        error: res.error,
        sentAt: res.sentAt,
      };
    });

    const [emails, whatsapps] = await Promise.all([
      Promise.all(emailTasks),
      Promise.all(whatsappTasks),
    ]);

    const allResults = [...emails, ...whatsapps];
    const sentCount = allResults.filter((r) => r.status === 'sent').length;
    const failedCount = allResults.filter((r) => r.status === 'failed').length;
    const unconfiguredCount = allResults.filter((r) => r.status === 'unconfigured').length;

    let summaryStatus: DailySalesSendResult['summaryStatus'] = 'unconfigured';
    if (allResults.length > 0 && unconfiguredCount === allResults.length) {
      summaryStatus = 'unconfigured';
    } else if (sentCount > 0 && failedCount === 0) {
      summaryStatus = 'sent';
    } else if (sentCount > 0 && failedCount > 0) {
      summaryStatus = 'partial';
    } else {
      summaryStatus = 'failed';
    }

    const result: DailySalesSendResult = {
      sentAt: new Date().toISOString(),
      dateKey: snapshot.dateKey,
      emails,
      whatsapps,
      summaryStatus,
    };

    dailySalesStore.lastResult = result;
    if (sentCount > 0 || options?.markAutoSentDate) {
      dailySalesStore.lastSentAt = result.sentAt;
    }
    if (options?.markAutoSentDate) {
      if (dailySalesStore.autoAttemptsDateIst !== snapshot.dateKey) {
        dailySalesStore.autoAttemptsDateIst = snapshot.dateKey;
        dailySalesStore.autoAttemptsCount = 1;
      } else {
        dailySalesStore.autoAttemptsCount = (dailySalesStore.autoAttemptsCount || 0) + 1;
      }
      if (
        summaryStatus === 'sent' ||
        summaryStatus === 'partial' ||
        summaryStatus === 'unconfigured' ||
        (dailySalesStore.autoAttemptsCount || 0) >= 3
      ) {
        dailySalesStore.lastSentDateIst = snapshot.dateKey;
      }
    }
    saveDailySalesStore(dailySalesStore);
    return result;
  }

  app.get('/api/reports/daily-sales/config', (_req, res) => {
    res.json(buildDailySalesConfigResponse());
  });

  app.post('/api/reports/daily-sales/config', (req, res) => {
    const rawEmails = req.body?.recipientEmails;
    const rawPhones = req.body?.recipientPhones;
    const autoEnabled = req.body?.autoEnabled;

    const nextEmails =
      rawEmails !== undefined ? parseEmailList(rawEmails) : dailySalesStore.recipientEmails;
    const nextPhones =
      rawPhones !== undefined ? parsePhoneList(rawPhones) : dailySalesStore.recipientPhones;

    if (nextEmails.length === 0 && nextPhones.length === 0) {
      res.status(400).json({
        error: 'Provide at least one valid email address or 10-digit WhatsApp number.',
      });
      return;
    }

    dailySalesStore.recipientEmails = nextEmails;
    dailySalesStore.recipientPhones = nextPhones;
    if (typeof autoEnabled === 'boolean') {
      dailySalesStore.autoEnabled = autoEnabled;
    }
    saveDailySalesStore(dailySalesStore);
    res.json(buildDailySalesConfigResponse());
  });

  app.post('/api/reports/daily-sales/sync', (req, res) => {
    const sanitized = sanitizeDailySalesSnapshot(req.body?.snapshot);
    if (!sanitized) {
      res.status(400).json({ error: 'Invalid daily sales snapshot payload.' });
      return;
    }
    dailySalesStore.latestSnapshot = sanitized;
    saveDailySalesStore(dailySalesStore);
    res.json({
      synced: true,
      dateKey: sanitized.dateKey,
      updatedAt: sanitized.updatedAt,
    });
  });

  app.post('/api/reports/daily-sales/send', async (req, res) => {
    if (dailyReportSending) {
      res.status(429).json({ error: 'A daily sales report dispatch is already in progress.' });
      return;
    }

    const customEmails =
      req.body?.recipientEmails !== undefined ? parseEmailList(req.body.recipientEmails) : undefined;
    const customPhones =
      req.body?.recipientPhones !== undefined ? parsePhoneList(req.body.recipientPhones) : undefined;

    const emails = customEmails ?? dailySalesStore.recipientEmails;
    const phones = customPhones ?? dailySalesStore.recipientPhones;

    if (emails.length === 0 && phones.length === 0) {
      res.status(400).json({
        error: 'Add at least one valid email address or WhatsApp number before sending.',
      });
      return;
    }

    const suppliedSnapshot = sanitizeDailySalesSnapshot(req.body?.snapshot);
    const todayKey = getIstDateKey();
    const snapshot =
      suppliedSnapshot ||
      (dailySalesStore.latestSnapshot?.dateKey === todayKey
        ? dailySalesStore.latestSnapshot
        : buildDailySalesSnapshot([], todayKey));

    dailyReportSending = true;
    try {
      const result = await dispatchDailySalesReport(snapshot, {
        recipientEmails: emails,
        recipientPhones: phones,
        markAutoSentDate: false,
      });
      res.json({ result, config: buildDailySalesConfigResponse() });
    } finally {
      dailyReportSending = false;
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const runQueuedAutoDispatch = async () => {
    let changed = false;
    for (const entry of queuedDispatchStore) {
      if (entry.dispatched || queuedDispatchingIds.has(entry.id)) continue;
      if (!isMealOrderingOpen(entry.mealSlot)) continue;

      queuedDispatchingIds.add(entry.id);
      try {
        const result = await sendOrderNotificationMessage(
          {
            id: entry.id,
            customerName: entry.customerName,
            customerEmail: entry.customerEmail,
            phone: entry.phone,
            orderType: entry.orderType,
          } as Order,
          buildOrderStartedMessage(entry),
          `Flourish Kitchen: Order #${entry.id} Started Preparing`,
          'started'
        );
        // Only mark permanently dispatched when gateway actually sent it or is unconfigured;
        // transient failures keep retrying until the window closes or an admin intervenes.
        if (result.status === 'sent' || result.status === 'unconfigured') {
          entry.dispatched = true;
          entry.dispatchedAt = new Date().toISOString();
          entry.smsNotification = result;
          changed = true;
        } else {
          entry.smsNotification = result;
          changed = true;
        }
      } finally {
        queuedDispatchingIds.delete(entry.id);
      }
    }
    if (changed) {
      saveQueuedDispatchStore(queuedDispatchStore);
    }
  };

  const runDailySalesAutoDispatch = async () => {
    if (dailyReportSending || !dailySalesStore.autoEnabled) return;
    const todayKey = getIstDateKey();
    if (dailySalesStore.lastSentDateIst === todayKey) return;
    if (getIstMinutesOfDay() < DAILY_REPORT_SEND_MINUTES_IST) return;
    const snapshot = dailySalesStore.latestSnapshot;
    if (!snapshot || snapshot.dateKey !== todayKey) return;
    if (
      dailySalesStore.recipientEmails.length === 0 &&
      dailySalesStore.recipientPhones.length === 0
    ) {
      return;
    }

    dailyReportSending = true;
    try {
      await dispatchDailySalesReport(snapshot, { markAutoSentDate: true });
    } finally {
      dailyReportSending = false;
    }
  };

  void runQueuedAutoDispatch();
  setInterval(() => {
    void runQueuedAutoDispatch();
  }, 15000);
  setTimeout(() => {
    void runDailySalesAutoDispatch();
  }, 10000);
  setInterval(() => {
    void runDailySalesAutoDispatch();
  }, 60000);

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Flourish Kitchen server running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
