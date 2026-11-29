import { startThreadsStandIn } from '@builtiz/connectors/testing';

/**
 * A stand-in Threads for local demos, so the whole path (Connect Threads, Allow on its page, schedule, post, reconnect)
 * can be tried with no real account and nothing appearing anywhere. Its sign-in page waits for a real press of Allow
 * or Cancel. Point the API and the worker at it with THREADS_DEV_URL, and set THREADS_APP_ID and THREADS_APP_SECRET to
 * the two values it prints. It keeps everything in memory and forgets it when it stops; `GET /ledger` lists what it
 * posted, and `POST /control/next?step=lost_reply` (or `limited`, `refused`, `revoked`, …) scripts the next publish.
 */
if (process.env.NODE_ENV === 'production') throw new Error('The stand-in Threads is for local demos only.');

const port = Number(process.env.THREADS_DEV_PORT ?? 4660);
const stand = await startThreadsStandIn({ port });
stand.autoAllow = false;
// A text container takes a moment, as on Threads.
stand.containerReadyMs = 1_500;
stand.addPerson('17841400000000001', 'demo.builder', 'Demo Builder');
stand.addPerson('17841400000000002', 'second.person', 'Second Person', { private: true });
console.log(`[threads stand-in] listening on ${stand.url}`);
console.log(`[threads stand-in] THREADS_APP_ID=${stand.appId} THREADS_APP_SECRET=${stand.appSecret}`);
console.log(`[threads stand-in] what it posted: ${stand.url}/ledger`);
