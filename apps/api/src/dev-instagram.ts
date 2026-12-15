import { startInstagramStandIn } from '@builtiz/connectors/testing';

/**
 * A stand-in Instagram for local demos, so Connect Instagram, Allow on Meta's page, and posting can be tried with no
 * real account and nothing appearing anywhere. Its sign-in page waits for a real press of Allow or Cancel, with the
 * account to share. Point the API and the worker at it with INSTAGRAM_DEV_URL, set INSTAGRAM_APP_ID,
 * INSTAGRAM_APP_SECRET and INSTAGRAM_CONFIG_ID to the values it prints, and INSTAGRAM_OFFERED to "on". It fetches each
 * image address it is given, as Meta does, and keeps everything in memory; `GET /ledger` lists what it published.
 */
if (process.env.NODE_ENV === 'production') throw new Error('The stand-in Instagram is for local demos only.');

const port = Number(process.env.INSTAGRAM_DEV_PORT ?? 4690);
const stand = await startInstagramStandIn({ port });
stand.autoAllow = false;
stand.addAccount('17841400000000001', 'maya.builds', 'Maya Chen');
stand.addAccount('17841400000000002', 'sam.ships', 'Sam Lee');
console.log(`[instagram stand-in] listening on ${stand.url}`);
console.log(`[instagram stand-in] INSTAGRAM_APP_ID=${stand.appId} INSTAGRAM_APP_SECRET=${stand.appSecret} INSTAGRAM_CONFIG_ID=${stand.configId}`);
console.log(`[instagram stand-in] what it published: ${stand.url}/ledger`);
