/**
 * A list shown in groups (Today, Earlier…): each group is its own section, with a real heading and its own list
 * named by that heading, so a screen reader hears the group's name once, before its rows (WCAG 1.3.1).
 * Neighbouring items with the same label form one section; each item keeps its place in the whole list.
 */
export interface ListSection<T> {
  label: string;
  items: Array<{ item: T; index: number }>;
}

export function sectionsOf<T>(items: readonly T[], label: (item: T) => string): Array<ListSection<T>> {
  const sections: Array<ListSection<T>> = [];
  items.forEach((item, index) => {
    const name = label(item);
    const last = sections.at(-1);
    if (last && last.label === name) last.items.push({ item, index });
    else sections.push({ label: name, items: [{ item, index }] });
  });
  return sections;
}
