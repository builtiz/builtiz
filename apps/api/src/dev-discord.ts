import { startDiscordStandIn } from '@builtiz/connectors/testing';

/**
 * A stand-in Discord for local demos, so the whole path (Connect Discord, pick a channel on its page, name it,
 * schedule, post, disconnect) can be tried with no real server and nothing appearing anywhere. Its page waits for a
 * real press of Authorize or Cancel. Point the API and the worker at it with DISCORD_DEV_URL, and set
 * DISCORD_POSTING_CLIENT_ID and DISCORD_POSTING_CLIENT_SECRET to the two values it prints. It keeps everything in
 * memory; `GET /ledger` lists what it posted, and `POST /control/next?step=lost_reply` (or `limited`, `refused`,
 * `forbidden`, `error_unsent`) scripts the next send. `POST /control/delete-webhooks` deletes every webhook.
 */
if (process.env.NODE_ENV === 'production') throw new Error('The stand-in Discord is for local demos only.');

const port = Number(process.env.DISCORD_DEV_PORT ?? 4670);
const stand = await startDiscordStandIn({ port });
stand.autoAllow = false;
stand.addChannel('releases');
stand.addChannel('general');
console.log(`[discord stand-in] listening on ${stand.url}`);
console.log(`[discord stand-in] DISCORD_POSTING_CLIENT_ID=${stand.clientId} DISCORD_POSTING_CLIENT_SECRET=${stand.clientSecret}`);
console.log(`[discord stand-in] what it posted: ${stand.url}/ledger`);
