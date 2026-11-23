import { describe, expect, it } from 'vitest';
import { caretAtEnd, typedBeforeCode } from './early-text';

describe('text typed before the editor arrives', () => {
  it('is kept when the person typed into the box the server drew', () => {
    expect(typedBeforeCode({ value: 'Shipped it', defaultValue: '' })).toBe('Shipped it');
    expect(typedBeforeCode({ value: 'draft and more', defaultValue: 'draft' })).toBe('draft and more');
    // Deleting is typing too.
    expect(typedBeforeCode({ value: '', defaultValue: 'old words' })).toBe('');
  });

  it("never replaces a draft's own text when nothing was typed", () => {
    expect(typedBeforeCode({ value: '', defaultValue: '' })).toBeNull();
    expect(typedBeforeCode({ value: 'saved words', defaultValue: 'saved words' })).toBeNull();
    expect(typedBeforeCode(null)).toBeNull();
  });

  it('hands the cursor over after the last character', () => {
    expect(caretAtEnd('abc')).toEqual({ start: 3, end: 3 });
    expect(caretAtEnd('')).toEqual({ start: 0, end: 0 });
  });
});
