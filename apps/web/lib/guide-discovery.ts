import { assistantOrder, matchesAssistant, searchTerm } from './assistant-search';
import type { FooterLink } from './site-map';
import { currentPlace } from './site-bar';

export function featuredAssistants<T extends { id: string }>(items: T[], limit: number): T[] {
  return items.length <= limit ? items : assistantOrder(items).slice(0, limit);
}

export function matchesNetwork(name: string, query: string) {
  const term = searchTerm(query);
  return searchTerm(name).includes(term) || (name === 'X' && 'twitter'.includes(term));
}

/** Directory links come from the filtered site map. Never search the private registry. */
export function menuChoices(items: FooterLink[], path: string, query: string, limit: number) {
  if (searchTerm(query)) return items.filter(({ label, mark }) => {
    if (mark && 'assistant' in mark) return matchesAssistant({ id: mark.assistant, name: label }, query);
    if (mark && 'network' in mark) return matchesNetwork(label, query);
    return searchTerm(label).includes(searchTerm(query));
  });
  if (items.length <= limit) return items;
  const featured = featuredAssistants(items.map(link => ({
    link, id: link.mark && 'assistant' in link.mark ? link.mark.assistant : '',
  })), limit).map(({ link }) => link);
  const current = items.find(link => currentPlace(path, link.href) === 'page');
  if (current && !featured.includes(current)) featured[limit - 1] = current;
  return featured;
}
