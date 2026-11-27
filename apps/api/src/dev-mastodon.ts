import { startMastodonStandIn } from '@builtiz/connectors/testing';

/**
 * A stand-in Mastodon for local demos, so the whole path (Connect Mastodon by address, Authorize on the server's page,
 * schedule, post, reconnect, disconnect) can be tried with no real account and nothing appearing anywhere. One
 * process stands in for every server. Point the API and the worker at it with MASTODON_DEV_URL; it needs no app
 * values. Type any address: @maya@mastodon.social (500 characters), @maya@big.example (1,000), @maya@old.example (a
 * server older than 4.3), @maya@alias.example (its accounts live on another host), @nobody@… (no such account),
 * @maya@down.example (never answers). It keeps everything in memory and forgets it when it stops; `GET /ledger`
 * lists what it posted, and `POST /next?step=lost_reply` (or error_after, error_unsent, limited, unavailable,
 * refused, disabled, expired) scripts the next post.
 */
if (process.env.NODE_ENV === 'production') throw new Error('The stand-in Mastodon is for local demos only.');

const port = Number(process.env.MASTODON_DEV_PORT ?? 4650);
const stand = await startMastodonStandIn({ port });
stand.autoAllow = false;
console.log(`[mastodon stand-in] listening on ${stand.url}`);
console.log(`[mastodon stand-in] MASTODON_DEV_URL=${stand.url}`);
console.log(`[mastodon stand-in] what it posted: ${stand.url}/ledger`);
