import { blueskyHarness, describeConnector, fakeHarness, linkedinHarness } from './connector-suite.js';

// Bluesky, against a stand-in Bluesky server.
// Bluesky takes images, so it runs the shared image cases too.
describeConnector('Bluesky', blueskyHarness, { images: true });
// A network that reads a post back exactly, and one that cannot check at all (as LinkedIn cannot):
// the contract is proven for both before such a network is built.
describeConnector('a network with an exact check', () => fakeHarness('exact'));
describeConnector('a network that cannot check', () => fakeHarness('none'));
// A network read back by its words among the account's newest posts (X; Mastodon after its key's hour), and one that
// names each post itself before publishing (Threads' container), checked exactly by that name.
describeConnector('a network checked by its words', () => fakeHarness('words'));
describeConnector('a network that names the post itself', () => fakeHarness('exact', { networkKey: true }));
// A network that takes images and keeps an upload for a retry (as X and Mastodon state they do; Bluesky keeps none).
describeConnector('a network that takes images and keeps an upload', () => fakeHarness('exact', { images: { max: 4, maxBytes: 1_000_000, descriptionMax: 1000, gif: 'no', keptSeconds: 3600 } }), { images: true });
// LinkedIn, against a stand-in LinkedIn: signs in on its own page, cannot check, and cannot renew.
describeConnector('LinkedIn', linkedinHarness, { images: true });
