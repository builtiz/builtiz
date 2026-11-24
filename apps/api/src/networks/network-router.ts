import { SignInEnded, type Connector, type Outcome, type Prepared, type Secrets } from '@builtiz/connectors';
import { posts, type Database, type Post, type SocialAccountRow } from '@builtiz/db';
import { eq, sql } from 'drizzle-orm';
import { SendError } from '../http-client.js';
import type { NetworkAdapter } from '../publisher.js';
import { asNetworkAccount, freshSecrets, markNeedsReconnecting, readForPosting, type Networks } from './social-accounts.js';

/** What `prepare` hands to `publish` for one post. */
interface Ready {
  account: SocialAccountRow;
  connector: Connector;
  secrets: Secrets;
  prepared: Prepared;
  postKey: string;
  /** Set when an earlier try already reached the network: the post is there, so nothing is sent. */
  already?: { externalId: string; url: string };
}

/** How long the extras of a post (mentions looked up, a link preview) may take before it is sent without them. */
const PREPARE_MS = 30_000;

const text = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Hands each post to its network. A post with a social account goes through
 * that network's connector; a post with none goes to Builtiz's test network
 * (`fallback`), exactly as before a social account could be connected.
 *
 * The publisher's claim and its outcomes are untouched: this is the publisher's
 * one network, and it answers in the publisher's own terms. It names no network.
 */
export function networkRouter(db: Database, networks: Networks, fallback: NetworkAdapter): NetworkAdapter {
  const fail = (outcome: Exclude<Outcome, { kind: 'posted' }>): SendError => {
    switch (outcome.kind) {
      case 'not_sent':
        return new SendError('not_sent', outcome.detail);
      case 'unknown':
        return new SendError('unknown', outcome.detail);
      case 'rejected':
        return new SendError('rejected', outcome.detail, undefined, { problem: outcome.problem });
      case 'auth':
        return new SendError('auth', outcome.detail, undefined, { problem: outcome.problem });
      case 'limited':
        return new SendError('limited', outcome.detail, undefined, { problem: 'limited', retryAt: outcome.retryAt });
    }
  };

  /** The account's sign-in, renewed when due. A refusal for good marks the account and puts the post on hold. */
  async function signIn(account: SocialAccountRow, after?: Secrets): Promise<Secrets> {
    let secrets: Secrets | undefined;
    try {
      secrets = await freshSecrets(db, networks, account, after);
    } catch (error) {
      if (error instanceof SignInEnded) {
        await markNeedsReconnecting(db, account.id, error.problem, undefined, networks.onNeedsReconnecting);
        throw new SendError('auth', error.message, undefined, { problem: error.problem });
      }
      // A renewal that failed for another reason sent no post: try again later.
      throw new SendError('not_sent', `the sign-in could not be renewed: ${text(error)}`);
    }
    if (!secrets) throw new SendError('auth', 'no sign-in is stored for this social account', undefined, { problem: 'needs_reconnecting' });
    return secrets;
  }

  return {
    name: 'networks',

    async prepare(post: Post, signal?: AbortSignal): Promise<unknown> {
      if (!post.socialAccountId) return fallback.prepare?.(post, signal);
      const account = await readForPosting(db, post.socialAccountId);
      if (!account || account.status !== 'connected') {
        const problem = account?.status === 'needs_reconnecting' && account.problem === 'account_cannot_post' ? 'account_cannot_post' : account?.status === 'disconnected' || !account ? 'disconnected' : 'needs_reconnecting';
        throw new SendError('auth', `the social account is ${account?.status ?? 'gone'}`, undefined, { problem });
      }
      const connector = networks.connectors[account.network];
      // A sign-in the network stops accepting on a known date (LinkedIn's) is not sent into a refusal: past that
      // date the account needs reconnecting now, and its posts go on hold, before anything leaves this machine.
      if (account.signInEndsAt && account.signInEndsAt.getTime() <= networks.base.now().getTime()) {
        await markNeedsReconnecting(db, account.id, 'needs_reconnecting', undefined, networks.onNeedsReconnecting, true);
        throw new SendError('auth', 'the sign-in reached its end date', undefined, { problem: 'needs_reconnecting' });
      }
      const secrets = await signIn(account);
      // The key is chosen once and saved before anything is sent. Every later try uses the same key.
      const [keyed] = await db
        .update(posts)
        .set({ postKey: sql`coalesce(${posts.postKey}, ${connector.newPostKey()})` })
        .where(eq(posts.id, post.id))
        .returning({ postKey: posts.postKey });
      const postKey = keyed?.postKey;
      if (!postKey) throw new SendError('not_sent', 'the post is gone');
      const ctx = { ...networks.base, account: asNetworkAccount(account), secrets };
      const ready: Ready = { account, connector, secrets, prepared: {}, postKey };
      // An earlier try may have reached the network (a send that was put back after a limit, a run that was
      // lost). Where the network can say exactly, ask before sending: a post that is already there is never sent again.
      if (post.attempts > 1 && connector.rules.check === 'exact') {
        let found;
        try {
          found = await connector.findPost(ctx, postKey);
        } catch (error) {
          throw new SendError('not_sent', `could not check for an earlier send: ${text(error)}`);
        }
        if (found !== 'absent' && found !== 'cannot_check') return { ...ready, already: found } satisfies Ready;
      }
      // Preparing reads other sites (a mentioned handle, a linked page). They get 30 seconds between them. After
      // that the connector stops asking and the post is sent without what was not found in time: a mention
      // stays plain text, a link has no preview. A slow site never holds a post back.
      const deadline = AbortSignal.timeout(PREPARE_MS);
      const result = await connector.prepare(ctx, { text: post.text }, signal ? AbortSignal.any([signal, deadline]) : deadline);
      if ('kind' in result) throw fail(result);
      return { ...ready, prepared: result.prepared } satisfies Ready;
    },

    async publish(post: Post, signal?: AbortSignal, prepared?: unknown): Promise<{ externalId: string; url?: string }> {
      if (!post.socialAccountId) return fallback.publish(post, signal, prepared);
      const ready = prepared as Ready;
      if (ready.already) return ready.already;
      const ctx = { ...networks.base, account: asNetworkAccount(ready.account), secrets: ready.secrets };
      let used = ready.secrets;
      let outcome = await ready.connector.publish(ctx, ready.prepared, ready.postKey, signal);
      // The pass ended between the renewal check and the send. The network says so before it writes anything,
      // so renewing and sending once more cannot post twice (decided 19 Nov, case 1).
      if (outcome.kind === 'auth' && outcome.expired) {
        used = await signIn(ready.account, ready.secrets);
        outcome = await ready.connector.publish({ ...ctx, secrets: used }, ready.prepared, ready.postKey, signal);
        if (outcome.kind === 'auth' && outcome.expired) outcome = { ...outcome, expired: false };
      }
      if (outcome.kind === 'posted') return { externalId: outcome.externalId, url: outcome.url };
      if (outcome.kind === 'auth') {
        // Only while the refused sign-in is still the stored one. If the person reconnected meanwhile, nothing
        // is marked and the post is tried again with the new sign-in: the refusal came before any write.
        const marked = networks.keys ? await markNeedsReconnecting(db, ready.account.id, outcome.problem, { secrets: used, keys: networks.keys }, networks.onNeedsReconnecting) : true;
        if (!marked) throw new SendError('not_sent', 'the sign-in was replaced while this post was being sent');
      }
      // A network that cannot be asked (LinkedIn): only the person can say whether it posted, so they are asked now.
      if (outcome.kind === 'unknown' && ready.connector.rules.check === 'none') throw new SendError('unknown', outcome.detail, undefined, { problem: 'unclear' });
      throw fail(outcome);
    },

    async findPost(post: Post) {
      if (!post.socialAccountId) return fallback.findPost ? fallback.findPost(post) : 'cannot_check';
      // No key means nothing was ever sent for this post.
      if (!post.postKey) return 'absent';
      const account = await readForPosting(db, post.socialAccountId);
      if (!account) return 'cannot_check';
      return networks.connectors[account.network].findPost({ ...networks.base, account: asNetworkAccount(account) }, post.postKey);
    },
  };
}
