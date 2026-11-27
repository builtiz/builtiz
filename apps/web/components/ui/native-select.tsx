import * as React from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * The browser's own list, dressed as a field: the same edge, radius and focus ring as `Input`. The browser draws the
 * open list itself, so it works with a screen reader, the keyboard and a phone's own picker. 16px text on a narrow
 * window, so a phone does not zoom in, and 44px tall on a touch screen.
 */
function NativeSelect({ className, children, ...props }: React.ComponentProps<'select'>) {
  return (
    <span className={cn('relative block w-full', className)}>
      <select
        data-slot="native-select"
        className="h-10 w-full appearance-none rounded-lg border border-input-edge bg-card pr-9 pl-3 text-base outline-none transition-colors focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50 md:text-sm pointer-coarse:h-11"
        {...props}
      >
        {children}
      </select>
      <ChevronDown aria-hidden="true" className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground" />
    </span>
  );
}

export { NativeSelect };
