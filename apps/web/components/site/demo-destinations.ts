'use client';

import { createContext, type ReactNode } from 'react';
import type { Network } from '@builtiz/connectors/rules';

/** Only network names travel from the comparison to the editor. Draft text stays inside the editor. */
export const DemoDestinations = createContext<readonly [Network, Network] | null>(null);

/** The home demonstration also has a standalone fallback for other public tools. */
export const DemoHeader = createContext<{
  intro: ReactNode;
  pickers: ReactNode;
  paidAvailable: boolean;
} | null>(null);
