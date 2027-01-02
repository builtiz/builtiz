/** Match only the supplied visible product. Former names never create a guide. */
const aliases: Readonly<Partial<Record<string, string[]>>> = {
  gemini: ['Google Gemini'],
  'grok-build': ['Cursor'],
  'mistral-vibe': ['Le Chat', 'Mistral Le Chat'],
  'vs-code': ['Visual Studio Code'],
  'qwen-code': ['通义千问', '千问'],
  'kimi-code': ['Moonshot', '月之暗面'],
};

export function searchTerm(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/[\s-]+/g, '');
}

export function matchesAssistant({ id, name }: { id: string; name: string }, query: string) {
  const term = searchTerm(query);
  if (!term || searchTerm(name).includes(term)) return true;
  if (id === 'antigravity') return term === 'geminicli';
  return Object.hasOwn(aliases, id) && Boolean(aliases[id]?.some(alias => searchTerm(alias).includes(term)));
}

/** Show the same names in the same order in the public directory and the compact Settings grid. */
export function byAssistantName(a: { name: string }, b: { name: string }): number {
  return a.name.localeCompare(b.name, 'en');
}

// Editorial shortcuts, not a usage ranking. Only reorder products supplied by the server.
const shortcuts = ['chatgpt', 'claude', 'gemini', 'perplexity', 'mistral-vibe', 'grok', 'codex'];

export function assistantOrder<T extends { id: string }>(items: T[]): T[] {
  const rank = (item: T) => {
    const index = shortcuts.indexOf(item.id);
    return index < 0 ? shortcuts.length : index;
  };
  return [...items].sort((a, b) => rank(a) - rank(b));
}
