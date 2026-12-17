/** Collect text runs in the server-rendered guide fixtures for assertions. Never render the result as HTML. */
export function renderedText(markup: string): string {
  return Array.from(markup.matchAll(/>([^<]+)/g), match => match[1]).join('');
}
