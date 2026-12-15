import { INSTAGRAM_RATIO } from '@builtiz/connectors/rules';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CAROUSEL_FIT_NOTE, FIT_NOTE, PreviewImages } from '../components/previews/preview-images';

const picture = (id: string, width: number, height: number) =>
  ({ id, kind: 'image', url: `https://example.test/${id}.jpg`, description: '', width, height, contentType: 'image/jpeg' }) as never;

/** The white frames the preview draws, as `width / height` (`aspect-ratio`). */
function frames(html: string): number[] {
  return [...html.matchAll(/data-white-bars[^>]*aspect-ratio:\s*(\d+)\s*\/\s*(\d+)/g)].map(([, w, h]) => Number(w) / Number(h));
}

describe('the Instagram preview', () => {
  it('draws a carousel at the first picture\'s shape, as the send pads it (15 Dec 2026)', () => {
    const html = renderToStaticMarkup(createElement(PreviewImages, { images: [picture('a', 1000, 1000), picture('b', 900, 1600), picture('c', 1600, 900)], fit: INSTAGRAM_RATIO }));
    // The square first one needs no bars; the tall and the wide one are framed square.
    expect(frames(html)).toEqual([1, 1]);
    expect(html).toContain(CAROUSEL_FIT_NOTE.replace("'", '&#x27;'));
  });

  it('frames one picture to its nearest shape Instagram takes, with the one-picture note', () => {
    const html = renderToStaticMarkup(createElement(PreviewImages, { images: [picture('b', 900, 1600)], fit: INSTAGRAM_RATIO }));
    expect(frames(html).map((ratio) => Number(ratio.toFixed(2)))).toEqual([0.8]);
    expect(html).toContain(FIT_NOTE);
  });
});
