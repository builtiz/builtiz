import { describe, expect, it } from 'vitest';
import { codeParts, keepsWhole, WHOLE_UP_TO } from './code-parts';

describe('commands inside sentences: what is code and what stays whole', () => {
  it('leaves a sentence with no backticks as one part of words', () => {
    expect(codeParts('Press Allow.')).toEqual([{ code: false, text: 'Press Allow.' }]);
  });

  it('takes the part between backticks as code and drops the backticks', () => {
    expect(codeParts('Then run `codex mcp login builtiz` and press Allow.')).toEqual([
      { code: false, text: 'Then run ' },
      { code: true, text: 'codex mcp login builtiz' },
      { code: false, text: ' and press Allow.' },
    ]);
    expect(codeParts('Run `a`, then `b`.').filter((part) => part.code).map((part) => part.text)).toEqual(['a', 'b']);
  });

  it('starts with the code when a sentence opens with it, with no empty part', () => {
    expect(codeParts('`claude mcp list` says builtiz is "Connected".')).toEqual([
      { code: true, text: 'claude mcp list' },
      { code: false, text: ' says builtiz is "Connected".' },
    ]);
  });

  it('keeps a command of 24 characters or fewer on one line, and lets a longer one wrap', () => {
    expect(WHOLE_UP_TO).toBe(24);
    expect(keepsWhole('claude mcp login builtiz')).toBe(true);
    expect(keepsWhole('codex mcp login builtiz')).toBe(true);
    expect(keepsWhole('claude mcp logout builtiz')).toBe(false);
    expect(keepsWhole('claude mcp remove builtiz -s local')).toBe(false);
  });
});
