import { authSessions, type Database } from '@builtiz/db';
import type { Device } from '@builtiz/contracts';
import { and, desc, eq, gt, ne } from 'drizzle-orm';

/**
 * A browser's own description of itself, turned into two plain names: "Chrome" and "Mac". Good enough for a
 * person to recognise their devices; it is never used to decide anything.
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
