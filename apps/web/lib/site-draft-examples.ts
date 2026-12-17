import { networksSentence } from './site-claims';

// The same four stories as Home. Both samples share the announcement and differ in voice.
export function sampleTopics(networks: readonly string[]) {
  const names = networksSentence([...networks]);
  return [
    {
      name: 'A release',
      news: 'Builtiz now posts to Telegram and Discord channels.',
      bluesky: 'You can now share one Builtiz post across Telegram and Discord channels.',
      discord: 'Hey everyone 👋 Builtiz can now post right here in Discord and on Telegram. Which network should we add next?',
    },
    {
      name: 'A fix',
      news: 'We fixed a bug that made Builtiz ask twice for scheduling permission.',
      bluesky: 'Builtiz no longer asks twice when you let an AI assistant schedule posts.',
      discord: 'Had to click “Allow” twice? We fixed it 🎉 Builtiz now asks once for permission to let your assistant schedule posts.',
    },
    {
      name: 'Launch day',
      news: 'We launched a free Mastodon character limit checker.',
      bluesky: 'How long can your Mastodon posts be? Our free tool shows your limit. No Builtiz account needed.',
      discord: 'Ever had to trim a Mastodon post at the last minute? We made a free tool to check your limit before you write.',
    },
    {
      name: 'A milestone',
      news: `Builtiz now posts to ${networks.length} networks.`,
      bluesky: `Builtiz now supports ${networks.length} networks. One draft can cover ${names}.`,
      discord: `We’re up to ${networks.length} networks in Builtiz 🎉 Which ones do you post to most?`,
    },
  ].filter((topic) => {
    if (topic.name === 'A release') return networks.includes('Telegram');
    if (topic.name === 'Launch day') return networks.includes('Mastodon');
    return true;
  });
}
