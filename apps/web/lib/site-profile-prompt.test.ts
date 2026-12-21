import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import ProfileKitPage from '../app/(site)/site/tools/social-media-bio-generator/page';
import { renderedText } from './rendered-text.test-helper';

const html = renderToStaticMarkup(createElement(ProfileKitPage));
const text = renderedText(html);

it('starts with a description, a shortcut to the examples and three visible versions', () => {
  const editor = html.split('id="bios"')[1]!.split('</section>')[0]!;
  expect(text).toContain('Preview and copy each version without signing up.');
  expect(text).toContain('Your profiles stay as they are until you edit them.');
  expect(editor.match(/data-main=/g)).toHaveLength(1);
  expect(editor).toContain('ph-no-capture');
  // Before the editor is interactive, a paste must never leave the sample beside a real description.
  expect(editor).toMatch(/<textarea id="description"[^>]*disabled/);
  expect(editor).toMatch(/id="description"[\s\S]*?href="#versions"[\s\S]*?id="versions"/);
  expect(editor).toContain('See example bios');
  const versions = editor.split('aria-label="Choose a version to edit"')[1]!.split('</div>')[0]!;
  expect(versions.match(/<button /g)).toHaveLength(3);
  expect(renderedText(versions)).toContain('Bluesky');
  expect(renderedText(versions)).toContain('LinkedIn');
  expect(renderedText(versions)).toContain('Instagram');
});

it('links the primary editor to a labeled example before the visitor chooses a photo', () => {
  const editor = html.split('id="bios"')[1]!.split('</section>')[0]!;
  expect(editor).toMatch(/href="#pictures"[^>]*>[\s\S]*?Preview profile<\/a>/);
  const preview = html.split('id="pictures"')[1]!.split('</section>')[0]!;
  expect(preview).toContain('Example');
  expect(preview).toContain('Sunday Walks');
  expect(preview).toContain('We’re Sunday Walks.');
  expect(preview).toContain('href="#description"');
  expect(preview).toContain('Add profile picture');
});

it('keeps the extra fields and all network choices available without expanding them at first', () => {
  const details = [...html.matchAll(/<details(.*?)>([\s\S]*?)<\/details>/g)];
  for (const marker of ['Name or brand', 'Choose networks', 'Tips for Bluesky']) {
    const panel = details.find(([, , content]) => content?.includes(marker));
    expect(panel, marker).toBeDefined();
    expect(panel![1]).not.toMatch(/\bopen\b/);
  }
  for (const id of ['pictures', 'skills']) {
    expect(html).toContain(`href="#${id}"`);
    expect(html).toContain(`id="${id}"`);
  }
});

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
