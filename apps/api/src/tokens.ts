// Explicit injection tokens. Constructors use @Inject(TOKEN), so dependency
// injection does not rely on emitted type metadata (test runners skip it).
export const DB = Symbol('DB');
export const QUEUE = Symbol('QUEUE');
export const SIGN_IN = Symbol('SIGN_IN');
export const SIGN_IN_CONFIG = Symbol('SIGN_IN_CONFIG');
export const MAILER = Symbol('MAILER');
/** How long the status check's answer is kept, in milliseconds (0: never). */
export const STATUS_KEPT_MS = Symbol('STATUS_KEPT_MS');
export const NETWORKS = Symbol('NETWORKS');
export const ANALYTICS_SWITCH = Symbol('ANALYTICS_SWITCH');
/** Where uploaded files are kept, or null on a copy with no storage settings (text only). */
export const STORAGE = Symbol('STORAGE');
/** Tests only: the size of a video upload's parts, in place of 16 MiB. */
export const VIDEO_PART_BYTES_TOKEN = Symbol('VIDEO_PART_BYTES');

export const SANDBOX_CHECKOUT = Symbol('SANDBOX_CHECKOUT');
