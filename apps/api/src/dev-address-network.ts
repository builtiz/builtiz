import { startAddressNetwork } from '@builtiz/connectors/testing';

/**
 * A made-up network that signs in by address, for local demos of the connect by address before Mastodon is built.
 * Point the API and the worker at it with ADDRESS_NETWORK_DEMO_URL: it takes Mastodon's place on the screens.
 * Type any address such as @maya@big.example (big.example takes 1,000 characters, any other server 500;
 * @nobody@… is not found; down.example never answers). Each account takes 3 posts a day, to show a check before
 * Schedule. It keeps everything in memory and forgets it when it stops.
 */
if (process.env.NODE_ENV === 'production') throw new Error('The made-up address network is for local demos only.');

const port = Number(process.env.ADDRESS_NETWORK_PORT ?? 4630);
const stand = await startAddressNetwork(port);
console.log(`[address network] listening on ${stand.url}`);
console.log(`[address network] ADDRESS_NETWORK_DEMO_URL=${stand.url}`);
