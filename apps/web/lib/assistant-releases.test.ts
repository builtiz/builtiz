import { describe, expect, it } from 'vitest';
import { assistantReleases, newUntil } from './assistant-releases';
import { ASSISTANTS, pickerChoices, shownAssistants } from './site-assistants';

describe('New assistant labels', () => {
  it('starts on the first public UTC day and ends after fourteen days', () => {
    const start = Date.parse('2027-01-01T00:00:00Z');
    const end = Date.parse('2027-01-15T00:00:00Z');
    expect(newUntil('gemini', start - 1)).toBeNull();
    expect(newUntil('gemini', start)).toBe(end);
    expect(newUntil('gemini', end - 1)).toBe(end);
    expect(newUntil('gemini', end)).toBeNull();
    expect(newUntil('another', start)).toBeNull();
    const january2 = Date.parse('2027-01-02T00:00:00Z');
    const january16 = Date.parse('2027-01-16T00:00:00Z');
    expect(newUntil('opencode', january2 - 1)).toBeNull();
    expect(newUntil('opencode', january2)).toBe(january16);
    expect(newUntil('opencode', january16)).toBeNull();
  });

  it('only records real launches and keeps verification independent', () => {
    for (const [id, release] of assistantReleases) {
      const record = ASSISTANTS.find(one => one.id === id);
      expect(record?.lastTested).toBeTruthy();
      const now = new Date(release + 'T00:00:00Z');
      expect(now.toISOString().slice(0, 10)).toBe(release);
      const hidden = [{ ...record!, lastTested: null }];
      expect(shownAssistants(now, hidden)).toEqual([]);
      expect(pickerChoices(now, hidden)).toEqual([]);
      const later = new Date(now.getTime() + 100 * 86_400_000);
      const renewed = [{ ...record!, lastTested: later.toISOString().slice(0, 10) }];
      expect(pickerChoices(later, renewed).map(one => one.id)).toEqual([id]);
      expect(newUntil(id, later.getTime())).toBeNull();
    }
  });
});
