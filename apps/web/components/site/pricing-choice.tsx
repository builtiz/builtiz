'use client';

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { BillingPeriod } from '@/lib/site-pricing';
import type { PlanName } from '@/lib/site-prices';
import { ChoiceOfTwo } from './choice-of-two';
import { readBillingPeriod, rememberBillingPeriod } from '@/lib/site-plan-preference';

interface PricingState {
  period: BillingPeriod;
  selectPeriod: (period: BillingPeriod) => void;
  recommended: PlanName | null;
  setRecommended: (name: PlanName | null) => void;
}

const PricingContext = createContext<PricingState | null>(null);

/** Keep the table, billing controls and estimate in agreement on this pricing page. */
export function PricingScope({ children }: { children: ReactNode }) {
  const [period, setPeriod] = useState<BillingPeriod>('month');
  const [recommended, setRecommended] = useState<PlanName | null>(null);
  useEffect(() => setPeriod(readBillingPeriod()), []);

  function selectPeriod(next: BillingPeriod) {
    setPeriod(next);
    rememberBillingPeriod(next);
  }

  return (
    <PricingContext.Provider value={{ period, selectPeriod, recommended, setRecommended }}>
      {children}
    </PricingContext.Provider>
  );
}

export function usePricingChoice() {
  return useContext(PricingContext);
}

/** Both prices stay in the server HTML. Restore the tab's choice once the radios are interactive. */
export function PricingChoice({ yearlyHint }: { yearlyHint: string | null }) {
  const field = useRef<HTMLDivElement>(null);
  const pricing = usePricingChoice();
  const period = pricing?.period;
  useEffect(() => {
    const selected = field.current?.querySelector<HTMLInputElement>(`input[value="${period ?? readBillingPeriod()}"]`);
    if (selected) selected.checked = true;
  }, [period]);

  return (
    <div ref={field} className="max-[20rem]:w-full" onChange={(event) => {
      const input = event.target;
      if (input instanceof HTMLInputElement && input.checked && (input.value === 'month' || input.value === 'year')) {
        if (pricing) pricing.selectPeriod(input.value);
        else rememberBillingPeriod(input.value);
      }
    }}>
      <ChoiceOfTwo
        name="billing"
        legend="How often you pay"
        first={{ value: 'month', label: 'Monthly' }}
        second={{ value: 'year', label: 'Yearly', hint: yearlyHint }}
      />
    </div>
  );
}
