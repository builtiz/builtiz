import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { signPaddle } from '../src/billing/paddle-signature.js';

/**
 * A stand-in for Paddle's API (`study.md`, section 1; shapes read from Paddle's API reference on 8 Dec 2026), on
 * this machine: subscriptions in memory, read with `GET /subscriptions/{id}` and ended with `POST
 * /subscriptions/{id}/cancel`, with the answers a test asks for next (a 429, a 500, a 404). `webhook` builds a signed
 * delivery the way Paddle sends one. Tests only.
 */
export interface StandInSubscription {
  id: string;
  status: 'active' | 'trialing' | 'past_due' | 'paused' | 'canceled';
  customer_id: string;
  custom_data: Record<string, unknown> | null;
  items: Array<{ recurring: boolean; price: { id: string } }>;
  current_billing_period: { starts_at: string; ends_at: string } | null;
  scheduled_change: { action: 'cancel' | 'pause' | 'resume'; effective_at: string; resume_at: string | null } | null;
  discount: { id: string; starts_at: string; ends_at: string | null; type: string } | null;
  updated_at: string;
  /** When it was canceled, or paused; Paddle's own fields, null otherwise. */
  canceled_at?: string | null;
  paused_at?: string | null;
}

/** A payment as Paddle holds one, read with its adjustments (`include=adjustments`). */
export interface StandInTransaction {
  id: string;
  status: 'completed' | 'paid';
  customer_id?: string;
  collection_mode?: 'automatic' | 'manual';
  items?: Array<{ quantity: number; price: { id: string } }>;
  subscription_id: string | null;
  billing_period: { starts_at: string; ends_at: string } | null;
  details: { totals: { grand_total: string; currency_code: string } };
  adjustments: Array<{ id: string; action: string; status: string; type: 'full' | 'partial'; transaction_id: string; totals: { total: string } }>;
}

/** An adjustment (a refund, a chargeback) as Paddle lists one (`GET /adjustments`). */
export interface StandInAdjustment {
  id: string;
  action: string;
  status: string;
  type: 'full' | 'partial';
  transaction_id: string;
  subscription_id: string | null;
  totals: { total: string };
  created_at: string;
  updated_at: string;
}

export interface PaddleStandIn {
  url: string;
  apiKey: string;
  secret: string;
  subscriptions: Map<string, StandInSubscription>;
  transactions: Map<string, StandInTransaction>;
  /** What `GET /adjustments` lists, filtered by the query's `subscription_id`, `action` and `status`. */
  adjustments: StandInAdjustment[];
  /** `GET /adjustments` answers the whole list, as a Paddle that ignores a filter would. */
  ignoresFilters: boolean;
  /** The query of each `GET /adjustments`, as sent. */
  adjustmentQueries: string[];
  /** Every call made, as `METHOD /path`. */
  calls: string[];
  /** The next answers, in order: a status to send in place of the real one. */
  next: number[];
  close(): Promise<void>;
}

/** An id in Paddle's shape: `prefix_` and 26 lower-case letters and digits. */
export const paddleId = (prefix: string) => `${prefix}_${randomBytes(20).toString('hex').slice(0, 26)}`;

export async function startPaddleStandIn(world: 'sandbox' | 'live' = 'sandbox'): Promise<PaddleStandIn> {
  const apiKey = `pdl_${world === 'sandbox' ? 'sdbx' : 'live'}_apikey_${paddleId('k').slice(2)}_${randomBytes(11).toString('hex')}_abc`;
  const stand: PaddleStandIn = {
    url: '',
    apiKey,
    secret: `pdl_ntfset_${randomBytes(12).toString('hex')}`,
    subscriptions: new Map(),
    transactions: new Map(),
    adjustments: [],
    ignoresFilters: false,
    adjustmentQueries: [],
    calls: [],
    next: [],
    close: async () => undefined,
  };
  const server: Server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
    request.on('end', () => {
      const send = (status: number, json: unknown) => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(JSON.stringify(json));
      };
      const path = new URL(request.url ?? '/', 'http://x').pathname;
      stand.calls.push(`${request.method} ${path}`);
      if (request.headers.authorization !== `Bearer ${apiKey}`) return send(403, { error: { type: 'request_error', code: 'forbidden' } });
      const forced = stand.next.shift();
      if (forced !== undefined) return send(forced, { error: { type: 'api_error', code: forced === 404 ? 'not_found' : 'internal_error' } });
      if (path === '/adjustments' && request.method === 'GET') {
        const query = new URL(request.url ?? '/', 'http://x').searchParams;
        stand.adjustmentQueries.push(query.toString());
        const among = (name: string, value: string | null) => stand.ignoresFilters || !query.get(name) || (value !== null && query.get(name)!.split(',').includes(value));
        const data = stand.adjustments.filter((one) => among('subscription_id', one.subscription_id) && among('action', one.action) && among('status', one.status));
        return send(200, { data, meta: { request_id: 'r', pagination: { per_page: Number(query.get('per_page') ?? 10), has_more: false } } });
      }
      const payment = /^\/transactions\/(txn_[a-z0-9]{26})$/.exec(path);
      if (payment && request.method === 'GET') {
        const txn = stand.transactions.get(payment[1]!);
        return txn ? send(200, { data: txn, meta: { request_id: 'r' } }) : send(404, { error: { type: 'request_error', code: 'not_found' } });
      }
      const read = /^\/subscriptions\/(sub_[a-z0-9]{26})$/.exec(path);
      const cancel = /^\/subscriptions\/(sub_[a-z0-9]{26})\/cancel$/.exec(path);
      const id = (read ?? cancel)?.[1];
      const sub = id ? stand.subscriptions.get(id) : undefined;
      if (!sub) return send(404, { error: { type: 'request_error', code: 'not_found' } });
      if (read && request.method === 'GET') return send(200, { data: sub, meta: { request_id: 'r' } });
      if (cancel && request.method === 'POST') {
        const { effective_from: when } = JSON.parse(body || '{}') as { effective_from?: string };
        if (sub.status === 'canceled') return send(400, { error: { type: 'request_error', code: 'subscription_locked_canceled' } });
        if (when === 'immediately') {
          sub.status = 'canceled';
          sub.scheduled_change = null;
          sub.current_billing_period = null;
        }
        sub.updated_at = new Date(Date.parse(sub.updated_at) + 1000).toISOString();
        return send(200, { data: sub, meta: { request_id: 'r' } });
      }
      send(404, { error: { type: 'request_error', code: 'not_found' } });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  stand.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  stand.close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return stand;
}

/** A subscription as Paddle holds one, on `priceId`, for `accountId` (the checkout's custom data). */
export function standInSubscription(priceId: string, accountId: string | null, over: Partial<StandInSubscription> = {}): StandInSubscription {
  const now = Date.now();
  return {
    id: paddleId('sub'),
    status: 'active',
    customer_id: paddleId('ctm'),
    custom_data: accountId ? { account_id: accountId } : null,
    items: [{ recurring: true, price: { id: priceId } }],
    current_billing_period: { starts_at: new Date(now).toISOString(), ends_at: new Date(now + 30 * 86_400_000).toISOString() },
    scheduled_change: null,
    discount: null,
    updated_at: new Date(now).toISOString(),
    ...over,
  };
}

/** A webhook as Paddle delivers it: the body and its `Paddle-Signature`, signed at `tsSeconds` (now unless said). */
export function webhook(secret: string, eventType: string, data: object, options: { eventId?: string; tsSeconds?: number; occurredAt?: string } = {}) {
  const body = JSON.stringify({
    event_id: options.eventId ?? paddleId('evt'),
    event_type: eventType,
    occurred_at: options.occurredAt ?? new Date().toISOString(),
    notification_id: paddleId('ntf'),
    data,
  });
  return { body, signature: signPaddle(body, secret, options.tsSeconds ?? Math.floor(Date.now() / 1000)) };
}

/** An approved adjustment on a subscription's payment, two hours old unless said: what `GET /adjustments` lists. */
export function standInAdjustment(subscriptionId: string | null, action: string, over: Partial<StandInAdjustment> = {}): StandInAdjustment {
  const at = new Date(Date.now() - 2 * 3_600_000).toISOString();
  return { id: paddleId('adj'), action, status: 'approved', type: 'full', transaction_id: paddleId('txn'), subscription_id: subscriptionId, totals: { total: '1500' }, created_at: at, updated_at: at, ...over };
}

/**
 * A subscription's payment of `grandTotal` (smallest unit) for the period ending at `endsAt`, with its approved
 * refunds of `refunds`. The adjustments Paddle would list with it (`include=adjustments`).
 */
export function standInTransaction(subscriptionId: string, grandTotal: string, endsAt: Date, refunds: Array<{ type: 'full' | 'partial'; total: string; status?: string }> = []): StandInTransaction {
  const id = paddleId('txn');
  return {
    id,
    status: 'completed',
    subscription_id: subscriptionId,
    billing_period: { starts_at: new Date(endsAt.getTime() - 30 * 86_400_000).toISOString(), ends_at: endsAt.toISOString() },
    details: { totals: { grand_total: grandTotal, currency_code: 'USD' } },
    adjustments: refunds.map((one) => ({ id: paddleId('adj'), action: 'refund', status: one.status ?? 'approved', type: one.type, transaction_id: id, totals: { total: one.total } })),
  };
}
