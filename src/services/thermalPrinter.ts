import { isOrderPaid, MEAL_META, ORDER_TYPE_META } from '../data/initialData.ts';
import type { Order } from '../types.ts';

interface SerialPortLike {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  open: (options: { baudRate: number }) => Promise<void>;
  close: () => Promise<void>;
}

interface SerialApiLike {
  requestPort: () => Promise<SerialPortLike>;
  getPorts: () => Promise<SerialPortLike[]>;
}

interface BluetoothCharacteristicLike {
  properties: {
    write: boolean;
    writeWithoutResponse: boolean;
  };
  writeValueWithoutResponse?: (value: BufferSource) => Promise<void>;
  writeValue: (value: BufferSource) => Promise<void>;
}

interface BluetoothServiceLike {
  getCharacteristics: () => Promise<BluetoothCharacteristicLike[]>;
}

interface BluetoothGattServerLike {
  connected: boolean;
  connect: () => Promise<BluetoothGattServerLike>;
  disconnect: () => void;
  getPrimaryServices: () => Promise<BluetoothServiceLike[]>;
}

interface BluetoothDeviceLike {
  name?: string;
  gatt?: BluetoothGattServerLike;
  addEventListener: (event: string, cb: () => void) => void;
}

interface BluetoothApiLike {
  requestDevice: (options: {
    acceptAllDevices: boolean;
    optionalServices: string[];
  }) => Promise<BluetoothDeviceLike>;
}

// Common BLE GATT service UUIDs used by LD0801 / 58mm portable thermal label printers
const THERMAL_BLE_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '0000ae30-0000-1000-8000-00805f9b34fb',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
];

function getSerialApi(): SerialApiLike | undefined {
  if (typeof navigator === 'undefined') return undefined;
  return (navigator as unknown as { serial?: SerialApiLike }).serial;
}

function getBluetoothApi(): BluetoothApiLike | undefined {
  if (typeof navigator === 'undefined') return undefined;
  return (navigator as unknown as { bluetooth?: BluetoothApiLike }).bluetooth;
}

let activeSerialPort: SerialPortLike | null = null;
let activeBleDevice: BluetoothDeviceLike | null = null;
let activeBleCharacteristic: BluetoothCharacteristicLike | null = null;

export function isWebSerialSupported(): boolean {
  return Boolean(getSerialApi());
}

export function isWebBluetoothSupported(): boolean {
  return Boolean(getBluetoothApi());
}

export function isSerialPrinterConnected(): boolean {
  return activeSerialPort !== null && Boolean(activeSerialPort.writable);
}

export function isBluetoothPrinterConnected(): boolean {
  return Boolean(activeBleDevice?.gatt?.connected && activeBleCharacteristic);
}

export function getConnectedBluetoothName(): string {
  return activeBleDevice?.name?.trim() || 'Bluetooth Printer';
}

export async function connectThermalPrinter(): Promise<boolean> {
  const serial = getSerialApi();
  if (!serial) return false;
  const port = await serial.requestPort();
  if (!port.writable) {
    await port.open({ baudRate: 9600 });
  }
  activeSerialPort = port;
  return true;
}

export async function disconnectThermalPrinter(): Promise<void> {
  if (activeSerialPort) {
    try {
      await activeSerialPort.close();
    } catch {
      // Ignore close errors
    }
    activeSerialPort = null;
  }
}

export async function connectBluetoothPrinter(onDisconnect?: () => void): Promise<string> {
  const ble = getBluetoothApi();
  if (!ble) {
    throw new Error('Bluetooth printing requires Chrome or Edge.');
  }
  const device = await ble.requestDevice({
    acceptAllDevices: true,
    optionalServices: THERMAL_BLE_SERVICES,
  });
  if (!device.gatt) {
    throw new Error('Selected device does not support Bluetooth printing.');
  }
  const server = await device.gatt.connect();
  const services = await server.getPrimaryServices();

  let foundChar: BluetoothCharacteristicLike | null = null;
  for (const service of services) {
    try {
      const characteristics = await service.getCharacteristics();
      const writable = characteristics.find(
        (c) => c.properties.writeWithoutResponse || c.properties.write
      );
      if (writable) {
        foundChar = writable;
        break;
      }
    } catch {
      // Skip unreadable services
    }
  }

  if (!foundChar) {
    try {
      server.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    throw new Error(
      'This printer did not expose a direct print channel. Use "Label PNG" with the We Print app instead.'
    );
  }

  activeBleDevice = device;
  activeBleCharacteristic = foundChar;
  device.addEventListener('gattserverdisconnected', () => {
    activeBleCharacteristic = null;
    if (onDisconnect) onDisconnect();
  });

  return getConnectedBluetoothName();
}

export function disconnectBluetoothPrinter(): void {
  if (activeBleDevice?.gatt?.connected) {
    try {
      activeBleDevice.gatt.disconnect();
    } catch {
      // Ignore disconnect errors
    }
  }
  activeBleDevice = null;
  activeBleCharacteristic = null;
}

function formatReceiptTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function buildEscPosReceipt(order: Order): Uint8Array {
  const ESC = 0x1b;
  const GS = 0x1d;
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];

  const pushBytes = (...bytes: number[]) => {
    chunks.push(new Uint8Array(bytes));
  };
  const pushLine = (text = '') => {
    chunks.push(encoder.encode(`${text}\n`));
  };

  const orderTypeLabel = ORDER_TYPE_META[order.orderType]?.label || 'Delivery';
  const mealLabel = MEAL_META[order.mealSlot]?.label || 'Daily Menu';
  const deliveryFee = order.deliveryFee ?? (order.orderType === 'delivery' ? 49 : 0);
  const isPaid = isOrderPaid(order);

  // Initialize printer
  pushBytes(ESC, 0x40);

  // Center & Bold Header
  pushBytes(ESC, 0x61, 0x01);
  pushBytes(ESC, 0x45, 0x01);
  pushLine('FLOURISH KITCHEN BY CHEF SONAM');
  pushBytes(ESC, 0x45, 0x00);
  pushLine('100% Pure Veg · Fresh Daily');
  pushLine('--------------------------------');

  // Left align order details
  pushBytes(ESC, 0x61, 0x00);
  pushLine(`Order ID : #${order.id}`);
  pushLine(`Mode     : ${orderTypeLabel}`);
  pushLine(`Time     : ${formatReceiptTime(order.createdAt)}`);
  pushLine(`Slot     : ${mealLabel}`);
  pushLine(`Customer : ${order.customerName}`);
  pushLine(`Phone    : ${order.phone}`);
  pushLine(`Details  : ${order.address}`);
  pushLine('--------------------------------');

  for (const item of order.items) {
    const flourSuffix = item.customizable ? ` [${item.flourName} Atta]` : '';
    pushLine(`${item.qty}x ${item.name}${flourSuffix}  Rs.${item.lineTotal}`);
  }

  if (order.notes) {
    pushLine('--------------------------------');
    pushLine(`NOTE: ${order.notes}`);
  }

  pushLine('--------------------------------');
  if (deliveryFee > 0) {
    const tierSuffix = order.deliveryTierLabel ? ` (${order.deliveryTierLabel})` : '';
    pushLine(`Delivery${tierSuffix}: Rs.${deliveryFee}`);
  }
  pushBytes(ESC, 0x45, 0x01);
  pushLine(`TOTAL AMOUNT   : Rs.${order.total}`);
  pushBytes(ESC, 0x45, 0x00);
  pushLine(`Payment: ${isPaid ? 'RECEIVED' : 'PENDING'}${order.utr ? ` (UTR: ${order.utr})` : ''}`);
  pushLine('');
  pushLine('');
  pushLine('');

  // Partial paper cut
  pushBytes(GS, 0x56, 0x42, 0x00);

  const totalLength = chunks.reduce((sum, arr) => sum + arr.length, 0);
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const arr of chunks) {
    result.set(arr, offset);
    offset += arr.length;
  }
  return result;
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [''];
}

/**
 * Renders a crisp 384px wide (48mm printable @ 203 DPI — exact LD0801 spec) kitchen label canvas.
 */
function renderOrderLabelCanvas(order: Order): HTMLCanvasElement {
  const WIDTH = 384;
  const PAD = 16;
  const CONTENT_W = WIDTH - PAD * 2;
  const orderTypeLabel = ORDER_TYPE_META[order.orderType]?.label || 'Delivery';
  const mealLabel = MEAL_META[order.mealSlot]?.label || 'Daily Menu';
  const deliveryFee = order.deliveryFee ?? (order.orderType === 'delivery' ? 49 : 0);
  const isPaid = isOrderPaid(order);

  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = WIDTH;
  measureCanvas.height = 100;
  const mctx = measureCanvas.getContext('2d')!;

  const rows: Array<{
    text: string;
    font: string;
    align?: 'left' | 'center';
    right?: string;
    gap?: number;
    divider?: boolean;
  }> = [];

  const pushWrapped = (
    text: string,
    font: string,
    align: 'left' | 'center' = 'left',
    gap = 26
  ) => {
    mctx.font = font;
    for (const line of wrapCanvasText(mctx, text, CONTENT_W)) {
      rows.push({ text: line, font, align, gap });
    }
  };

  pushWrapped('FLOURISH KITCHEN', 'bold 26px sans-serif', 'center', 30);
  pushWrapped('100% Pure Veg · Fresh Daily', '600 16px sans-serif', 'center', 22);
  rows.push({ text: '', font: '14px sans-serif', divider: true, gap: 16 });

  pushWrapped(`#${order.id} · ${orderTypeLabel}`, 'bold 24px monospace', 'left', 28);
  pushWrapped(`${mealLabel} · ${formatReceiptTime(order.createdAt)}`, '600 16px sans-serif', 'left', 22);
  pushWrapped(`Customer: ${order.customerName}`, 'bold 20px sans-serif', 'left', 26);
  pushWrapped(`Phone: ${order.phone}`, '600 18px monospace', 'left', 24);
  if (order.address) {
    pushWrapped(order.address, '500 16px sans-serif', 'left', 22);
  }
  rows.push({ text: '', font: '14px sans-serif', divider: true, gap: 16 });

  for (const item of order.items) {
    const flourSuffix = item.customizable ? ` [${item.flourName}]` : '';
    const leftText = `${item.qty}x ${item.name}${flourSuffix}`;
    mctx.font = 'bold 20px sans-serif';
    const rightText = `Rs.${item.lineTotal}`;
    const rightW = mctx.measureText(rightText).width + 10;
    const wrapped = wrapCanvasText(mctx, leftText, CONTENT_W - rightW);
    wrapped.forEach((line, idx) => {
      rows.push({
        text: line,
        font: 'bold 20px sans-serif',
        right: idx === 0 ? rightText : undefined,
        gap: 26,
      });
    });
  }

  if (order.notes) {
    rows.push({ text: '', font: '14px sans-serif', divider: true, gap: 16 });
    pushWrapped(`NOTE: ${order.notes}`, 'bold 18px sans-serif', 'left', 24);
  }

  rows.push({ text: '', font: '14px sans-serif', divider: true, gap: 16 });
  if (deliveryFee > 0) {
    rows.push({
      text: order.deliveryTierLabel ? `Delivery (${order.deliveryTierLabel})` : 'Delivery Charge',
      right: `Rs.${deliveryFee}`,
      font: '600 17px sans-serif',
      gap: 24,
    });
  }
  rows.push({
    text: 'TOTAL',
    right: `Rs.${order.total}`,
    font: 'bold 26px sans-serif',
    gap: 32,
  });
  pushWrapped(
    `Payment: ${isPaid ? 'RECEIVED' : 'PENDING'}`,
    'bold 17px monospace',
    'left',
    24
  );

  const totalHeight = Math.max(
    220,
    PAD * 2 + rows.reduce((sum, r) => sum + (r.gap ?? 24), 0) + 28
  );

  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = totalHeight;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, WIDTH, totalHeight);
  ctx.fillStyle = '#000000';
  ctx.strokeStyle = '#000000';
  ctx.textBaseline = 'top';

  let y = PAD;
  for (const row of rows) {
    if (row.divider) {
      ctx.save();
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(PAD, y + 6);
      ctx.lineTo(WIDTH - PAD, y + 6);
      ctx.stroke();
      ctx.restore();
      y += row.gap ?? 16;
      continue;
    }
    ctx.font = row.font;
    if (row.align === 'center') {
      ctx.textAlign = 'center';
      ctx.fillText(row.text, WIDTH / 2, y);
    } else {
      ctx.textAlign = 'left';
      ctx.fillText(row.text, PAD, y);
      if (row.right) {
        ctx.textAlign = 'right';
        ctx.fillText(row.right, WIDTH - PAD, y);
      }
    }
    y += row.gap ?? 24;
  }

  return canvas;
}

/**
 * Converts a 384px wide canvas into ESC/POS GS v 0 raster monochrome bitmap bytes.
 */
function canvasToEscPosRaster(canvas: HTMLCanvasElement): Uint8Array {
  const width = canvas.width;
  const height = canvas.height;
  const widthBytes = Math.ceil(width / 8);
  const ctx = canvas.getContext('2d')!;
  const imgData = ctx.getImageData(0, 0, width, height).data;

  const header = [
    0x1b, 0x40, // Initialize
    0x1d, 0x76, 0x30, 0x00, // GS v 0 normal density
    widthBytes & 0xff, (widthBytes >> 8) & 0xff,
    height & 0xff, (height >> 8) & 0xff,
  ];
  const footer = [0x0a, 0x0a, 0x0a];

  const raster = new Uint8Array(widthBytes * height);
  for (let y = 0; y < height; y++) {
    for (let xByte = 0; xByte < widthBytes; xByte++) {
      let byte = 0;
      for (let bit = 0; bit < 8; bit++) {
        const x = xByte * 8 + bit;
        if (x < width) {
          const idx = (y * width + x) * 4;
          const lum = 0.299 * imgData[idx] + 0.587 * imgData[idx + 1] + 0.114 * imgData[idx + 2];
          if (lum < 160) {
            byte |= 1 << (7 - bit);
          }
        }
      }
      raster[y * widthBytes + xByte] = byte;
    }
  }

  const out = new Uint8Array(header.length + raster.length + footer.length);
  out.set(header, 0);
  out.set(raster, header.length);
  out.set(footer, header.length + raster.length);
  return out;
}

export async function printOrderToSerialPrinter(order: Order): Promise<boolean> {
  if (!activeSerialPort || !activeSerialPort.writable) {
    return false;
  }
  const writer = activeSerialPort.writable.getWriter();
  try {
    await writer.write(buildEscPosReceipt(order));
    return true;
  } finally {
    writer.releaseLock();
  }
}

export async function printOrderToBluetoothPrinter(order: Order): Promise<boolean> {
  if (!isBluetoothPrinterConnected() || !activeBleCharacteristic) {
    return false;
  }
  const canvas = renderOrderLabelCanvas(order);
  const payload = canvasToEscPosRaster(canvas);
  const chunkSize = 100;
  for (let i = 0; i < payload.length; i += chunkSize) {
    const chunk = payload.slice(i, i + chunkSize);
    if (
      activeBleCharacteristic.properties.writeWithoutResponse &&
      activeBleCharacteristic.writeValueWithoutResponse
    ) {
      await activeBleCharacteristic.writeValueWithoutResponse(chunk);
    } else {
      await activeBleCharacteristic.writeValue(chunk);
    }
    await new Promise((resolve) => setTimeout(resolve, 12));
  }
  return true;
}

/**
 * Saves a 384px (203 DPI) label PNG optimized for the LD0801 "We Print" companion app.
 */
export function downloadOrderLabelPng(order: Order): void {
  const canvas = renderOrderLabelCanvas(order);
  const dataUrl = canvas.toDataURL('image/png');
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = `flourish-label-${order.id}.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function playKitchenBellChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.setValueAtTime(1174.66, now + 0.12);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.46);
  } catch {
    // Ignore audio context autoplay restrictions
  }
}
