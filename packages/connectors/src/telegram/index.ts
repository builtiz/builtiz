// Everything the Telegram folder offers outside it. `../index.ts` re-exports this file, so a change here never edits it.
export { classifyTelegramSend, hide as hideBotToken, postAddress as telegramPostAddress, TELEGRAM_DEFAULTS, telegramConnector, type TelegramConfig, type TelegramImageSend } from './connector.js';
export { TELEGRAM_RULES, TELEGRAM_TEXT_MAX, telegramCount } from './rules.js';
