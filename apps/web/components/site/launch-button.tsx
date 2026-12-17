'use client';

import { cn } from '@/lib/utils';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type MouseEvent } from 'react';
import { SITE_EVENTS, siteEvent } from '@/lib/site-analytics';
import { buttonVariants } from '@/components/ui/button';
import { EARLY_ACCESS_FIELD_ID, EARLY_ACCESS_ID } from '@/lib/early-access';
import { ON_CANVAS } from '@/components/site/site-pieces';

/**
 * The bar links to the account form once registration opens. Before launch it focuses the email field. One orange button in
 * view (docs/design-system.md, "Public pages"): it is orange while no other main button (`data-main`) is in view, and
 * quiet (`outline`) while one is, with its width kept and a 150 ms colour change. It looks again on each page a visitor
 * opens, since the bar stays. From another page it moves to the form inside the site, without loading the page again;
 * without its code it is a plain link to the form.
 */
export function LaunchButton({ startHref }: { startHref: string | null }) {
  const [quiet, setQuiet] = useState(false);
  // The bar stays as a visitor moves between pages; each page has its own main buttons, or none.
  const pathname = usePathname();

  useEffect(() => {
    const mains = [...document.querySelectorAll('[data-main]')];
    // Measured at once, so a page arriving with its main button in view never shows two orange buttons for a moment.
    setQuiet(mains.some((main) => {
      const box = main.getBoundingClientRect();
      return box.width > 0 && box.bottom > 0 && box.top < window.innerHeight;
    }));
    if (mains.length === 0) return;
    const inView = new Set<Element>();
    const watcher = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) inView.add(entry.target);
        else inView.delete(entry.target);
      }
      setQuiet(inView.size > 0);
    });
    for (const main of mains) watcher.observe(main);
    return () => watcher.disconnect();
  }, [pathname]);

  const go = (event: MouseEvent<HTMLAnchorElement>) => {
    siteEvent(SITE_EVENTS.launchClicked);
    const field = document.getElementById(EARLY_ACCESS_FIELD_ID);
    if (!field) return;
    event.preventDefault();
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById(EARLY_ACCESS_ID)?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'center' });
    field.focus({ preventScroll: true });
    history.replaceState(null, '', `#${EARLY_ACCESS_ID}`);
  };

  const className = cn(
    buttonVariants({ variant: quiet ? 'outline' : 'default', size: 'default' }),
    'h-11 rounded-[10px] px-3.5 text-lead font-semibold transition-colors duration-150 max-[20rem]:px-2 sm:px-4',
    // Quiet, it hovers to the hover grey: `outline`'s own hover is the canvas's grey, which took its fill away.
    quiet ? `${ON_CANVAS} bg-card text-foreground` : 'shadow-main',
  );

  // A full navigation to the app, without the launch form's click handler or analytics event.
  if (startHref) return <a data-slot="button" href={startHref} className={className}>Start free</a>;

  return (
    <Link
      data-slot="button"
      href={`/#${EARLY_ACCESS_ID}`}
      onClick={go}
      className={className}
    >
      <span>Email me<span className="max-[23rem]:sr-only"> at launch</span></span>
    </Link>
  );
}
