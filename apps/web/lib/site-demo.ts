/**
 * The landing page's demo, as plain rules with tests (site-demo.test.ts): a visitor types a post and sees it as
 * each network shows it, with one note per network. It runs in the browser only, from the same rules the composer
 * uses (`@builtiz/connectors/rules`, lib/network-words.ts), so the demo says what Builtiz itself would say.
 * Nothing typed is sent or kept.
 */

import { NETWORKS, overLimit, RULES, countText, type Network } from '@builtiz/connectors/rules';
import { LINKEDIN_FOLD, previewOf } from './network-words';
import { markedParts } from './posted-text';
import { HOSTED_NETWORKS } from './site-claims';

/**
 * The sample post the demo starts with. A sample product (Paperkite, at a reserved address no one owns), labelled
 * as a sample under the cards. 303 characters: Bluesky cuts the last 3, LinkedIn folds it after about 210.
 */
export const SAMPLE_POST = `Paperkite 2.4 is out. You can now export any board as a PDF with every layer kept, and big boards open twice as fast. Dark mode covers every screen, menus too.

Thank you to everyone who sent me broken files to test with. You made this release.

What changed and why: https://paperkite.example/notes/2-4`;

/** The sample account the cards show the post from. */
export const SAMPLE_ACCOUNT = { name: 'Paperkite', handle: 'paperkite.example', avatarUrl: null } as const;

/** The longest text the demo takes: LinkedIn's limit and a little more, so the over note can show. */
export const DEMO_TEXT_MAX = 3500;

/** A network in the demo: every network Builtiz has rules for. `soon` when it is not open on the hosted copy yet. */
export interface DemoNetwork {
  network: Network;
  name: string;
  soon: boolean;
}

/** Every network in the registry, in its order, the ones open on the hosted copy first. */
export function demoNetworks(): DemoNetwork[] {
  const all = NETWORKS.map((network) => ({ network, name: RULES[network].name, soon: HOSTED_NETWORKS[network] !== 'live' }));
  return [...all.filter((one) => !one.soon), ...all.filter((one) => one.soon)];
}

export type NoteTone = 'fits' | 'folds' | 'over';

/** The note beside a network's card: what that network does with the words. */
export interface DemoNote {
  words: string;
  tone: NoteTone;
}

const number = (value: number) => value.toLocaleString('en-US');

/** "Bluesky · 88 left", "Bluesky · 3 over", "LinkedIn · folds after about 210". */
export function demoNote(network: Network, text: string): DemoNote {
  const name = RULES[network].name;
  const over = overLimit(network, text);
  if (over > 0) return { words: `${name} · ${number(over)} over`, tone: 'over' };
  if (previewOf(network, text).folded) return { words: `${name} · folds after about ${LINKEDIN_FOLD}`, tone: 'folds' };
  return { words: `${name} · ${number(RULES[network].text.max - countText(network, text))} left`, tone: 'fits' };
}

/** One sentence under an over card: what to do about it in Builtiz. */
export function overAdvice(network: Network): string {
  return `In Builtiz you can give ${RULES[network].name} its own, shorter words.`;
}

/** The line under the demo's text: "303 characters · 1 link". Characters as people see them. */
export function demoCountLine(text: string): string {
  const characters = countText('bluesky', text);
  const links = markedParts(text).filter((part) => part.mark === 'link').length;
  const count = `${number(characters)} ${characters === 1 ? 'character' : 'characters'}`;
  if (links === 0) return count;
  return `${count} · ${links} ${links === 1 ? 'link' : 'links'}`;
}

/** Said to screen readers when typing stops: each network's note, in one sentence. */
export function demoSummary(text: string): string {
  return `${demoNetworks()
    .map((one) => demoNote(one.network, text).words.replace(' · ', ': '))
    .join('. ')}.`;
}
