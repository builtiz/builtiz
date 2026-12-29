import { describe, expect, it, vi } from 'vitest';
import { accountDeletedEmail, emailAccountDeleted } from '../src/account-deleted-email.js';
import { isHosted } from '../src/hosted.js';
import { memoryMailer } from '../src/sign-in/mailer.js';

describe('the email after an account is deleted', () => {
  it('says what stays, and on the hosted copy opens the page about it', () => {
    const { text } = accountDeletedEmail({ to: 'ada@builtiz.test', hosted: true, networks: true });
    expect(text).toContain('Posts already on your networks stay there.');
    expect(text).toContain('https://builtiz.com/data-deletion#networks');
    expect(text).toContain("Builtiz's own backups of your data are gone within 7 days.");
  });

  it("promises nothing about backups, and links no page, on a copy someone else runs: its operator's rules are their own", () => {
    const { text } = accountDeletedEmail({ to: 'ada@builtiz.test', hosted: false, networks: true });
    expect(text).not.toMatch(/ackup|builtiz\.com/);
  });

  it('says nothing about networks to a person who connected none', () => {
    expect(accountDeletedEmail({ to: 'ada@builtiz.test', hosted: true, networks: false }).text).not.toContain('#networks');
  });

  it('goes to the address, and a failure is answered, never thrown: the account is already gone', async () => {
    const mailer = memoryMailer();
    expect(await emailAccountDeleted(mailer, { to: 'ada@builtiz.test', hosted: true, networks: true })).toBe(true);
    expect(mailer.sent.map((sent) => sent.to)).toEqual(['ada@builtiz.test']);
    const line = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const refused = { send: async () => Promise.reject(new Error('550 ada@builtiz.test refused')) };
    expect(await emailAccountDeleted(refused, { to: 'ada@builtiz.test', hosted: true, networks: true })).toBe(false);
    expect(line.mock.calls.flat().join(' ')).not.toContain('ada@');
    line.mockRestore();
  });

  it('knows the hosted copy by its host alone', () => {
    expect(isHosted('https://app.builtiz.com')).toBe(true);
    for (const other of ['https://app.builtiz.com.evil.test', 'https://builtiz.example.com', 'http://localhost:3000']) expect(isHosted(other), other).toBe(false);
    expect(() => isHosted('not an address')).toThrow();
  });
});
