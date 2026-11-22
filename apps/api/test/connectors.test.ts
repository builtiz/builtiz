import { blueskyHarness, describeConnector, fakeHarness } from './connector-suite.js';

// Bluesky, against a stand-in Bluesky server.
describeConnector('Bluesky', blueskyHarness);
// A network that reads a post back exactly, and one that cannot check at all (as LinkedIn cannot):
// the contract is proven for both before such a network is built.
describeConnector('a network with an exact check', () => fakeHarness('exact'));
describeConnector('a network that cannot check', () => fakeHarness('none'));
