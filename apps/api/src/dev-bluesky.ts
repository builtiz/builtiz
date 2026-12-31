// Not `/testing`, which loads every stand-in: the image keeps this one only, for the demo (Dockerfile).
import { startBlueskyStandIn } from '@builtiz/connectors/testing/bluesky';

/**
 * A stand-in Bluesky server for local demos, so the whole path (connect,
 * schedule, post, reconnect) can be tried with no real account and nothing
 * appearing anywhere. Point the API and the worker at it with BLUESKY_DEV_URL.
 * It keeps everything in memory and forgets it when it stops.
 */
if (process.env.NODE_ENV === 'production') throw new Error('The stand-in Bluesky server is for local demos only.');

const port = Number(process.env.BLUESKY_DEV_PORT ?? 4010);
const appPassword = 'abcd-efgh-ijkl-mnop';
const stand = await startBlueskyStandIn({ port });
for (const [handle, name] of [
  ['demo.bsky.social', 'Demo Builder'],
  ['second.bsky.social', 'Second Account'],
] as const) {
  stand.addAccount(handle, appPassword, name);
}
console.log(`[bluesky stand-in] listening on ${stand.url}`);
console.log(`[bluesky stand-in] handles: demo.bsky.social, second.bsky.social. App password for both: ${appPassword}`);
console.log(`[bluesky stand-in] a page to link to: ${stand.pageUrl}`);
