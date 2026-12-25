import { ShoppingBag } from 'lucide-react';
import { BRAND_LOGO_URL } from '../data/initialData.ts';
import type { ScreenId } from '../types.ts';

interface TopNavProps {
  activeScreen: ScreenId;
  hasActiveOrder: boolean;
  cartCount: number;
  cartTotal: number;
  onNavigate: (screen: ScreenId) => void;
}

export function TopNav({
  activeScreen,
  hasActiveOrder,
  cartCount,
  cartTotal,
  onNavigate,
}: TopNavProps) {
  return (
    <header className="sticky top-0 z-30 bg-surface-container-lowest/95 backdrop-blur-sm border-b border-outline-variant">
      <div className="max-w-5xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-8">
        <button
          type="button"
          onClick={() => onNavigate('menu')}
          className="inline-flex items-center gap-2 text-left whitespace-nowrap shrink-0 cursor-pointer min-w-0"
        >
          <img
            src={BRAND_LOGO_URL}
            alt="Flourish Kitchen"
            className="w-8 h-8 sm:w-9 sm:h-9 rounded-full object-cover border border-outline-variant shrink-0"
          />
          <span className="font-display text-base sm:text-xl font-bold tracking-tight text-on-surface truncate">
            Flourish Kitchen
          </span>
        </button>

        <nav aria-label="Customer navigation" className="flex items-center gap-3 sm:gap-7 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('menu')}
            className={`text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
              activeScreen === 'menu'
                ? 'text-primary border-primary font-semibold'
                : 'text-on-surface-variant border-transparent hover:text-on-surface'
            }`}
          >
            Menu
          </button>

          {hasActiveOrder && (
            <button
              type="button"
              onClick={() => onNavigate('status')}
              className={`text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                activeScreen === 'status'
                  ? 'text-primary border-primary font-semibold'
                  : 'text-on-surface-variant border-transparent hover:text-on-surface'
              }`}
            >
              Status
            </button>
          )}
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => onNavigate(cartCount > 0 ? 'checkout' : 'menu')}
            className="inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 min-h-[40px] rounded-full bg-primary text-on-primary font-label text-xs sm:text-sm font-semibold hover:bg-success transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ShoppingBag className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              {cartCount > 0 ? `(${cartCount}) · ₹${cartTotal}` : 'Cart'}
            </span>
          </button>
        </div>
      </div>
    </header>
  );
}
