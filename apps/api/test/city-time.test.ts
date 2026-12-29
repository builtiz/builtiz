import { describe, expect, it } from 'vitest';
import { cityName, cityTime, knownZone } from '../src/city-time.js';
import { needsReconnectingEmail } from '../src/networks/reconnect-email.js';
import { signInEndsEmail } from '../src/networks/sign-in-reminders.js';
import { restoreEmail } from '../src/restore-settle.js';

const AT = new Date('2026-12-08T22:08:00Z');
const NOW = new Date('2026-12-08T23:00:00Z');

/** A server's list of time zones changes with its version, so a stored one can be unknown to it. The person still hears. */
describe('a time zone this runtime does not know', () => {
  it.each(['Mars/Olympus', '', null])('%j is universal time', (timeZone) => {
    expect(knownZone(timeZone)).toBeNull();
    expect(cityName(timeZone)).toBe('universal time');
    expect(cityTime(AT, timeZone, NOW)).toBe('Tue, Dec 8, 10:08 PM (universal time)');
  });

  it('leaves a known one as it is', () => {
    expect(cityTime(AT, 'America/Los_Angeles', NOW)).toBe('Tue, Dec 8, 2:08 PM (Los Angeles time)');
  });

  it('never stops an email', () => {
    const who = { to: 'ada@builtiz.test', handle: 'ada.test', name: '', timeZone: 'Mars/Olympus', link: 'https://app.builtiz.test/x' };
    for (const email of [
      needsReconnectingEmail({ ...who, network: 'bluesky', cannotPost: false, onHold: 0, at: AT }),
      signInEndsEmail({ ...who, network: 'linkedin', endsAt: AT, after: 0 }),
      restoreEmail({ to: who.to, backupAt: AT, timeZone: who.timeZone, held: 1, checking: 0, link: who.link }),
    ]) {
      expect(email.text).toMatch(/10:08.PM \(universal time\)/);
    }
  });
});
