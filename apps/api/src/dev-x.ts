import { startXStandIn } from '@builtiz/connectors/testing';

/**
 * A stand-in X for local demos, so the whole path (Connect X, Authorize on its page, schedule, post, a lost
 * reply, reconnect) can be tried with no real account, no cost and nothing appearing anywhere. Its sign-in page
 * waits for a real press of "Authorize app" or Cancel. Point the API and the worker at it with X_DEV_URL, and set
 * X_POSTING_CLIENT_ID and X_POSTING_CLIENT_SECRET to the two values it prints. It keeps everything in memory and
 * forgets it when it stops; `GET /ledger` lists what it posted and what real X would have billed.
 * `POST /control/next?step=lost_reply` (or `credits`, `limited`, `spam`, …) scripts the next post.
 */
if (process.env.NODE_ENV === 'production') throw new Error('The stand-in X is for local demos only.');

const port = Number(process.env.X_DEV_PORT ?? 4640);
const stand = await startXStandIn({ port });
stand.autoAllow = false;
stand.addPerson('1860000000000000001', 'maya_builds', 'Maya Chen');
stand.addPerson('1860000000000000002', 'maya_two', 'Maya, second account');
console.log(`[x stand-in] listening on ${stand.url}`);
console.log(`[x stand-in] X_POSTING_CLIENT_ID=${stand.clientId} X_POSTING_CLIENT_SECRET=${stand.clientSecret}`);
console.log(`[x stand-in] what it posted and billed: ${stand.url}/ledger`);
