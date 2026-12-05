import { isAnalyticsSharing } from '@builtiz/contracts';
import { send } from './assistants';

/**
 * Settings > Privacy: "Share how I use Builtiz" (decided 4 Dec 2026). The switch shows only where this copy counts
 * at all (`available`); turning it off stops counting and deletes what PostHog holds for the account.
 */
export const readSharing = () => send('GET', 'analytics', isAnalyticsSharing);
export const saveSharing = (on: boolean) => send('PATCH', 'analytics', isAnalyticsSharing, { on });

export const SHARING_LABEL = 'Share how I use Builtiz';
export const SHARING_HINT =
  'Builtiz counts what you do, like connecting a social account or scheduling a post, never what you write. If you turn this off, Builtiz deletes what it counted.';

/** The message after the switch is saved: what Builtiz does now. */
export function sharingSavedLine(on: boolean): string {
  return on
    ? 'Builtiz counts what you do from now on, never what you write.'
    : 'Builtiz stopped counting what you do. It is deleting what it counted.';
}
