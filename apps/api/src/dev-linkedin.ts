import { startLinkedInStandIn } from '@builtiz/connectors/testing';

/**
 * A stand-in LinkedIn for local demos, so the whole path (Connect LinkedIn, Allow on its page, schedule, post,
 * reconnect) can be tried with no real account and nothing appearing anywhere. Its sign-in page waits for a
 * real press of Allow or Cancel. Point the API and the worker at it with LINKEDIN_DEV_URL, and set
 * LINKEDIN_POSTING_CLIENT_ID and LINKEDIN_POSTING_CLIENT_SECRET to the two values it prints. It keeps
 * everything in memory and forgets it when it stops; `GET /ledger` lists what it posted.
 */
if (process.env.NODE_ENV === 'production') throw new Error('The stand-in LinkedIn is for local demos only.');

const port = Number(process.env.LINKEDIN_DEV_PORT ?? 4011);
const stand = await startLinkedInStandIn({ port });
stand.autoAllow = false;
stand.addPerson('demo01', 'Demo Builder');
stand.addPerson('second02', 'Second Person');
console.log(`[linkedin stand-in] listening on ${stand.url}`);
console.log(`[linkedin stand-in] LINKEDIN_POSTING_CLIENT_ID=${stand.clientId} LINKEDIN_POSTING_CLIENT_SECRET=${stand.clientSecret}`);
console.log(`[linkedin stand-in] what it posted: ${stand.url}/ledger. A page to link to: ${stand.pageUrl}`);
