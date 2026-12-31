import { assistantOrder, matchesAssistant, searchTerm } from './assistant-search';
import type { FooterLink } from './site-map';

export function matchesNetwork(name: string, query: string) {
  const term = searchTerm(query);
  return searchTerm(name).includes(term) || (name === 'X' && 'twitter'.includes(term));
}

/** Keep every eligible link. The server has already applied the visibility rules. */
export function menuChoices(items: FooterLink[], query: string) {
  const term = searchTerm(query);
  const ordered = items.some(link => link.mark && 'assistant' in link.mark)
    ? assistantOrder(items.map(link => ({
        link, id: link.mark && 'assistant' in link.mark ? link.mark.assistant : '',
      }))).map(({ link }) => link)
    : items;
  if (!term) return ordered;
  return ordered.filter(({ label, mark }) => {
    if (mark && 'assistant' in mark) return matchesAssistant({ id: mark.assistant, name: label }, query);
    if (mark && 'network' in mark) return matchesNetwork(label, query);
    return searchTerm(label).includes(term);
  });
}
