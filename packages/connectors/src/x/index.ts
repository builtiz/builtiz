// Everything the X folder offers outside it. `../index.ts` re-exports this file, so a change here never edits it.
export { classifyXCreate, classifyXUpload, matchesXText, X_DEFAULTS, X_SCOPES, xConnector, xPostAddress, xScheduleCheck, type XConfig } from './connector.js';
export { X_RULES } from './rules.js';
export { X_LINK_WEIGHT, xCountsAsLinkPost, xLinks, xLinkSpans, xWeightedLength } from './count.js';
