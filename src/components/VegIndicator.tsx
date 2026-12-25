interface VegIndicatorProps {
  size?: 'sm' | 'md';
}

export function VegIndicator({ size = 'md' }: VegIndicatorProps) {
  const boxClass = size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4';
  const dotClass = size === 'sm' ? 'w-1.5 h-1.5' : 'w-2 h-2';

  return (
    <span
      className={`${boxClass} border border-success rounded-[4px] inline-flex items-center justify-center shrink-0`}
      title="100% Pure Veg"
      aria-label="100% Pure Vegetarian"
    >
      <span className={`${dotClass} rounded-full bg-success`} />
    </span>
  );
}
