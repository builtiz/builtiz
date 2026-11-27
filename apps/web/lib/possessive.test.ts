import { describe, expect, it } from 'vitest';
import { possessive } from './possessive';

describe('a name that owns something', () => {
  it("takes 's, or only the apostrophe after a name that ends in s", () => {
    expect(possessive('LinkedIn')).toBe("LinkedIn's");
    expect(possessive('X')).toBe("X's");
    expect(possessive('Bluesky')).toBe("Bluesky's");
    expect(possessive('Threads')).toBe("Threads'");
    expect(possessive('Builtiz')).toBe("Builtiz's");
  });
});
