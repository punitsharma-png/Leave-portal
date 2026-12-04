import { cn } from '@/lib/utils';

/**
 * The Joulewise "JW" mark in the portal's red (public/logo.png, built by
 * scripts/generate-icons.mjs). Decorative: the product name always sits next to it.
 */
export function BrandLogo({ className }: { className?: string }) {
  return (
    // A fixed-size, pre-sized PNG: next/image would add nothing here.
    <img
      src="/logo.png"
      alt=""
      aria-hidden
      width={32}
      height={32}
      className={cn('size-8 shrink-0', className)}
    />
  );
}
