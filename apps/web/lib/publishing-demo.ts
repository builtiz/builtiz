import type { Network } from '@builtiz/connectors/rules';
import { liveNetworks } from './site-claims';
import { DEMO_MOMENTS, type DemoVersions } from './site-demo';
import { changeVersion, SAMPLE_TIMES, schedulePosts } from './site-demo-schedule';
import type { readPreview } from './site-preview';

export const stories = [
  { id: 'map', name: 'Night Owl Maps', label: 'Product launch' },
  { id: 'workshop', name: 'Ink & Elm', label: 'Workshop' },
  { id: 'event', name: 'Studio North', label: 'Photo walk' },
] as const;
type Story = typeof stories[number]['id'];
export type Trial = {
  story: Story | 'own';
  source: string;
  networks: Network[];
  versions: DemoVersions;
  time: string;
};

export const choices = liveNetworks().map(({ network }) => network);

export function startTrial(story: Story = 'map'): Trial {
  const sample = DEMO_MOMENTS.find(item => item.id === story)!;
  const chosen = sample.pair?.filter(network => choices.includes(network)) ?? [];
  return {
    story, source: sample.text, versions: {}, time: SAMPLE_TIMES[0],
    networks: chosen.length ? chosen : choices.slice(0, 2),
  };
}

export function resumeTrial(preview: NonNullable<ReturnType<typeof readPreview>>): Trial {
  return {
    story: stories.find(({ id }) => DEMO_MOMENTS.some(item => item.id === id && item.text === preview.draft.text))?.id ?? 'own',
    source: preview.draft.text, versions: preview.draft.versions,
    networks: preview.pair.filter(network => choices.includes(network)), time: preview.time,
  };
}

export function trialPosts(trial: Trial) {
  // Only an explicitly selected story may substitute its prewritten examples.
  const versions = { ...trial.versions };
  if (trial.story === 'own') {
    for (const network of trial.networks) versions[network] ??= trial.source;
  }
  return schedulePosts(trial.source, versions, trial.networks);
}

export function toggleTrial(trial: Trial, network: Network): Trial {
  if (!choices.includes(network)) return trial;
  const networks = trial.networks.includes(network)
    ? trial.networks.filter(item => item !== network)
    : [...trial.networks, network];
  return { ...trial, networks };
}

export function tailorTrial(trial: Trial, network: Network, text: string, typed = true): Trial {
  return { ...trial, versions: changeVersion(trial.versions, network, text, '', trial.source, typed) };
}

export function resetVersion(trial: Trial, network: Network): Trial {
  const versions = { ...trial.versions };
  delete versions[network];
  return { ...trial, versions };
}
