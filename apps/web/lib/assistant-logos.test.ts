import { describe, expect, it } from 'vitest';
import { ASSISTANT_LOGOS, CLAUDE_COLOR } from './assistant-logos';
import { ASSISTANTS } from './site-assistants';

// Register 10 Dec, 7: each shown assistant carries its maker's logo on builtiz.com, unaltered.
describe('the AI assistants\' logos', () => {
  it('has one for every tested assistant, so the day an assistant is shown its logo is there', () => {
    for (const assistant of ASSISTANTS.filter((one) => one.lastTested)) {
      expect(ASSISTANT_LOGOS[assistant.id], assistant.id).toBeDefined();
    }
  });

  it('names only assistants that exist', () => {
    const ids = new Set(ASSISTANTS.map((one) => one.id));
    for (const id of Object.keys(ASSISTANT_LOGOS)) expect(ids.has(id), id).toBe(true);
  });

  it("draws Anthropic's marks in Claude's colour and OpenAI's blossom in ink, never another colour", () => {
    expect(CLAUDE_COLOR).toBe('#D97757');
    expect(ASSISTANT_LOGOS.claude!.color).toBe('claude');
    expect(ASSISTANT_LOGOS['claude-code']!.color).toBe('claude');
    expect(ASSISTANT_LOGOS.chatgpt!.color).toBe('ink');
    expect(ASSISTANT_LOGOS.codex).toBe(ASSISTANT_LOGOS.chatgpt);
  });

  it('holds only path drawing commands, so a drawing cannot carry anything else into the page', () => {
    for (const [id, logo] of Object.entries(ASSISTANT_LOGOS)) {
      expect(logo.path, id).toMatch(/^[MmCcLlVvHhZzAaSsQqTt0-9.,\- ]+$/);
      if (logo.viewBox) expect(logo.viewBox, id).toMatch(/^[0-9. ]+$/);
    }
  });
});
