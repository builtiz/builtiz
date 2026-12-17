import { networksSentence } from './site-claims';

// The same four stories as Home. Both samples share the announcement and differ in voice.
export function sampleTopics(networks: readonly string[]) {
  const names = networksSentence([...networks]);
  return [
    {
      name: 'A release',
      news: 'Builtiz now posts to Telegram and Discord channels.',
      bluesky: 'Builtiz now posts to Telegram and Discord channels. Which network should we add next?',
      discord: 'Hey everyone 👋 Builtiz can now post to Discord and Telegram channels. Which network should we add next?',
    },
    {
      name: 'A fix',
      news: 'Builtiz used to ask twice when you let an assistant schedule posts. We fixed it.',
      bluesky: 'Fixed a bug in Builtiz that could ask twice for approval to schedule posts with an AI assistant.',
      discord: 'That second “Allow” prompt some of you saw is gone. Builtiz now asks once for scheduling approval.',
    },
    {
      name: 'Launch day',
      news: 'We launched a free tool that checks your Mastodon character limit.',
      bluesky: 'How long can your Mastodon posts be? Our new free checker finds the limit for your account. No Builtiz sign-up needed.',
      discord: 'Hey folks 👋 Our free Mastodon checker is here. It shows how long your posts can be, even without a Builtiz account.',
    },
    {
      name: 'A milestone',
      news: `Builtiz now posts to ${networks.length} networks.`,
      bluesky: `Builtiz now supports ${networks.length} networks. One draft can cover ${names}.`,
      discord: `We made it to ${networks.length} 🎉 ${names} are all part of Builtiz now.`,
    },
  ].filter((topic) => {
    if (topic.name === 'A release') return networks.includes('Telegram');
    if (topic.name === 'Launch day') return networks.includes('Mastodon');
    return true;
  });
}
