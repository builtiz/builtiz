import { Wordmark } from '@/components/wordmark';
import { cn } from '@/lib/utils';

/**
 * Builtiz's wordmark, one source for the sign-in screens and the public pages (brand direction D, 7 Dec 2026). Its
 * name, "Builtiz", is the image's own label. Size from `className` (a height).
 */
export function BrandMark({ className }: { className?: string }) {
  return <Wordmark className={cn('h-[22px]', className)} />;
}
