import { createContext } from 'react';
import type { Network } from '@builtiz/connectors/rules';

/** Only network names travel from the comparison to the editor. Draft text stays inside the editor. */
export const DemoDestinations = createContext<readonly [Network, Network] | null>(null);
