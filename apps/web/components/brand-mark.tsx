import { cn } from '@/lib/utils';

/**
 * Builtiz's name with its mark, the ink square with a "b", until the brand base brings a logo. One source for the
 * sign-in screens and the public pages. The mark is decoration: the name says it.
 */
export function BrandMark({ className }: { className?: string }) {
  return (
    <span className={cn('flex items-center gap-[9px] text-lead font-bold', className)}>
      <span aria-hidden="true" className="flex size-[26px] items-center justify-center rounded-md bg-foreground text-body text-card">
        b
      </span>
      Builtiz
    </span>
  );
}
