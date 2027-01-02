// First public launch (UTC), independent of verification renewals. Never adds a guide.
export const assistantReleases: ReadonlyMap<string, string> = new Map([
  ['gemini', '2027-01-01'],
  ['mistral-vibe', '2027-01-02'],
  ['opencode', '2027-01-02'],
]);

export function newUntil(id: string, now: number): number | null {
  const release = assistantReleases.get(id);
  if (!release) return null;
  const start = Date.parse(release + 'T00:00:00Z');
  const end = start + 14 * 86_400_000;
  return now >= start && now < end ? end : null;
}
