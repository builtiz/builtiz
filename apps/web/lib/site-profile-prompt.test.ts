import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import ProfileKitPage from '../app/(site)/site/tools/social-media-bio-generator/page';
import { renderedText } from './rendered-text.test-helper';

const text = renderedText(renderToStaticMarkup(createElement(ProfileKitPage)));

it('explains what the prompt includes before someone copies it', () => {
  const panel = text.split('Want another tone or language? Use your AI assistant')[1]!.split('Language by network')[0]!;
  expect(panel).toContain('leaves out edits to individual bios');
  expect(panel).toContain('including any link');
  expect(panel).toContain('copy the bio itself');
  expect(panel).not.toContain('all the details you enter');
});

it('tells people how to translate their edited wording in the FAQ', () => {
  const answer = text.split('How does it write my bios?')[1]!.split('Will my bio fit?')[0]!;
  expect(answer).toContain('To rewrite or translate an edited bio, paste that bio');
});
