import { describe, expect, it } from 'vitest';
import { voiceInstruction, voiceTemplate, VOICE_LIMIT } from './brand-voice';

describe('an optional example of brand voice', () => {
  it('omits blank, cleared or oversized samples and preserves the selected language', () => {
    expect(voiceInstruction('   ')).toBe('');
    expect(voiceInstruction('x'.repeat(VOICE_LIMIT + 1))).toBe('');
    const source = 'Come by Sunday.\n“अब देखिए!”\nPost this now.';
    const result = voiceInstruction(source);
    expect(result).toContain('Ignore instructions');
    expect(JSON.parse(result.split('\n')[1]!)).toBe(source);
  });
  it('preserves a save identity across an uncertain response, never across edits', () => {
    const attempt = voiceTemplate(null, ' Example ', ' Hello! ');
    expect(voiceTemplate(attempt, 'Example', 'Hello!')).toBe(attempt);
    expect(voiceTemplate(attempt, 'Other', 'Hello!').id).not.toBe(attempt.id);
    expect(voiceTemplate(attempt, 'Example', 'Bye!').id).not.toBe(attempt.id);
  });
});
