// Everything the Mastodon folder offers outside it. `../index.ts` re-exports this file, so a change here never edits it.
export { classifyMastodonUpload, MASTODON_DEFAULTS, MASTODON_SCOPES, mastodonConnector, mastodonOutcome, plainWords, type MastodonConfig, type OwnHosts } from './connector.js';
export { countMastodon, MASTODON_RULES, MASTODON_URL_CHARS } from './rules.js';
