import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { ToolsLine } from '../components/tools-line';

const fixture = vi.hoisted(() => ({
  effect: undefined as (() => (() => void) | undefined) | undefined,
  tools: [] as { dataset: { tool: string }, getClientRects: () => number[] }[],
  setCurrent: vi.fn(),
}));

vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>();
  return { ...react,
    useEffect: (fn: () => (() => void) | undefined, deps?: unknown[]) => {
      if (deps?.includes('emoji')) fixture.effect = fn;
    },
    useRef: () => ({ current: { querySelectorAll: () => fixture.tools } }),
    useState: (initial: unknown) => initial === 'add' ? ['emoji', fixture.setCurrent] : [initial, vi.fn()],
  };
});

it('repairs the last keyboard stop after a pointer change and unsubscribes on unmount', () => {
  let coarse = false;
  const media = new EventTarget();
  vi.stubGlobal('window', { matchMedia: (query: string) => {
    expect(query).toBe('(pointer: coarse)');
    return media;
  } });
  try {
    fixture.tools = [
      { dataset: { tool: 'add' }, getClientRects: () => [1] },
      { dataset: { tool: 'emoji' }, getClientRects: () => coarse ? [] : [1] },
    ];
    renderToStaticMarkup(createElement(ToolsLine, { phone: false, owner: null, canAdd: true, full: null, onAdd: vi.fn(), onEmoji: vi.fn(), onEmojiClosed: vi.fn() }));
    expect(fixture.effect).toBeTypeOf('function');
    const cleanup = fixture.effect!();
    expect(fixture.setCurrent).not.toHaveBeenCalled();
    coarse = true;
    media.dispatchEvent(new Event('change'));
    expect(fixture.setCurrent).toHaveBeenCalledWith('add');
    coarse = false;
    media.dispatchEvent(new Event('change'));
    cleanup!();
    coarse = true;
    media.dispatchEvent(new Event('change'));
    expect(fixture.setCurrent).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});
