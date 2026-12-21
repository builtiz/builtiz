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
  /** The network a publish was for (`bluesky`), never an account. */
  network?: string;
  /**
   * Every one of these is sent, even the same error twice in a row, which Sentry's SDK otherwise drops as a repeat
   * with no limit of time: for an alarm where each one may be another person. The per-minute limit still holds, and
   * `reportError` answers `dropped` for one it kept back.
   */
  each?: true;
}

type Sentry = typeof import('@sentry/nestjs');

let sentry: Sentry | undefined;
/** Counts the reports sent with `each`, so no two of them look alike to the SDK's check for repeats. */
let eachCount = 0;
const PER_MINUTE = 10;
const recent = new Map<string, { since: number; count: number; dropped: number }>();

/** True once `startErrorReports` has started Sentry (`SENTRY_DSN` is set). */
export function errorReportsOn(): boolean {
  return sentry !== undefined;
}

/**
 * Starts Sentry when `SENTRY_DSN` is set; does nothing otherwise. Call once, first thing in `main`.
 * A DSN Sentry cannot read, or a Sentry that cannot load or start, leaves reports off and says so in the log. This
 * function never stops the start; with `BILLING=live` the API and the worker then refuse to start
 * (`liveNeedsErrorReports`, called after it).
 */
export async function startErrorReports(
  env: NodeJS.ProcessEnv,
  where: ErrorPlace['where'],
  /** How Sentry's code is loaded; tests give one that fails. */
  load: () => Promise<Sentry> = () => import('@sentry/nestjs'),
): Promise<void> {
  const dsn = env.SENTRY_DSN?.trim();
  if (!dsn || sentry) return;
  let loaded: Sentry | undefined;
  try {
    loaded = await load();
    const client = loaded.init({
      dsn,
      // Nothing Sentry would add by itself: no HTTP, fetch or database patches, no console or request capture,
      // no sessions, no process handlers. Only the error's causes, and the same error sent twice in a row sent once
      // (except a report made with `each`, `reportError`).
      defaultIntegrations: false,
      integrations: [loaded.linkedErrorsIntegration(), loaded.dedupeIntegration()],
      sendClientReports: false,
      // No traces or local debugging tools, whatever the environment says (Sentry reads SENTRY_TRACES_SAMPLE_RATE and
      // SENTRY_SPOTLIGHT when these are not given).
      tracesSampleRate: 0,
      spotlight: false,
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
    if (!client?.getDsn()) {
      // Off, and said once, loudly. Only live billing then refuses to start (`liveNeedsErrorReports`).
      await loaded.close(0).catch(() => undefined);
      console.error('[errors] SENTRY_DSN is set but Sentry cannot read it, so no errors are reported. Check the value, or unset it.');
      return;
    }
  } catch (error) {
    // A setup that cannot load or start Sentry (a missing package, an option it refuses): reports stay off, and the
    // start goes on.
    await loaded?.close(0).catch(() => undefined);
    console.error(`[errors] Sentry could not start (${typeOf(error)}), so no errors are reported. The ${where} carries on.`);
    return;
  }
  sentry = loaded;
  console.log(`[errors] reporting errors from the ${where} to Sentry`);
}

/**
 * Reports an error that Builtiz did not expect. Returns at once and never throws. Does nothing without `SENTRY_DSN`.
 * The caller still handles the error as before: this only reports it. Answers `dropped` when reports are on and the
 * per-minute limit kept this one back or Sentry's own code refused it, so a caller that says a thing once can say it again later; nothing otherwise
 * (with reports off nothing is to be said again: the caller's own log line is all there is).
 */
export function reportError(error: unknown, place: ErrorPlace, localReference?: string): 'dropped' | undefined {
  if (!sentry) return undefined;
  // At most this many a minute from one place, so a burst (a database outage, a caller sending what fails) cannot
  // spend Sentry's quota. The rest are counted in the log.
  const key = `${place.where} ${place.route ?? ''}`;
  const now = Date.now();
  const window = recent.get(key);
  if (window && now - window.since < 60_000 && window.count >= PER_MINUTE) {
    window.dropped += 1;
    return 'dropped';
  }
  if (!window || now - window.since >= 60_000) {
    if (window?.dropped) console.error(`[errors] ${key.trim()}: ${window.dropped} more not reported in the last minute`);
    recent.set(key, { since: now, count: 1, dropped: 0 });
  } else window.count += 1;
  try {
    const tags: Record<string, string> = { where: place.where };
    if (place.route) tags.route = place.route;
    if (place.network) tags.network = place.network;
    // A fingerprint of its own tells the SDK's check for repeats the two apart; `scrubEvent` then leaves it out, so
    // Sentry groups them as before.
    const id = sentry.captureException(error, place.each ? { tags, fingerprint: [`each-${(eachCount += 1)}`] } : { tags });
    // Join a support reference to this report locally, without adding it to the Sentry payload.
    const ref = localReference && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(localReference) ? ` reference=${localReference}` : '';
    console.error(`[errors] ${key.trim()}: ${typeOf(error)}${codeLabel(codesOf(error)[0])} sent to Sentry as ${id}${ref}`);
  } catch (failure) {
    // Reporting is never a reason for anything else to fail. It was not sent, so the caller hears `dropped`.
    console.error(`[errors] ${key.trim()}: ${typeOf(error)}${codeLabel(codesOf(error)[0])} not sent to Sentry (${typeOf(failure)})`);
    return 'dropped';
  }
  return undefined;
}

/** Outages already reported, by name: reported once until the place works again. */
const outages = new Set<string>();

/**
 * Reports a failure of something polled or met on every request (the sign-in check, the status check) once per
 * outage: a database down for an hour would otherwise report on every call. `outageOver` ends it on the next success.
 */
export function reportOutage(name: string, error: unknown, place: ErrorPlace): void {
  if (outages.has(name)) return;
  outages.add(name);
  reportError(error, place);
}

/** The place answered again: its next failure is a new outage, reported at once. */
export function outageOver(name: string): void {
  outages.delete(name);
}

/**
 * Runs one of the worker's jobs and reports an error it did not expect, then throws it on as before, so the queue
 * handles the job exactly as it did without reports. `endedByStop` says whether this error is the stop's own (the
 * worker stopping ended the job); only such an error goes unreported. (A job the queue ends at its time limit is
 * reported.)
 */
export async function reportedJob<T>(job: 'publish' | 'check' | 'sweep' | 'billing' | 'media' | 'video', run: () => Promise<T>, endedByStop: (error: unknown) => boolean = () => false): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!endedByStop(error)) reportError(error, { where: 'worker', route: job });
    throw error;
  }
}

/**
 * An error the stop itself caused: the worker is stopping, and the error is the abort (an `AbortError`, or the
 * reason of the job's `signal`, which must have been aborted). Any other error meanwhile is the job's own.
 */
export function isStopAbort(stopping: boolean, error: unknown, signal?: AbortSignal): boolean {
  if (!stopping) return false;
  if (signal && !signal.aborted) return false;
  return (signal !== undefined && error === signal.reason) || (error instanceof Error && error.name === 'AbortError');
}

/** Sends what is waiting, for at most `timeoutMs`, then stops Sentry. Never throws; does nothing when off. */
export async function closeErrorReports(timeoutMs = 2_000): Promise<void> {
  const loaded = sentry;
  if (!loaded) return;
  sentry = undefined;
  for (const [key, window] of recent) if (window.dropped) console.error(`[errors] ${key.trim()}: ${window.dropped} more not reported in the last minute`);
  recent.clear();
  outages.clear();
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
  network: /^[a-z]{1,20}$/,
};

/**
 * The event Sentry sends, rebuilt from an allowlist. Exported for its tests.
 * Kept: the event's id, time, level, platform, environment, release and SDK; each error's type and code, and how
 * it was caught; each stack frame's file, function and position, read again from the error's own stack; our `where`
 * and `route` tags.
 * Everything else is left out: messages, requests, the person, variables, contexts, breadcrumbs, extra data.
 */
export function scrubEvent(event: ErrorEvent, hint: EventHint): ErrorEvent {
  const chain = errorChain(hint.originalException);
  const values = event.exception?.values ?? [];
  const exceptionValues = values.map((value, index) => {
    const mechanism = value.mechanism ? { mechanism: { type: String(value.mechanism.type).slice(0, 80), handled: value.mechanism.handled ?? true } } : {};
    try {
      // Sentry lists the deepest cause first and the error thrown last, as `errorChain` does in reverse. When the two
      // differ (an AggregateError's own errors), only the thrown error is paired; the rest go as bare `Error`.
      const original = values.length === chain.length ? chain[chain.length - 1 - index] : index === values.length - 1 ? chain[0] : undefined;
      const code = codeOf(original) ?? firstChildCode(original);
      // Frames are read again from the error's own stack, after its message: Sentry's parser also reads the message's
      // lines, and a database error's message holds the row (a line of a post with " at " in it reads as a frame).
      const frames = framesOf(original);
      return {
        type: original === undefined ? 'Error' : original instanceof Error ? typeOf(original) : 'NonError',
        value: code ? `code ${code}` : '',
        ...mechanism,
        ...(frames ? { stacktrace: { frames } } : {}),
      };
    } catch {
      // An error whose own fields throw when read: its kind is unknown, and nothing of it is sent.
      return { type: 'Error', value: '', ...mechanism };
    }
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

/** One line of V8's stack: `    at fn (file:line:col)` or `    at file:line:col`. */
const FRAME_LINE = /^ {4}at (?:(.+) \((.+):(\d+):(\d+)\)|(.+):(\d+):(\d+))$/;
/** A file of the code: one of Node's own, or a file under the folder that holds the code (as a path or a `file://` address). */
const FILE = /^(?:node:[\w/.-]{1,200}|file:\/\/\/[\w@.+/-]{1,300}|\/[\w@.+/-]{1,300})$/;
const CODE_ROOT = new URL('../../../', import.meta.url).pathname;
const ownFile = (file: string) => file.startsWith('node:') || file.startsWith(CODE_ROOT) || file.startsWith(`file://${CODE_ROOT}`);
/** What comes before an error's message on its stack's first line: `Error: `, `DrizzleQueryError: `, `TypeError [ERR_X]: `. */
const HEADER = /^[\w$.]{0,80}(?: \[[A-Z][A-Z0-9_]{1,59}\])?(?:: )?$/;
/** The same header at the start of a stack whose error has a message: `Error: `, `TypeError [ERR_X]: `. */
const HEADER_START = /^[\w$.]{0,80}(?: \[[A-Z][A-Z0-9_]{1,59}\])?: /;
/** A function's name as V8 writes it (`publishPost`, `async Promise.all`, `Object.<anonymous>`, `new Pool`). */
const FUNCTION = /^(?:async |new )?[\w$.<>[\]]{1,200}$/;

/**
 * The frames of an error, read from its own stack after its first line and its message, oldest first as Sentry
 * lists them. None when the stack does not start as expected: no frame is better than a frame made of words.
 */
export function framesOf(error: unknown): StackFrame[] | undefined {
  if (!(error instanceof Error)) return undefined;
  const { stack, message } = error;
  if (typeof stack !== 'string' || typeof message !== 'string') return undefined;
  let rest: string;
  if (message) {
    // The header first, then the message right after it: searching for the message could find a short one ("r")
    // inside the header ("Error: r"), and lose the frames.
    const head = HEADER_START.exec(stack);
    if (!head || !stack.startsWith(message, head[0].length)) return undefined;
    rest = stack.slice(head[0].length + message.length);
    // The message must end its line: a stack written for a longer message holds words past it.
    if (rest !== '' && !rest.startsWith('\n')) return undefined;
  } else {
    const first = stack.indexOf('\n');
    if (!HEADER.test(first < 0 ? stack : stack.slice(0, first))) return undefined;
    rest = first < 0 ? '' : stack.slice(first);
  }
  const lines = rest.split('\n').filter((line) => line !== '');
  // Every line after the message must be a frame; anything else (another error's stack added on, a message changed
  // after the stack was read) means the stack is not this error's alone.
  if (!lines.every((line) => line.startsWith('    at '))) return undefined;
  const frames: StackFrame[] = [];
  for (const line of lines) {
    const match = FRAME_LINE.exec(line);
    if (!match) continue;
    const [, name, file = match[5], lineno = match[6], colno = match[7]] = match;
    if (!file || !FILE.test(file) || !ownFile(file)) continue;
    const frame: StackFrame = { filename: file, lineno: Number(lineno), colno: Number(colno), in_app: !file.startsWith('node:') && !file.includes('/node_modules/') };
    if (name && FUNCTION.test(name)) frame.function = name;
    frames.push(frame);
    if (frames.length >= 50) break;
  }
  return frames.length > 0 ? frames.reverse() : undefined;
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

/** The first code among an AggregateError's own errors (a connection tried on several addresses), if any. */
function firstChildCode(error: unknown): string | undefined {
  if (!(error instanceof AggregateError) || !Array.isArray(error.errors)) return undefined;
  for (const child of error.errors.slice(0, 10)) {
    const code = codeOf(child);
    if (code) return code;
  }
  return undefined;
}

/** An error's own code when it has the form of a Postgres or system code; never its message. */
function codeOf(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && CODE.test(code) ? code : undefined;
}

/**
 * An error said for a log line, from the same allowlist as Sentry: its type and its first code, never its message
 * or stack (a failed query's message holds its parameters, which can be a person's words).
 */
export function errorLabel(error: unknown): string {
  return `${typeOf(error)}${codeLabel(codesOf(error)[0])}`;
}

function codesOf(error: unknown): string[] {
  return errorChain(error).map(codeOf).filter((code): code is string => code !== undefined);
}

function typeOf(error: unknown): string {
  if (!(error instanceof Error)) return 'NonError';
  const name = error.constructor?.name && error.constructor.name !== 'Error' ? error.constructor.name : error.name;
  return TYPE_NAME.test(name) ? name : 'Error';
}

function codeLabel(code: string | undefined): string {
  return code ? ` (code ${code})` : '';
}
