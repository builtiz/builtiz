import { PLAN_NAMES, type PlanUsage } from '@builtiz/contracts';
import { currentAccount } from './current-account';
import { ACCOUNT_HEADER } from './drafts-api';
import { ApiRefusal } from './posts-api';
import { refusedForNotSignedIn } from './refused';

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function date(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) && value === new Date(value).toISOString();
}

/** The usage snapshot may show more reserved posts than a reduced plan now covers. */
export function readPlanUsage(value: unknown): PlanUsage | null {
  const raw = record(value)?.usage;
  if (raw === null) return null;
  const usage = record(raw);
  const plan = PLAN_NAMES.find((name) => name === usage?.plan);
  const other = record(usage?.other);
  const x = record(usage?.x);
  const xLinks = record(usage?.xLinks);
  if (!usage || !plan || !date(usage.startsAt) || !date(usage.resetsAt) || Date.parse(usage.startsAt) >= Date.parse(usage.resetsAt) ||
      !other || !count(other.used) || !(other.limit === null || count(other.limit)) ||
      !x || !count(x.used) || !count(x.limit) ||
      !xLinks || !count(xLinks.used) || !count(xLinks.limit) || xLinks.used > x.used || xLinks.limit > x.limit) {
    throw new ApiRefusal(502, null);
  }
  return { plan, startsAt: usage.startsAt, resetsAt: usage.resetsAt,
    other: { used: other.used, limit: other.limit }, x: { used: x.used, limit: x.limit }, xLinks: { used: xLinks.used, limit: xLinks.limit } };
}

/** Billing times need a full date, local clock and zone even when they fall this year. */
export function billingTimeWords(at: string, zone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: zone, month: 'short', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }).format(new Date(at));
}

export async function fetchPlanUsage(account: string, signal: AbortSignal): Promise<PlanUsage | null> {
  if (currentAccount() !== account) throw new ApiRefusal(401, null);
  const response = await fetch('/api/plan/usage', {
    headers: { [ACCOUNT_HEADER]: account }, signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]), cache: 'no-store',
  });
  if (currentAccount() !== account) throw new ApiRefusal(401, null);
  if (response.status === 401) refusedForNotSignedIn();
  if (!response.ok) throw new ApiRefusal(response.status, null);
  return readPlanUsage(await response.json().catch(() => null));
}
