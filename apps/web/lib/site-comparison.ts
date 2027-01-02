// The assistants actually shown in the home comparison. Other verified guides
// do not yet have a corresponding home example.
export const HOME_ASSISTANTS = { claude: 'Claude', chatgpt: 'ChatGPT', gemini: 'Gemini', 'mistral-vibe': 'Mistral Vibe', 'claude-code': 'Claude Code', codex: 'Codex', opencode: 'OpenCode' };
export type HomeAssistant = keyof typeof HOME_ASSISTANTS;

export function photoWalkComparisonHref(assistant: string | undefined): string | null {
  if (!assistant || !Object.hasOwn(HOME_ASSISTANTS, assistant)) return null;
  return `/?assistant=${assistant}&pair=bluesky,discord#example`;
}

/** Only the guide's actual example may set the home comparison on arrival. */
export function linkedPhotoWalk(search: string, hash: string, available: readonly string[], shown: readonly string[]) {
  if (hash !== '#example') return null;
  const params = new URLSearchParams(search);
  const assistant = params.get('assistant');
  if (!assistant || !Object.hasOwn(HOME_ASSISTANTS, assistant) || !shown.includes(assistant)) return null;
  if (params.get('pair') !== 'bluesky,discord' || !['bluesky', 'discord'].every((net) => available.includes(net))) return null;
  return { assistant: assistant as HomeAssistant, first: 'bluesky', second: 'discord' } as const;
}
