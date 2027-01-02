import { describe, expect, it } from 'vitest';
import { linkedPhotoWalk, photoWalkComparisonHref } from './site-comparison';

describe('the photo walk guide link', () => {
  const places = ['linkedin', 'bluesky', 'discord'];
  const assistants = ['claude', 'chatgpt', 'codex', 'claude-code', 'gemini', 'mistral-vibe', 'opencode'];

  it.each(assistants)('opens the actual comparison for %s', (assistant) => {
    const url = new URL(photoWalkComparisonHref(assistant)!, 'https://builtiz.test');
    expect(linkedPhotoWalk(url.search, url.hash, places, assistants)).toEqual({
      assistant, first: 'bluesky', second: 'discord',
    });
  });

  it('does not invent a home example for another assistant or a missing network', () => {
    expect(photoWalkComparisonHref('other')).toBeNull();
    expect(photoWalkComparisonHref('constructor')).toBeNull();
    expect(photoWalkComparisonHref(undefined)).toBeNull();
    const search = '?assistant=claude&pair=bluesky,discord';
    expect(linkedPhotoWalk(search, '#example', ['bluesky'], assistants)).toBeNull();
    expect(linkedPhotoWalk(search, '#example', places, ['chatgpt'])).toBeNull();
    expect(linkedPhotoWalk('?assistant=opencode&pair=bluesky,discord', '#example', places, ['chatgpt'])).toBeNull();
    expect(linkedPhotoWalk('?assistant=mistral-vibe&pair=bluesky,discord', '#example', places, ['chatgpt'])).toBeNull();
    expect(linkedPhotoWalk('?assistant=gemini&pair=bluesky,discord', '#example', places, ['chatgpt'])).toBeNull();
    expect(linkedPhotoWalk(search, '#write', places, assistants)).toBeNull();
    expect(linkedPhotoWalk('?assistant=claude&pair=bluesky,bluesky', '#example', places, assistants)).toBeNull();
  });
});
