import { blueskyConnector } from './bluesky/connector.js';
import { BLUESKY_DEFAULTS, type BlueskyConfig } from './bluesky/identity.js';
import type { Connector } from './contract.js';
import { LINKEDIN_DEFAULTS, linkedinConnector, type LinkedInConfig } from './linkedin/connector.js';
import type { Network } from './rules.js';

export * from './contract.js';
export * from './rules.js';
export { blueskyConnector, classifyCreate, pictureAddress } from './bluesky/connector.js';
export { isHandle, readHandle, type BlueskyConfig } from './bluesky/identity.js';
export { findMarks } from './bluesky/text.js';
export { newTid, isTid } from './bluesky/tid.js';
export { buildLinkPreview, readPage } from './link-preview.js';
export { classifyLinkedInCreate, LINKEDIN_DEFAULTS, LINKEDIN_SCOPES, linkedinConnector, postAddress, type LinkedInConfig } from './linkedin/connector.js';
export { toLittleText } from './linkedin/text.js';

export interface ConnectorsConfig {
  bluesky?: Partial<BlueskyConfig>;
  /** LinkedIn's app id and secret come from the environment; without them LinkedIn is not offered. */
  linkedin?: Partial<LinkedInConfig>;
}

/**
 * Every network Builtiz can post to, by name. A new network is one folder
 * here, one line in this list and its rules in `rules.ts`; the engine reads
 * this list and names no network itself.
 */
export function connectors(config: ConnectorsConfig = {}): Record<Network, Connector> {
  return {
    bluesky: blueskyConnector({ ...BLUESKY_DEFAULTS, ...config.bluesky }),
    linkedin: linkedinConnector({ clientId: '', clientSecret: '', ...LINKEDIN_DEFAULTS, ...config.linkedin }),
  };
}
