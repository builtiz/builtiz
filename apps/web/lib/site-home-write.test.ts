import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { HomeExample } from '../components/site/home-example';

it('keeps the comparison menu destination above the editor when no assistant guide is current', () => {
  const html = renderToStaticMarkup(createElement(HomeExample, {
    headline: 'Example', subline: 'Write a post', availability: null, children: 'Sample editor',
    networks: ['bluesky', 'discord'], assistants: [], paidAvailable: false,
  }));
  expect(html.match(/id="write"/g)).toHaveLength(1);
  expect(html.indexOf('id="write"')).toBeLessThan(html.indexOf('Sample editor'));
});
