'use client';

import { useSyncExternalStore } from 'react';
import { ArrowRight } from 'lucide-react';
import type { Network } from '@builtiz/connectors/rules';
import { rememberPlanFit, scenarioPlanFit } from '@/lib/site-plan-preference';

const subscribe = () => () => {};
const ready = () => true;
const pending = () => false;

/** The calculator needs JavaScript. Keep the worked examples readable when it is off. */
export function ScenarioLink({ id, name, eligible }: { id: string; name: string; eligible: Network[] }) {
  const interactive = useSyncExternalStore(subscribe, ready, pending);
  if (!interactive) return null;
  const href = `/pricing?scenario=${id}#plan-fit`;
  return (
    <a href={href}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const preset = scenarioPlanFit(eligible, id);
        if (!preset) return;
        rememberPlanFit(preset, eligible);
        // A second click on the same example may be a same-document hash navigation.
        // Inform the calculator so it reloads the preset even when the address is unchanged.
        if (window.location.pathname + window.location.search + window.location.hash === href) {
          event.preventDefault();
          window.dispatchEvent(new HashChangeEvent('hashchange'));
          document.getElementById('plan-fit')?.scrollIntoView({ block: 'start' });
        }
      }}
      className="mt-auto inline-flex min-h-11 items-center gap-2 self-start font-semibold underline underline-offset-4 hover:decoration-2">
      Try {name}’s estimate <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
    </a>
  );
}
