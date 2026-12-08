import { describe, expect, it } from 'vitest';
import { sectionsOf } from './list-sections';

describe('sectionsOf', () => {
  it('starts a section at each change of label, keeping each item its place in the whole list', () => {
    const sections = sectionsOf(['a1', 'a2', 'b1', 'a3'], (item) => item[0]!);
    expect(sections).toEqual([
      { label: 'a', items: [{ item: 'a1', index: 0 }, { item: 'a2', index: 1 }] },
      { label: 'b', items: [{ item: 'b1', index: 2 }] },
      { label: 'a', items: [{ item: 'a3', index: 3 }] },
    ]);
  });

  it('answers no section for no item', () => {
    expect(sectionsOf([], () => 'x')).toEqual([]);
  });
});
