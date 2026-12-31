'use client';

import { ArrowLeft, ArrowRight, CalendarDays, CheckCircle2, FileCheck2, LayoutDashboard, Link2, PenLine, PlusCircle } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';

export type TourStage = {
  id: 'start' | 'empty' | 'accounts' | 'editor' | 'drafts' | 'calendar' | 'delivery' | 'workspace';
  label: string;
  content: ReactNode;
};

const icons = {
  start: PlusCircle, empty: LayoutDashboard, accounts: Link2, editor: PenLine,
  drafts: FileCheck2, calendar: CalendarDays, delivery: CheckCircle2, workspace: LayoutDashboard,
};

export function ProductTour({ stages }: { stages: readonly TourStage[] }) {
  const [active, setActive] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const panels = useRef<(HTMLElement | null)[]>([]);
  const focusPanel = useRef(false);

  // Buttons below a long screenshot return focus to the start of the next view.
  useEffect(() => {
    if (focusPanel.current) {
      focusPanel.current = false;
      panels.current[active]?.focus({ preventScroll: true });
      panels.current[active]?.scrollIntoView({ block: 'start', behavior: 'instant' });
    }
  }, [active]);

  function selectWithKeyboard(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number;
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowUp':
        next = (index + stages.length - 1) % stages.length;
        break;
      case 'ArrowRight':
      case 'ArrowDown':
        next = (index + 1) % stages.length;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = stages.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    setActive(next);
    tabs.current[next]?.focus();
  }

  function go(index: number) {
    if (index === active || index < 0 || index >= stages.length) return;
    focusPanel.current = true;
    setActive(index);
  }

  return (
    <div id="workspace-tour" className="mt-5 min-w-0 scroll-mt-28 rounded-3xl border border-input-edge/35 bg-card shadow-card sm:mt-7">
      <div role="tablist" aria-label="Explore the Builtiz workspace" className="grid grid-cols-2 gap-1.5 rounded-t-3xl border-b border-input-edge/25 bg-[#eef2fc] p-2.5 sm:grid-cols-4 sm:gap-2 sm:p-4">
        {stages.map((stage, index) => {
          const Icon = icons[stage.id];
          const selected = index === active;
          return (
            <button key={stage.id} type="button" role="tab" id={`tour-tab-${stage.id}`}
              ref={element => { tabs.current[index] = element; }}
              aria-controls={`tour-panel-${stage.id}`} aria-selected={selected} tabIndex={selected ? 0 : -1}
              className={`flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-xl border px-1.5 py-1.5 text-body font-semibold text-balance sm:min-h-12 sm:gap-2 sm:p-2 ${selected ? 'border-foreground/80 bg-foreground text-white shadow-card' : 'border-transparent text-ink-secondary hover:border-input-edge/40 hover:bg-card hover:text-foreground'}`}
              onClick={() => setActive(index)}
              onKeyDown={event => selectWithKeyboard(event, index)}>
              <Icon aria-hidden="true" className="size-4 shrink-0 sm:size-5" />
              {stage.label}
            </button>
          );
        })}
      </div>
      {stages.map((stage, index) => (
        <section key={stage.id} role="tabpanel" id={`tour-panel-${stage.id}`} aria-labelledby={`tour-tab-${stage.id}`}
          ref={element => { panels.current[index] = element; }}
          tabIndex={index === active ? 0 : -1} hidden={index !== active}
          className="scroll-mt-28 p-4 sm:p-6 lg:p-9">
          {stage.content}
        </section>
      ))}
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-input-edge/25 bg-[#f6f8fc] p-3 sm:px-6 sm:py-5 rounded-b-3xl">
        <Button type="button" size="default" variant="outline" className="min-h-11 gap-2 border-input-edge/40" disabled={active === 0} onClick={() => go(active - 1)}>
          <ArrowLeft aria-hidden="true" />Previous
        </Button>
        <p role="status" className="text-body font-semibold text-ink-secondary">{active + 1} of {stages.length}</p>
        {active + 1 < stages.length ? (
          <Button type="button" size="default" className="min-h-11" data-main="" onClick={() => go(active + 1)}>Next <ArrowRight aria-hidden="true" /></Button>
        ) : (
          <Button asChild size="default" className="min-h-11" data-main=""><Link href="/#write">Try writing <ArrowRight aria-hidden="true" /></Link></Button>
        )}
      </div>
    </div>
  );
}
