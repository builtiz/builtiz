import { startTikTokStandIn } from '@builtiz/connectors/testing';

/**
 * A stand-in TikTok for local demos, so Connect TikTok, Allow on its page, and posting can be tried with no real
 * account and nothing appearing anywhere. Its sign-in page waits for a real press of Allow or Cancel. Point the API and
 * the worker at it with TIKTOK_DEV_URL, set TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET to the two values it prints, and
 * TIKTOK_OFFERED to "on". It fetches each media address it is given, as TikTok does, and keeps everything in memory;
 * `GET /ledger` lists what it was asked to post.
 */
if (process.env.NODE_ENV === 'production') throw new Error('The stand-in TikTok is for local demos only.');

const port = Number(process.env.TIKTOK_DEV_PORT ?? 4680);
const stand = await startTikTokStandIn({ port, fetchMedia: true });
console.log(`[tiktok stand-in] listening on ${stand.url}`);
console.log(`[tiktok stand-in] TIKTOK_CLIENT_KEY=${stand.clientKey} TIKTOK_CLIENT_SECRET=${stand.clientSecret}`);
console.log(`[tiktok stand-in] what it was asked to post: ${stand.url}/ledger`);
