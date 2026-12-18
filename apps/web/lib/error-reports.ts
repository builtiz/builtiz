/**
 * Error reports at Sentry from the app's screens. The only file that imports Sentry's browser SDK.
 *
 * Off unless `NEXT_PUBLIC_SENTRY_DSN` was set when the app was built (the hosted copy's production only), and off
 * on every page but the app's and the sign-in screens: those mount `ErrorReports`, which allows reports; the public
 * pages never do, and the site's own address is refused as well. Sentry's code is fetched only when an error is
 * reported, so a screen that works loads none of it and makes no request to Sentry.
 *
 * What is sent is rebuilt from an allowlist (`scrubBrowserEvent`): each error's type, where it happened (the screen,
 * never its address) and the stack's script files and lines. Never an error's message (a parse error can quote what
 * was typed), the page's address (a reset link carries a token), a click, a breadcrumb or the browser's details.
 */
import type { ErrorEvent, EventHint, StackFrame } from '@sentry/nextjs';

/** Where a browser error was caught. */
export type BrowserErrorPlace = 'screen' | 'page' | 'promise';

/** The screens a report may name: the first part of the app's addresses. Any other is reported as `other`. */
const SCREENS: Record<string, string> = {
  '': 'write',
  drafts: 'write',
  calendar: 'calendar',
  week: 'week',
  analytics: 'analytics',
  approvals: 'approvals',
  settings: 'settings',
  'social-accounts': 'social-accounts',
  'sign-in': 'sign-in',
  'create-account': 'create-account',
  'forgot-password': 'forgot-password',
  'new-password': 'new-password',
  'check-email': 'check-email',
  'choose-password': 'choose-password',
  'set-up': 'set-up',
  undo: 'undo',
  assistants: 'assistants',
};

/** The screen an address belongs to, from its first part only. */
export function screenOf(pathname: string): string {
  return SCREENS[pathname.split('/')[1] ?? ''] ?? 'other';
}

interface Reporter {
  capture(error: unknown, place: BrowserErrorPlace, screen: string): void;
}

let allowed = false;
let reporter: Promise<Reporter | undefined> | undefined;

/** At most this many reports a minute from one place on one screen, as on the server: a loop cannot spend the quota. */
export const PER_MINUTE = 10;
const recent = new Map<string, { since: number; count: number }>();

/** Whether one more report from this place and screen fits in this minute; counts it when it does. */
function fits(key: string, now: number): boolean {
  const window = recent.get(key);
  if (!window || now - window.since >= 60_000) {
    recent.set(key, { since: now, count: 1 });
    return true;
  }
  if (window.count >= PER_MINUTE) return false;
  window.count += 1;
  return true;
}

/** Called by `ErrorReports` as the app's and the sign-in screens' frame draws. Nothing else allows reports. */
export function allowErrorReports(): void {
  allowed = true;
}

/**
 * Reports an error a screen did not expect. Returns at once and never throws. Does nothing without
 * `NEXT_PUBLIC_SENTRY_DSN` at build, outside the app and the sign-in screens, or on the site's own address. At most
 * `PER_MINUTE` a minute from one place on one screen; the rest are dropped.
 */
export function reportError(error: unknown, place: BrowserErrorPlace): void {
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (!dsn || !allowed || typeof window === 'undefined') return;
  const site = process.env.BUILTIZ_SITE_URL;
  if (site && sameOrigin(site, window.location.origin)) return;
  const screen = screenOf(window.location.pathname);
  if (!fits(`${place} ${screen}`, Date.now())) return;
  reporter ??= loadReporter(dsn);
  void reporter.then((loaded) => loaded?.capture(error, place, screen)).catch(() => undefined);
}

function sameOrigin(address: string, origin: string): boolean {
  try {
    return new URL(address).origin === origin;
  } catch {
    return false;
  }
}

async function loadReporter(dsn: string): Promise<Reporter | undefined> {
  try {
    const sentry = await import('@sentry/nextjs');
    const client = sentry.init({
      dsn,
      // Nothing Sentry would add by itself: no page-load or navigation tracing, no click or console breadcrumbs, no
      // sessions, no handlers of its own (the frame's handlers call `reportError`). Only causes, and no repeats.
      defaultIntegrations: false,
      integrations: [sentry.linkedErrorsIntegration(), sentry.dedupeIntegration()],
      sendClientReports: false,
      tracesSampleRate: 0,
      maxBreadcrumbs: 0,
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
      beforeSend: (event, hint) => scrubBrowserEvent(event, hint),
      beforeBreadcrumb: () => null,
    });
    if (!client?.getDsn()) return undefined;
    return {
      capture(error, place, screen) {
        sentry.captureException(error, { tags: { where: 'browser', place, screen } });
      },
    };
  } catch {
    return undefined;
  }
}

const TYPE_NAME = /^[A-Za-z_$][\w$]{0,79}$/;
/** A script the app serves (its chunks), named without a query; any other file (the page itself) as `page`. */
const SCRIPT = /^(?:https?:\/\/[^/?#]+)?\/_next\/static\/[\w./~-]+\.js/;
/** A function's name as a browser writes it (`save`, `Object.onClick`, `async *`); anything else is left out. */
const FUNCTION = /^(?:async |new )?[\w$.<>[\]*/]{1,200}$/;
const TAG_VALUE: Record<string, RegExp> = {
  where: /^browser$/,
  place: /^(?:screen|page|promise)$/,
  screen: /^[a-z-]{1,40}$/,
};

/**
 * The event Sentry sends, rebuilt from an allowlist. Exported for its tests.
 * Kept: the event's id, time, level, platform, environment, release and SDK; each error's type and how it was
 * caught; each stack frame's script, function and position; our `where`, `place` and `screen` tags.
 */
export function scrubBrowserEvent(event: ErrorEvent, hint: EventHint): ErrorEvent {
  const thrown = hint.originalException;
  // Frames only when every error Sentry lists was checked: a message of more than one line, or a stack that starts
  // with the message itself (no name), can be read as frames by Sentry's parser (Chrome puts the message in the
  // stack). Sentry lists the error, its causes and an AggregateError's own errors; any it lists that were not checked,
  // or any that fails, and the whole report goes with no frames.
  const framed = (event.exception?.values?.length ?? 0) <= checkedErrors(thrown);
  const values = (event.exception?.values ?? []).map((value, index, all) => {
    const frames = framed ? value.stacktrace?.frames?.map(scrubFrame) : undefined;
    const nonError = index === all.length - 1 && thrown !== undefined && !(thrown instanceof Error);
    return {
      type: nonError ? 'NonError' : TYPE_NAME.test(value.type ?? '') ? value.type : 'Error',
      value: '',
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
  if (values.length > 0) scrubbed.exception = { values };
  if (Object.keys(tags).length > 0) scrubbed.tags = tags;
  delete scrubbed.type;
  return scrubbed;
}

/**
 * How many errors in this error, its causes and an AggregateError's own errors have a one-line message and a name.
 * 0 when any of them does not: then no frame is sent.
 */
function checkedErrors(thrown: unknown): number {
  const queue: unknown[] = [thrown];
  let count = 0;
  try {
    while (queue.length > 0 && count < 20) {
      const at = queue.shift() as { name?: unknown; message?: unknown; cause?: unknown; errors?: unknown } | null;
      if (!at || typeof at !== 'object') return 0;
      if (typeof at.message !== 'string' || /[\n\r]/.test(at.message) || typeof at.name !== 'string' || at.name === '') return 0;
      count += 1;
      if (at.cause !== undefined) queue.push(at.cause);
      if (Array.isArray(at.errors)) queue.push(...at.errors);
    }
    return queue.length > 0 ? 0 : count;
  } catch {
    return 0;
  }
}

function scrubFrame(frame: StackFrame): StackFrame {
  const kept: StackFrame = {};
  const script = frame.filename?.match(SCRIPT)?.[0];
  if (frame.filename) kept.filename = script ?? 'page';
  if (frame.function && FUNCTION.test(frame.function)) kept.function = frame.function;
  if (frame.lineno !== undefined) kept.lineno = frame.lineno;
  if (frame.colno !== undefined) kept.colno = frame.colno;
  if (frame.in_app !== undefined) kept.in_app = frame.in_app;
  return kept;
}
