/** Shared public categories for assistant discovery, independent of which guides are visible. */
export const ASSISTANT_CATEGORIES = ['All', 'Chat', 'Work apps', 'Coding'] as const;
export type AssistantCategory = typeof ASSISTANT_CATEGORIES[number];

export function assistantCategory(id: string): AssistantCategory {
  if (['chatgpt', 'claude', 'gemini', 'perplexity', 'mistral-vibe', 'grok'].includes(id)) return 'Chat';
  if (['figma', 'notion'].includes(id)) return 'Work apps';
  if (['codex', 'claude-code', 'vs-code', 'zed', 'grok-build', 'antigravity', 'replit', 'opencode', 'kimi-code', 'qwen-code'].includes(id)) return 'Coding';
  return 'All';
}
