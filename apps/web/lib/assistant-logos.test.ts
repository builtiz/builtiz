import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AssistantLogo } from '../components/assistant-logo';
import { assistantSample } from './site-assistant-stories';
import { describe, expect, it } from 'vitest';
import { ASSISTANT_LOGOS, CLAUDE_COLOR } from './assistant-logos';
import { ASSISTANTS } from './site-assistants';

describe('the AI assistants\' logos', () => {
  it('covers every verified guide and every proposed guide with an example', () => {
    for (const assistant of ASSISTANTS.filter((one) => one.lastTested || assistantSample(one.id))) {
      expect(ASSISTANT_LOGOS[assistant.id], assistant.id).toBeDefined();
    }
  });

  it('names only assistants that exist', () => {
    const ids = new Set(ASSISTANTS.map((one) => one.id));
    for (const id of Object.keys(ASSISTANT_LOGOS)) expect(ids.has(id), id).toBe(true);
  });

  it('uses distinct product artwork and the expected brand colors', () => {
    expect(CLAUDE_COLOR).toBe('#D97757');
    for (const id of ['claude', 'claude-code']) expect(ASSISTANT_LOGOS[id]).toMatchObject({ color: CLAUDE_COLOR });
    expect(ASSISTANT_LOGOS.chatgpt).toMatchObject({ color: '#000' });
    expect(ASSISTANT_LOGOS.zed).toMatchObject({ color: '#1348DC' });
    expect(ASSISTANT_LOGOS.perplexity).toMatchObject({ color: '#20808D' });
    const drawings = Object.values(ASSISTANT_LOGOS).map(logo => 'src' in logo ? logo.src : logo.path);
    expect(new Set(drawings).size).toBe(drawings.length);
  });

  it('shows decorative artwork beside the visible label and a neutral fallback for other clients', () => {
    for (const id of [...Object.keys(ASSISTANT_LOGOS), 'another', 'constructor']) {
      for (const size of ['footer', 'home', 'row', 'page', 'directory', 'picker'] as const) {
        const html = renderToStaticMarkup(createElement(AssistantLogo, { id, size }));
        expect(html, id).toMatch(/<(img|svg) [^>]*aria-hidden="true"/);
        if (!Object.hasOwn(ASSISTANT_LOGOS, id)) expect(html).toContain('lucide-messages-square');
      }
    }
  });

  it('ships each local product file without external references or active content', () => {
    for (const [id, logo] of Object.entries(ASSISTANT_LOGOS)) {
      if (!('src' in logo)) continue;
      expect(logo.src).toMatch(/^\/brand\/assistant-[a-z-]+\.(svg|png|webp)$/);
      const file = readFileSync(`public${logo.src}`);
      if (logo.src.endsWith('.png')) {
        expect(file.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
        continue;
      }
      if (logo.src.endsWith('.webp')) {
        expect(file.toString('ascii', 8, 12)).toBe('WEBP');
        continue;
      }
      const svg = file.toString();
      expect(svg, id).toMatch(/<svg [^>]*viewBox=/);
      expect(svg, id).toContain('<path');
      expect(svg, id).not.toMatch(/<(script|foreignObject|image|iframe)|\bon\w+\s*=|href\s*=\s*["'][^#]|url\((?!#)/i);
      if (['gemini', 'antigravity', 'vs-code'].includes(id)) {
        expect(new Set(svg.match(/#[A-Fa-f0-9]{6}/g)).size, id).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('holds only path drawing commands, so a drawing cannot carry anything else into the page', () => {
    for (const [id, logo] of Object.entries(ASSISTANT_LOGOS)) {
      if ('src' in logo) continue;
      expect(logo.path, id).toMatch(/^[MmCcLlVvHhZzAaSsQqTt0-9.,\- ]+$/);
      if (logo.viewBox) expect(logo.viewBox, id).toMatch(/^[0-9. ]+$/);
    }
  });

  it('crops a drawing with its own grid around the whole of it, so no edge is cut off', () => {
    for (const [id, logo] of Object.entries(ASSISTANT_LOGOS)) {
      if ('src' in logo || !logo.viewBox) continue;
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
