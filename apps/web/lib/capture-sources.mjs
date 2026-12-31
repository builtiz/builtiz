/** Device variants share one dependency list with the desktop screen they depict. */
export function withCaptureSources(captures) {
  const byId = new Map(captures.map(entry => [entry.id, entry]));
  return captures.map(entry => {
    if (!entry.sourcesFrom) return entry;
    const source = byId.get(entry.sourcesFrom);
    if (!source?.sources || entry.sources || !entry.id.match(/-(tablet|phone)$/) ||
        entry.id.replace(/-(tablet|phone)$/, '') !== source.id) {
      throw new Error(`Invalid capture source reference for ${entry.id}`);
    }
    return { ...entry, sources: source.sources };
  });
}
