import { SignInEnded, type Connector, type Found, type Outcome } from '../contract.js';
import type { NetworkRules } from '../rules.js';

/** What the next create call on the fake network does. */
export type FakeCreate = 'ok' | 'lost_reply' | 'unknown_unsent' | 'not_sent' | 'expired' | 'limited' | 'refused' | 'takedown';

/**
 * A connector for a network that does not exist, in memory. It stands in for
 * X and LinkedIn in the shared tests: with `check: 'none'` it behaves like a
 * network that cannot read a post back, which Bluesky never does.
 */
export class FakeConnector implements Connector {
  readonly network = 'bluesky' as const;
  readonly rules: NetworkRules;
  readonly stored: string[] = [];
  creates = 0;
  refreshes = 0;
  signedIn = true;
  /** Each connect gives a new pass, as a real network does. */
  connects = 0;
  private readonly script: FakeCreate[] = [];
  private keys = 0;

  constructor(check: 'exact' | 'none' = 'exact') {
    this.rules = { name: 'Fake', text: { max: 280, count: 'seen' }, linkPreview: 'none', check, signIn: 'app-password', renewal: 'builtiz', readOn: '2026-11-22' };
  }

  next(...steps: FakeCreate[]): this {
    this.script.push(...steps);
    return this;
  }

  newPostKey(): string {
    this.keys += 1;
    return `fake-key-${Date.now()}-${this.keys}`;
  }

  async connect(input: { handle: string }) {
    return { account: { networkAccountId: `fake:${input.handle}`, handle: input.handle, name: '', serverUrl: '' }, secrets: { pass: `fake-pass-connect-${(this.connects += 1)}` }, signInEndsAt: null };
  }

  needsRefresh(secrets: Record<string, string>): boolean {
    return secrets.pass === 'ended';
  }

  async refresh() {
    this.refreshes += 1;
    if (!this.signedIn) throw new SignInEnded('needs_reconnecting', 'fake refresh refused');
    return { pass: `fake-pass-${this.refreshes + 1}` };
  }

  async signOut() {}

  async prepare(_ctx: unknown, content: { text: string }) {
    return { prepared: { text: content.text } };
  }

  async publish(_ctx: unknown, _prepared: unknown, postKey: string): Promise<Outcome> {
    this.creates += 1;
    const found = { externalId: `fake:${postKey}`, url: `https://fake.example/${postKey}` };
    switch (this.script.shift() ?? 'ok') {
      case 'ok':
        this.stored.push(postKey);
        return { kind: 'posted', ...found };
      case 'lost_reply':
        this.stored.push(postKey);
        return { kind: 'unknown', detail: 'socket hang up' };
      case 'unknown_unsent':
        return { kind: 'unknown', detail: 'answered 503' };
      case 'not_sent':
        return { kind: 'not_sent', detail: 'connect ECONNREFUSED' };
      case 'expired':
        return { kind: 'auth', expired: true, problem: 'needs_reconnecting', detail: 'pass ended' };
      case 'limited':
        return { kind: 'limited', retryAt: new Date(Date.now() + 600_000), detail: 'answered 429' };
      case 'refused':
        return { kind: 'rejected', problem: 'refused', detail: 'answered 400' };
      case 'takedown':
        return { kind: 'auth', expired: false, problem: 'account_cannot_post', detail: 'answered 401 AccountTakedown' };
    }
  }

  async findPost(_ctx: unknown, postKey: string): Promise<Found | 'absent' | 'cannot_check'> {
    if (this.rules.check === 'none') return 'cannot_check';
    return this.stored.includes(postKey) ? { externalId: `fake:${postKey}`, url: `https://fake.example/${postKey}` } : 'absent';
  }
}
