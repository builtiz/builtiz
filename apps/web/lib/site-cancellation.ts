import { CONTACT_EMAIL } from './site-claims';
import { PLANS } from './site-prices';

export const CANCEL_QUESTION = 'What happens when I cancel?';
export const CANCEL_PLAN_PATH = '/settings/plan';
export const CANCEL_ROUTE_PREFIX = 'To cancel, sign in and open ';
export const CANCEL_ROUTE_LABEL = 'Settings, then Plan';
export const CANCEL_ROUTE_SUFFIX = '. Under Payments and invoices, choose “Manage billing in Paddle”. Sign in to Paddle with the email you used at checkout, then cancel renewal.';
export const CANCEL_FALLBACK = `If that link is missing or does not work, write to ${CONTACT_EMAIL} from the address you use to sign in.`;
export const CANCEL_TIMING = 'Cancellation takes effect at the end of the period you paid for. You keep your plan until then and pay nothing more.';
export const CANCEL_PLAN_DETAILS = `Posts sent while you had the plan do not count toward those ${PLANS.free.postsPerMonth}. Choose a plan before a post's time, and it posts then.`;
export const CANCEL_CONSEQUENCES = `Then a new month on Free begins. X posts and posts above ${PLANS.free.postsPerMonth} a month on other networks wait for a plan. Nothing is deleted.`;

export function cancellationAnswer(): string {
  return `${CANCEL_ROUTE_PREFIX}${CANCEL_ROUTE_LABEL}${CANCEL_ROUTE_SUFFIX} ${CANCEL_FALLBACK} ${CANCEL_TIMING} ${CANCEL_CONSEQUENCES}`;
}
