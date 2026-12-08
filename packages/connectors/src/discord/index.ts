// Everything the Discord folder offers outside it. `../index.ts` re-exports this file, so a change here never edits it.
export { DISCORD_DEFAULTS, DISCORD_SCOPES, discordConnector, type DiscordConfig } from './connector.js';
export { countDiscord, DISCORD_MAX_CHARACTERS, DISCORD_RULES } from './rules.js';
export { channelAddress, classifyDiscordAnswer, messageAddress } from './webhook.js';
