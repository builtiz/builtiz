import { accounts, authSessions, authUsers, memberships, type Database } from '@builtiz/db';
import type { Device } from '@builtiz/contracts';
import { and, desc, eq, gt, ne, sql } from 'drizzle-orm';

/**
 * A browser's own description of itself, turned into two plain names: "Chrome" and "Mac". Good enough for a
 * person to recognise their devices, and to decide whether a sign-in is worth an email (`newSignIn`); never whether one
 * is allowed.
 */
export function nameDevice(userAgent: string | null): { browser: string; system: string } {
  const ua = userAgent ?? '';
  // Order matters: Edge and Opera also say Chrome, and Chrome also says Safari.
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'A browser';
  const system = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'a device';
  return { browser, system };
}

/**
 * The browsers a person is signed in on, newest sign-in first. Never the cookie's value: a page's scripts must not
 * hold what signs a device in.
 */
export async function listDevices(db: Database, userId: string, currentToken: string, now = new Date()): Promise<Device[]> {
  const rows = await db
    .select({ id: authSessions.id, token: authSessions.token, userAgent: authSessions.userAgent, createdAt: authSessions.createdAt, updatedAt: authSessions.updatedAt })
    .from(authSessions)
    .where(and(eq(authSessions.userId, userId), gt(authSessions.expiresAt, now)))
    .orderBy(desc(authSessions.createdAt));
  return rows.map((row) => ({ id: row.id, ...nameDevice(row.userAgent), signedInAt: row.createdAt.toISOString(), lastUsedAt: row.updatedAt.toISOString(), current: row.token === currentToken }));
}

/** Signs one other device out. False when it is not this person's, is this device, or is already gone. */
export async function signOutDevice(db: Database, userId: string, deviceId: string, currentToken: string): Promise<boolean> {
  const gone = await db
    .delete(authSessions)
    .where(and(eq(authSessions.id, deviceId), eq(authSessions.userId, userId), ne(authSessions.token, currentToken)))
    .returning({ id: authSessions.id });
  return gone.length === 1;
}

/** A sign-in its person hears about. */
export interface NewSignIn {
  email: string;
  browser: string;
  system: string;
  at: Date;
  timeZone: string | null;
}

/**
 * Whether a sign-in just made is one to email its person about. Answers nothing when:
 * - they are already signed in on that browser and system;
 * - they are signed in nowhere, and the account was made in the last hour, or its password was chosen in it and this
 *   sign-in used that password. The welcome or "your password changed" has told them, and this is them starting to use
 *   it. A sign-in with a network after a reset is told: a new password does not close that way in.
 *
 * Only live sign-ins are compared with, so nothing more is kept about a person's devices. The price: signing in again
 * after a sign-out or 7 days away is told too, and a stranger on the same browser and system as a live sign-in is not
 * noticed. The browser names itself, so someone who knows or guesses the person's can send that name on purpose.
 * Only earlier ones count: of two made at the same moment one is always first, so a pair never hides itself.
 */
export async function newSignIn(db: Database, session: { id: string; userId: string; userAgent?: string | null; createdAt: Date }, withNetwork: boolean): Promise<NewSignIn | undefined> {
  const earlier = await db
    .select({ userAgent: authSessions.userAgent })
    .from(authSessions)
    .where(and(eq(authSessions.userId, session.userId), sql`${authSessions.expiresAt} > now()`, sql`(${authSessions.createdAt}, ${authSessions.id}) < (${session.createdAt.toISOString()}::timestamptz, ${session.id}::uuid)`));
  const device = nameDevice(session.userAgent ?? null);
  if (earlier.some((one) => sameDevice(nameDevice(one.userAgent), device))) return undefined;
  const [person] = await db
    .select({
      email: authUsers.email,
      timeZone: accounts.timeZone,
      justMade: sql<boolean>`auth_users.created_at > now() - interval '1 hour'`,
      justChosen: sql<boolean>`exists (
        select 1 from auth_sign_in_methods m where m.user_id = auth_users.id and m.method = 'credential' and m.updated_at > now() - interval '1 hour')`,
    })
    .from(authUsers)
    .leftJoin(memberships, and(eq(memberships.userId, authUsers.id), eq(memberships.role, 'owner')))
    .leftJoin(accounts, eq(accounts.id, memberships.accountId))
    .where(eq(authUsers.id, session.userId))
    .limit(1);
  if (!person || (earlier.length === 0 && (person.justMade || (person.justChosen && !withNetwork)))) return undefined;
  return { email: person.email, ...device, at: session.createdAt, timeZone: person.timeZone };
}

const sameDevice = (a: { browser: string; system: string }, b: { browser: string; system: string }) => a.browser === b.browser && a.system === b.system;
