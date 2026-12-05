/**
 * Error reports at Sentry, from the API and the worker. The only file that imports Sentry's server SDK.
 *
 * Off without `SENTRY_DSN` (set only on the hosted copy's production): Sentry's code is never even loaded, and
 * `reportError` does nothing. With it, Sentry starts with none of its default integrations, so it patches no HTTP
 * client, fetch or database driver, adds no header to a call Builtiz makes to a network, and leaves Node's own
 * handling of a crash alone (its unhandled-rejection integration would turn a crash into a warning).
 *
 * What is sent is rebuilt from an allowlist (`scrubEvent`): each error's type and its code (a Postgres or system
 * code), where it happened, and the stack's file names, functions and lines. Never an error's message (a database
 * error can quote a row: a post's words), a request, a person, a variable, a breadcrumb or a log line.
 * Each report writes its Sentry id to our log, so a report and the log can be matched.
 */
import type { ErrorEvent, EventHint, StackFrame } from '@sentry/nestjs';

/** Where an error happened: the API (with its route, when known) or one of the worker's jobs. */
export interface ErrorPlace {
  where: 'api' | 'worker';
  /** A route pattern (`POST /api/drafts/:id`) or a job name (`publish`); never an address with ids or a query in it. */
  route?: string;
}

type Sentry = typeof import('@sentry/nestjs');

let sentry: Sentry | undefined;

/** True once `startErrorReports` has started Sentry (`SENTRY_DSN` is set). */
export function errorReportsOn(): boolean {
  return sentry !== undefined;
}

/**
 * Starts Sentry when `SENTRY_DSN` is set; does nothing otherwise. Call once, first thing in `main`.
 * A DSN Sentry cannot read stops the start, as any other bad setting does.
 */
export async function startErrorReports(env: NodeJS.ProcessEnv, where: ErrorPlace['where']): Promise<void> {
  const dsn = env.SENTRY_DSN?.trim();
  if (!dsn || sentry) return;
  const loaded = await import('@sentry/nestjs');
  const client = loaded.init({
    dsn,
    // Nothing Sentry would add by itself: no HTTP, fetch or database patches, no console or request capture,
    // no sessions, no process handlers. Only the error's causes, and the same error sent twice in a row sent once.
    defaultIntegrations: false,
    integrations: [loaded.linkedErrorsIntegration(), loaded.dedupeIntegration()],
    sendClientReports: false,
    // Every field set: Sentry's defaults collect much of this, local variables included.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
      frameContextLines: 0,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
    },
    maxBreadcrumbs: 0,
    // A call to Sentry that hangs never holds anything: the SDK sends in the background, and `closeErrorReports`
    // waits at most this long when the process stops.
    shutdownTimeout: 2_000,
    beforeSend: (event, hint) => scrubEvent(event, hint),
    beforeBreadcrumb: () => null,
  });
  if (!client) throw new Error('SENTRY_DSN is set but Sentry did not start. Check the value, or unset it.');
  sentry = loaded;
  console.log(`[errors] reporting errors from the ${where} to Sentry`);
}

/**
 * Reports an error that Builtiz did not expect. Returns at once and never throws. Does nothing without `SENTRY_DSN`.
 * The caller still handles the error as before: this only reports it.
 */
export function reportError(error: unknown, place: ErrorPlace): void {
  if (!sentry) return;
  try {
    const tags: Record<string, string> = { where: place.where };
    if (place.route) tags.route = place.route;
    const id = sentry.captureException(error, { tags });
    console.error(`[errors] ${place.where}${place.route ? ` ${place.route}` : ''}: ${typeOf(error)}${codeLabel(codesOf(error)[0])} reported as ${id}`);
  } catch {
    // Reporting is never a reason for anything else to fail.
  }
}

/**
 * Runs one of the worker's jobs and reports an error it did not expect, then throws it on as before, so the queue
 * handles the job exactly as it did without reports. An error from a job stopped for shutdown is not reported.
 */
export async function reportedJob<T>(job: 'publish' | 'check' | 'sweep', run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!signal?.aborted) reportError(error, { where: 'worker', route: job });
    throw error;
  }
}

/** Sends what is waiting, for at most `timeoutMs`, then stops Sentry. Never throws; does nothing when off. */
export async function closeErrorReports(timeoutMs = 2_000): Promise<void> {
  const loaded = sentry;
  if (!loaded) return;
  sentry = undefined;
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
    timer.unref();
  });
  await Promise.race([loaded.close(timeoutMs).then(() => undefined, () => undefined), late]);
  clearTimeout(timer);
}

/** A type name as code writes it, short. Anything else is reported as `Error`. */
const TYPE_NAME = /^[A-Za-z_$][\w$]{0,79}$/;
/** A Postgres SQLSTATE (`23505`, `42P01`) or a system code (`ECONNRESET`, `ERR_STREAM_DESTROYED`). */
const CODE = /^(?:[0-9A-Z]{5}|[A-Z][A-Z0-9_]{1,59})$/;
/** Our own tags, and the forms their values take. */
const TAG_VALUE: Record<string, RegExp> = {
  where: /^(?:api|worker)$/,
  route: /^(?:(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) \/[\w/:.-]{0,120}|[a-z][a-z-]{0,40})$/,
};

/**
 * The event Sentry sends, rebuilt from an allowlist. Exported for its tests.
 * Kept: the event's id, time, level, platform, environment, release and SDK; each error's type and code, and how
 * it was caught; each stack frame's file, function, module and position; our `where` and `route` tags.
 * Everything else is left out: messages, requests, the person, variables, contexts, breadcrumbs, extra data.
 */
export function scrubEvent(event: ErrorEvent, hint: EventHint): ErrorEvent {
  const chain = errorChain(hint.originalException);
  const values = event.exception?.values ?? [];
  const exceptionValues = values.map((value, index) => {
    // Sentry lists the deepest cause first and the error thrown last, as `errorChain` does in reverse.
    const original = values.length === chain.length ? chain[chain.length - 1 - index] : index === values.length - 1 ? chain[0] : undefined;
    const code = codeOf(original);
    const frames = value.stacktrace?.frames?.map(scrubFrame);
    return {
      type: original !== undefined && !(original instanceof Error) ? 'NonError' : TYPE_NAME.test(value.type ?? '') ? value.type : 'Error',
      value: code ? `code ${code}` : '',
      ...(value.mechanism ? { mechanism: { type: String(value.mechanism.type).slice(0, 80), handled: value.mechanism.handled ?? true } } : {}),
      ...(frames ? { stacktrace: { frames } } : {}),
    };
  });
  const tags: Record<string, string> = {};
  for (const [name, pattern] of Object.entries(TAG_VALUE)) {
    const value = event.tags?.[name];
    if (typeof value === 'string' && pattern.test(value)) tags[name] = value;
  }
  const scrubbed: ErrorEvent = { type: undefined };
  if (event.event_id) scrubbed.event_id = event.event_id;
  if (event.timestamp !== undefined) scrubbed.timestamp = event.timestamp;
  if (event.level) scrubbed.level = event.level;
  if (event.platform) scrubbed.platform = event.platform;
  if (event.environment) scrubbed.environment = event.environment;
  if (event.release) scrubbed.release = event.release;
  if (event.sdk) scrubbed.sdk = { name: event.sdk.name, version: event.sdk.version };
  if (exceptionValues.length > 0) scrubbed.exception = { values: exceptionValues };
  if (Object.keys(tags).length > 0) scrubbed.tags = tags;
  // `type: undefined` is how Sentry marks an error event; the key itself is not sent.
  delete scrubbed.type;
  return scrubbed;
}

function scrubFrame(frame: StackFrame): StackFrame {
  const kept: StackFrame = {};
  if (frame.filename) kept.filename = frame.filename.replace(/[?#].*$/, '');
  if (frame.module) kept.module = frame.module;
  if (frame.function) kept.function = frame.function.slice(0, 200);
  if (frame.lineno !== undefined) kept.lineno = frame.lineno;
  if (frame.colno !== undefined) kept.colno = frame.colno;
  if (frame.in_app !== undefined) kept.in_app = frame.in_app;
  return kept;
}

/** The error and its causes, the thrown one first, at most 5. */
function errorChain(error: unknown): unknown[] {
  const chain: unknown[] = [];
  for (let at: unknown = error; at !== undefined && at !== null && chain.length < 5; at = at instanceof Error ? at.cause : undefined) {
    chain.push(at);
    if (!(at instanceof Error)) break;
  }
  return chain;
}

/** An error's own code when it has the form of a Postgres or system code; never its message. */
function codeOf(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && CODE.test(code) ? code : undefined;
}

function codesOf(error: unknown): string[] {
  return errorChain(error).map(codeOf).filter((code): code is string => code !== undefined);
}

function typeOf(error: unknown): string {
  if (!(error instanceof Error)) return 'NonError';
  const name = error.constructor?.name ?? error.name;
  return TYPE_NAME.test(name) ? name : 'Error';
}

function codeLabel(code: string | undefined): string {
  return code ? ` (code ${code})` : '';
}
