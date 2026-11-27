// Everything the Threads folder offers outside it. `../index.ts` re-exports this file, so a change here never edits it.
export { classifyThreadsAnswer, THREADS_DEFAULTS, THREADS_SCOPES, threadsConnector, threadsLinks, type ThreadsConfig } from './connector.js';
export { THREADS_LINK_MAX, THREADS_RULES, THREADS_TEXT_MAX, threadsCount } from './rules.js';
