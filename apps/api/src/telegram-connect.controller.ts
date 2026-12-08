import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { ConnectProblem } from '@builtiz/contracts';

/**
 * Telegram's part of connecting (SocialAccountsController): its refusals and the shape of its form. Kept in a file of
 * its own, named as a controller so `pnpm check:copy` reads its sentences, with the key that lets them say Telegram's
 * own words, "channel" and "bot token" (docs/ui-copy.md, "Where a technical word may appear").
 */

const NOTHING = 'Nothing was connected.';

export const TELEGRAM_REFUSALS: Record<Extract<ConnectProblem, 'bot_token_refused' | 'chat_shape' | 'chat_not_found' | 'bot_cannot_post' | 'bot_in_use'>, string> = {
  bot_token_refused: `Telegram doesn't know this bot token. ${NOTHING} Copy the token BotFather gave your bot, and send it as \`botToken\`.`,
  chat_shape: `That is not a Telegram channel or group. ${NOTHING} Send \`handle\` as its @name, like @my_channel, or as its ID.`,
  chat_not_found: `Your bot can't see that channel or group. ${NOTHING} Add the bot to it as an admin, then try again.`,
  bot_cannot_post: `Your bot can't post in that channel or group. ${NOTHING} Make the bot an admin there with "Post messages" turned on.`,
  bot_in_use: `Builtiz can't list the chats of this bot, because another app gets its updates. ${NOTHING} Type the channel's @name, or make a new bot for Builtiz.`,
};

/** What the "needs reconnecting" email asks for Telegram, where there is no sign-in page and no app password. */
export const TELEGRAM_RECONNECT_STEP = 'Check that your bot is still an admin of your channel or group, then reconnect it in Builtiz with its bot token:';

const refuse = (problem: keyof typeof TELEGRAM_REFUSALS) => new BadRequestException({ message: TELEGRAM_REFUSALS[problem], problem });

/** The bot's token from a Telegram form, or a refusal in Telegram's words. */
export function botTokenOf(input: Record<string, unknown>): string {
  const { botToken } = input;
  if (typeof botToken !== 'string' || botToken.trim() === '' || botToken.length > 300) throw refuse('bot_token_refused');
  return botToken;
}

/**
 * Telegram's form as the connect call reads every form: the chat as the handle, the bot's token as the password. A
 * reconnect names the Telegram account in Builtiz (`socialAccountId`) instead of the chat, since a private chat has
 * no @name to type: `chatOf` answers its chat, only for the person's own account.
 */
export async function telegramInput(input: Record<string, unknown>, chatOf: (socialAccountId: string) => Promise<string | undefined>): Promise<{ handle: string; appPassword: string }> {
  const { handle, socialAccountId } = input;
  const appPassword = botTokenOf(input);
  if (typeof socialAccountId === 'string') {
    const chat = await chatOf(socialAccountId);
    if (!chat) throw new NotFoundException(`Builtiz couldn't find that Telegram account. ${NOTHING}`);
    return { handle: chat, appPassword };
  }
  if (typeof handle !== 'string' || handle.trim() === '' || handle.length > 300) throw refuse('chat_shape');
  return { handle, appPassword };
}
