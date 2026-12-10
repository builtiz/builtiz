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

  it("draws Anthropic's marks in Claude's colour and OpenAI's blossom in black, never another colour", () => {
    expect(CLAUDE_COLOR).toBe('#D97757');
    expect(ASSISTANT_LOGOS.claude!.color).toBe('claude');
    expect(ASSISTANT_LOGOS['claude-code']!.color).toBe('claude');
    expect(ASSISTANT_LOGOS.chatgpt!.color).toBe('black');
    expect(ASSISTANT_LOGOS.codex).toBe(ASSISTANT_LOGOS.chatgpt);
  });

  it('holds only path drawing commands, so a drawing cannot carry anything else into the page', () => {
    for (const [id, logo] of Object.entries(ASSISTANT_LOGOS)) {
      expect(logo.path, id).toMatch(/^[MmCcLlVvHhZzAaSsQqTt0-9.,\- ]+$/);
      if (logo.viewBox) expect(logo.viewBox, id).toMatch(/^[0-9. ]+$/);
    }
  });

  it('crops a drawing with its own grid around the whole of it, so no edge is cut off', () => {
    for (const [id, logo] of Object.entries(ASSISTANT_LOGOS)) {
      if (!logo.viewBox) continue;
      const [x, y, width, height] = logo.viewBox.split(' ').map(Number) as [number, number, number, number];
      const points = absolutePoints(logo.path);
      expect(points.length, `${id} has points`).toBeGreaterThan(50);
      for (const point of points) {
        expect(point.x === undefined || (point.x >= x && point.x <= x + width), `${id} x ${point.x}`).toBe(true);
        expect(point.y === undefined || (point.y >= y && point.y <= y + height), `${id} y ${point.y}`).toBe(true);
      }
    }
  });
});

/** Every point of a drawing made of absolute commands; a curve lies inside its own points, so these bound it. */
function absolutePoints(path: string): { x?: number; y?: number }[] {
  expect(path, 'a cropped drawing uses absolute commands only').toMatch(/^[MCLVHZ0-9.\- ]+$/);
  const points: { x?: number; y?: number }[] = [];
  for (const [, command, args] of path.matchAll(/([MCLVHZ])([^MCLVHZ]*)/g)) {
    const numbers = (args!.match(/-?\d*\.?\d+/g) ?? []).map(Number);
    if (command === 'H') numbers.forEach((x) => points.push({ x }));
    else if (command === 'V') numbers.forEach((y) => points.push({ y }));
    else for (let i = 0; i + 1 < numbers.length; i += 2) points.push({ x: numbers[i], y: numbers[i + 1] });
  }
  return points;
}
