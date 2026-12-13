// Explicit injection tokens. Constructors use @Inject(TOKEN), so dependency
// injection does not rely on emitted type metadata (test runners skip it).
export const DB = Symbol('DB');
export const QUEUE = Symbol('QUEUE');
export const SIGN_IN = Symbol('SIGN_IN');
export const SIGN_IN_CONFIG = Symbol('SIGN_IN_CONFIG');
export const MAILER = Symbol('MAILER');
export const NETWORKS = Symbol('NETWORKS');
export const ANALYTICS_SWITCH = Symbol('ANALYTICS_SWITCH');
/** Where uploaded files are kept, or null on a copy with no storage settings (text only). */
export const STORAGE = Symbol('STORAGE');
