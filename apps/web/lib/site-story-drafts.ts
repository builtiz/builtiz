export const sampleDrafts = {
  linkedin: 'For early starts and late edits, we added dark mode to our writing app.\n\nTurn it on in Settings. After a page or two, tell us how it feels on your eyes.',
  bluesky: 'Writing after sunset? 🌙 Try dark mode. Switch it on in Settings and tell us how it feels on your next writing sprint.',
  discord: 'Hey writers, dark mode is here 🌙\n\nTurn it on in Settings. If anything’s hard to read, share a screenshot here so we can take a look.',
  x: 'Dark mode is here. 🌙\n\nSwitch it on in Settings. How does it feel to write with the lights down?',
  mastodon: 'We added dark mode to our writing app. You can turn it on in Settings.\n\nIf you prefer a darker screen, we would love to hear how the contrast feels as you write.\n\n#Writing #DarkMode',
  telegram: '🌙 Dark mode is now available\n\nOpen Settings in the writing app and turn on dark mode. Try it on your next draft and reply with your feedback.',
} as const;

export type ExampleNetwork = keyof typeof sampleDrafts;
export const preferred: ExampleNetwork[] = ['linkedin', 'bluesky', 'discord', 'telegram', 'mastodon', 'x'];
