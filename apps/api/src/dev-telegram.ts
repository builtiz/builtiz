import { startTelegramStandIn } from '@builtiz/connectors/testing';

/**
 * A stand-in Telegram for local demos, so Connect Telegram (Find my channels, choose one, Connect, Reconnect) and
 * posting can be tried with no real bot and nothing appearing anywhere. Point the API and the worker at it with
 * TELEGRAM_DEV_URL. It prints a bot token for each case the form handles: a bot in several chats, a bot in one, a bot
 * added nowhere, a bot whose updates go to another app, and a bot without "Post messages". It keeps everything in
 * memory and forgets it when it stops. The tokens are made up and work only here.
 */
if (process.env.NODE_ENV === 'production') throw new Error('The stand-in Telegram is for local demos only.');

const port = Number(process.env.TELEGRAM_DEV_PORT ?? 4660);
const stand = await startTelegramStandIn({ port });

const news = stand.addChat({ type: 'channel', title: 'Paperkite news', username: 'paperkite_news' });
const team = stand.addChat({ type: 'channel', title: 'Paperkite insiders', username: null });
const builders = stand.addChat({ type: 'supergroup', title: 'Paperkite builders', username: 'paperkite_builders' });
const solo = stand.addChat({ type: 'channel', title: 'Release notes', username: 'release_notes_demo' });
const quiet = stand.addChat({ type: 'channel', title: 'Read only', username: 'read_only_demo' });

const many = stand.addBot('paperkite_many_bot');
stand.addAdmin(many, news);
stand.addAdmin(many, team);
stand.addAdmin(many, builders);
const one = stand.addBot('paperkite_one_bot');
stand.addAdmin(one, solo);
const nowhere = stand.addBot('paperkite_nowhere_bot');
const hooked = stand.addBot('paperkite_hooked_bot');
stand.addAdmin(hooked, news);
stand.setWebhook(hooked);
const mute = stand.addBot('paperkite_mute_bot');
stand.addAdmin(mute, quiet, { canPost: false });

console.log(`[telegram stand-in] listening on ${stand.url}`);
console.log(`[telegram stand-in] TELEGRAM_DEV_URL=${stand.url}`);
console.log(`[telegram stand-in] in 3 chats (@paperkite_news, a private channel, @paperkite_builders): ${many.token}`);
console.log(`[telegram stand-in] in 1 channel (@release_notes_demo): ${one.token}`);
console.log(`[telegram stand-in] added nowhere: ${nowhere.token}`);
console.log(`[telegram stand-in] another app gets its updates (in @paperkite_news): ${hooked.token}`);
console.log(`[telegram stand-in] admin of @read_only_demo without "Post messages": ${mute.token}`);
