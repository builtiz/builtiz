import { billingEvents, inTransaction, type Database } from '@builtiz/db';
import type { Queue } from '@builtiz/queue';
import { and, eq } from 'drizzle-orm';
import { raw, type Request, type Response } from 'express';
import { reportError } from '../error-reports.js';
import { reportBillingAlarm, type Alarm, type EventDetail } from './billing-job.js';
import { verifyPaddleSignature } from './paddle-signature.js';
import type { BillingProvider } from './provider.js';

/** How long two refusals for age may lie apart to count as one clock that differs, and how often it is said. */
const CLOCK_ALARM_MS = 3_600_000;

/** Where Paddle sends its webhooks: the API's own address, never the web app's proxy (`OPEN_PATHS` reason below). */
export const PADDLE_WEBHOOK_PATH = '/api/billing/webhook/paddle';

export interface WebhookDeps {
  db: Database;
  queue: Pick<Queue, 'scheduleBillingEvent'>;
  provider: BillingProvider;
  /** The webhook destination's secret, and the previous one while it changes. */
  secrets: readonly string[];
  now?: () => number;
  /** Told when Paddle signed an event Builtiz could not read. Default: the error report, from the API. */
  alarm?: Alarm;
}

/**
 * `POST /api/billing/webhook/paddle` (stress cases 1 to 3). Mounted before the JSON body reader, since the signature
 * is over the bytes as sent, and outside the proxy's secret and the signed-in guard: Paddle calls the API itself,
 * and the signature is what proves it. Undefined deps (BILLING off): the address answers 404.
 *
 * 1. The raw body is read (at most 100 KB, the API's limit) and its signature checked before anything else: a bad,
 *    old or missing one is answered 400 and recorded nowhere (two that Paddle signed at different times, refused for
 *    their age within an hour, are reported: `BILLING_WEBHOOK_CLOCK`). A signed body that is not an event Builtiz can read is
 *    answered 400 too; both are logged with their reason, never the body. The signed one is reported as well
 *    (`BILLING_EVENT_UNREADABLE`), and so is a subscription event whose id is not in Paddle's shape, which is
 *    recorded and ignored: if Paddle changed a shape, every event would end this way.
 * 2. In one transaction the event is recorded by its id (`billing_events`, `received`) and its job queued. A repeat
 *    of an event already worked changes nothing; a repeat of one still `received` (its job lost) queues it again.
 * 3. Paddle gets 200 at once (it waits 5 seconds); the job asks Paddle for the current state (`billing-job.ts`).
 *    Anything that fails before the commit answers 503, so Paddle sends the event again.
 */
export function paddleWebhook(deps: WebhookDeps | undefined): (request: Request, response: Response) => void {
  const readRaw = raw({ type: () => true, limit: '100kb' });
  const answer = (response: Response, status: number, message: string) => {
    if (!response.headersSent) response.status(status).json({ message });
  };
  const alarm: Alarm = (code) => (deps?.alarm ?? ((which) => reportBillingAlarm(which, 'api')))(code);
  // When deliveries Paddle signed were refused for their age, in this API's memory (a restart forgets them, which
  // costs one more retry before the alarm; each API copy counts its own, so with two the alarm may come late or not
  // at all: Known gaps). One may have been slow on its way; a second within the hour, signed anew by Paddle and as
  // far off, is the API's clock and Paddle's differing: every delivery is then refused until the clock is set right,
  // so it is reported, once an hour while it lasts. Counted by signing time (`ts`): one captured delivery sent again
  // is one delivery, never a clock. At most 100 kept.
  const refusedForAge: { at: number; signedAt: number }[] = [];
  let clockSaidAt: number | undefined;
  const refusedOld = (now: number, signedSecondsAgo: number) => {
    while (refusedForAge.length > 0 && (now - refusedForAge[0]!.at >= CLOCK_ALARM_MS || refusedForAge.length >= 100)) refusedForAge.shift();
    // The header's `ts`, as the signature check read it (whole seconds both).
    const signedAt = Math.floor(now / 1000) - signedSecondsAgo;
    if (refusedForAge.some((one) => one.signedAt === signedAt)) return;
    refusedForAge.push({ at: now, signedAt });
    if (refusedForAge.length < 2 || (clockSaidAt !== undefined && now - clockSaidAt < CLOCK_ALARM_MS)) return;
    console.error(`[billing] the API's clock and Paddle's differ: ${refusedForAge.length} deliveries Paddle signed were refused for their age in the last hour, the latest signed ${signedSecondsAgo} s before it came`);
    // Not sent (the reports' limit): said again by the next one.
    if (alarm('BILLING_WEBHOOK_CLOCK') !== 'dropped') clockSaidAt = now;
  };
  return (request, response) => {
    if (!deps) return answer(response, 404, 'Billing is not turned on for this copy of Builtiz.');
    if (request.method !== 'POST') return answer(response, 405, 'This address takes only POST.');
    // No signature at all: refused before the body is read, so a caller who is not Paddle costs nothing but this line.
    // There is no count of calls here on purpose (docs/architecture.md, "Calls a minute"): a signed event is never
    // refused for how many came, and a call with a wrong signature costs one hash and reaches no database or queue.
    const signature = request.headers['paddle-signature'];
    if (signature === undefined || signature === '') {
      console.log('[billing] webhook refused: signature missing');
      return answer(response, 400, 'The signature does not match.');
    }
    readRaw(request, response, (problem?: unknown) => {
      if (problem) {
        // The body reader's own kind of failure (body-parser's `type`, such as `entity.too.large`), never the body.
        const type = (problem as { type?: unknown }).type;
        console.log(`[billing] webhook refused: body unreadable (${typeof type === 'string' && /^[a-z.]{1,40}$/.test(type) ? type : 'unknown'})`);
        return answer(response, type === 'entity.too.large' ? 413 : 400, 'The request could not be read.');
      }
      const body: unknown = request.body;
      const rawBody = Buffer.isBuffer(body) ? body : Buffer.alloc(0);
      const now = (deps.now ?? Date.now)();
      const checked = verifyPaddleSignature(rawBody, request.headers['paddle-signature'], deps.secrets, now);
      if (!checked.ok) {
        // With how long before it came it was signed, where a time was read: never the body or the signature.
        console.log(`[billing] webhook refused: signature ${checked.why}${'signedSecondsAgo' in checked ? ` (signed ${checked.signedSecondsAgo} s before it came)` : ''}`);
        if (checked.why === 'old') refusedOld(now, checked.signedSecondsAgo);
        return answer(response, 400, 'The signature does not match.');
      }
      const read = deps.provider.readEnvelope(rawBody);
      if (!read.ok) {
        // Signed, so Paddle sent it: said in the log with its reason, never with the body (it holds a person's data).
        console.log(`[billing] webhook refused: event could not be read (${read.why})`);
        alarm('BILLING_EVENT_UNREADABLE');
        return answer(response, 400, 'The event could not be read.');
      }
      const { envelope } = read;
      const { event } = envelope;
      // A subscription event always names its subscription: one that does not, to Builtiz's eyes, is a changed shape.
      // Not a simulated one: its data is whatever was typed into Paddle's simulator, and its job is quiet too.
      if (event.kind === 'ignored' && !envelope.simulated && envelope.eventType.startsWith('subscription.')) alarm('BILLING_EVENT_UNREADABLE');
      const shaped: EventDetail =
        event.kind === 'adjustment'
          ? { kind: 'adjustment', action: event.action, status: event.status, type: event.type, transactionId: event.transactionId }
          : event.kind === 'checkout'
            ? { kind: 'checkout', transactionId: event.transactionId }
            : event.kind === 'subscription'
              ? { kind: 'subscription', ...(event.transactionId ? { transactionId: event.transactionId } : {}) }
              : { kind: 'ignored' };
      // A simulated event is marked, so its job never changes a subscription (billing-job.ts).
      const detail: EventDetail = envelope.simulated ? { ...shaped, simulated: true } : shaped;
      const subscriptionId = event.kind === 'subscription' || event.kind === 'adjustment' ? event.subscriptionId : null;
      inTransaction(deps.db, async ({ db: tx, executor }) => {
        const [inserted] = await tx
          .insert(billingEvents)
          .values({
            provider: deps.provider.provider,
            providerEnv: deps.provider.env,
            eventId: envelope.eventId,
            eventType: envelope.eventType,
            occurredAt: envelope.occurredAt,
            providerSubscriptionId: subscriptionId,
            detail,
          })
          .onConflictDoNothing()
          .returning({ id: billingEvents.id });
        let id = inserted?.id;
        if (!id) {
          // Seen before: queued again only while its job has not finished (a job lost before it ran).
          const [waiting] = await tx
            .select({ id: billingEvents.id })
            .from(billingEvents)
            .where(and(eq(billingEvents.provider, deps.provider.provider), eq(billingEvents.providerEnv, deps.provider.env), eq(billingEvents.eventId, envelope.eventId), eq(billingEvents.outcome, 'received')));
          id = waiting?.id;
        }
        if (id) await deps.queue.scheduleBillingEvent(id, executor);
      })
        .then(() => answer(response, 200, 'Received.'))
        .catch((error: unknown) => {
          reportError(error, { where: 'api', route: `POST ${PADDLE_WEBHOOK_PATH}` });
          answer(response, 503, 'Not recorded. Send it again.');
        });
    });
  };
}
