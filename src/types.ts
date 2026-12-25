export type ScreenId = 'menu' | 'checkout' | 'status' | 'cook' | 'admin' | 'staff_kitchen' | 'manager';

export type MealTime = 'breakfast' | 'lunch' | 'dinner' | 'extras';

export type KitchenStatus = 'Open Now' | 'Taking Pre-orders';

export type OrderStatus = 'queued' | 'preparing' | 'ready';

export type OrderType = 'dine_in' | 'delivery' | 'self_pickup';

export type PaymentStatus = 'pending' | 'received';

export interface FlourOption {
  id: string;
  name: string;
  price: number;
  benefit: string;
}

export interface MenuItem {
  id: string;
  meal: MealTime;
  name: string;
  basePrice: number;
  price: number;
  desc: string;
  image: string;
  customizable: boolean;
  isFlourPriced: boolean;
  available: boolean;
}

export interface OrderItem {
  id: string;
  name: string;
  qty: number;
  unitPrice: number;
  lineTotal: number;
  customizable: boolean;
  flourName: string;
}

export interface SmsNotificationInfo {
  status: 'sent' | 'failed' | 'unconfigured';
  provider?: 'twilio' | 'fast2sms';
  to?: string;
  message?: string;
  sentAt?: string;
  error?: string;
}

export interface DeliveryTier {
  id: string;
  label: string;
  maxKm: number;
  fee: number;
}

export interface DeliverySettings {
  defaultFee: number;
  tiers: DeliveryTier[];
}

export interface Order {
  id: string;
  customerUid?: string;
  customerName: string;
  customerEmail?: string;
  phone: string;
  orderType: OrderType;
  address: string;
  notes: string;
  utr: string;
  paymentStatus: PaymentStatus;
  flourName: string;
  mealSlot: MealTime;
  items: OrderItem[];
  subtotal?: number;
  deliveryFee?: number;
  deliveryTierLabel?: string;
  total: number;
  status: OrderStatus;
  smsNotification?: SmsNotificationInfo;
  createdAt: string;
  updatedAt: string;
}

export interface AdminStaffRecord {
  uid: string;
  role: 'owner' | 'manager' | 'kitchen';
  createdAt: string;
}

export interface KitchenState {
  kitchenStatus: KitchenStatus;
  menu: Record<MealTime, MenuItem[]>;
  orders: Order[];
}
