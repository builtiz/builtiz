import { beginExample } from './site-preview';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { it, expect } from 'vitest';
import { Showcase } from '../components/site/showcase';
import { demoChannel } from './demo-identity';
import { DEMO_BOX_START, demoBox, DEMO_MOMENTS, type DemoMoment } from './site-demo';
import { schedulePosts } from './site-demo-schedule';

it('renders the two timed versions as the initial example and filters unsupported destinations', () => {
  const render = (networks: string[]) => renderToStaticMarkup(createElement(Showcase, {
    prelaunch: true, networks, hasDraft: false, begin: () => undefined,
  }));
  const html = render(['linkedin', 'discord', 'telegram']);
  expect(html).toContain('<mark>10 am</mark>');
  expect(html).toContain('<mark>9:30 am</mark>');
  expect(html).toContain('Preview schedule');
  expect(html).toContain('Workshop');
  expect(render(['linkedin', 'discord'])).not.toContain('Workshop');
  expect(render(['linkedin'])).toBe('');
});

it.each([['event', '#crew · City Walks'], ['workshop', '#mentors'], ['launch', '#releases']] as const)(
  'keeps the %s channel when editing and returning to earlier writing', (id, channel) => {
    const sample = (id: DemoMoment['id']) => DEMO_MOMENTS.find(item => item.id === id)!;
    const original = demoBox(DEMO_BOX_START, { type: 'moment', moment: sample(id) });
    const typed = demoBox(original, { type: 'typed', text: 'We now start at 11 am.' });
    expect(demoChannel(typed.moment)).toBe(channel);
    const other = demoBox(typed, { type: 'moment', moment: sample(id === 'event' ? 'launch' : 'event') });
    const restored = demoBox(other, { type: 'putWordsBack' });
    expect(demoChannel(restored.moment)).toBe(channel);
    expect(restored.text).toBe(typed.text);
    expect(schedulePosts(restored.text, restored.versions, ['discord'])[0]?.text).toBe(typed.text);
  },
);

it('previews the printed sample even when the same example was edited before', () => {
  const prior = { draft: { ...DEMO_BOX_START, versions: { discord: 'My private wording' } }, pair: ['linkedin', 'discord'] as const, time: '9:00 AM', scheduling: true };
  const fresh = beginExample(DEMO_MOMENTS[0]!, prior);
  expect(fresh.versions).toEqual({});
  expect(schedulePosts(fresh.text, fresh.versions, prior.pair)[1]?.text).toContain('spare badges');
  expect(demoBox(fresh, {type: 'putWordsBack'}).versions.discord).toEqual('My private wording');
});
