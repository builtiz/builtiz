// Explicit injection tokens. Constructors use @Inject(TOKEN), so dependency
// injection does not rely on emitted type metadata (test runners skip it).
export const DB = Symbol('DB');
export const QUEUE = Symbol('QUEUE');
