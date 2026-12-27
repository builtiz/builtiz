/** The public pages of the hosted copy: the terms, the privacy policy, what a deletion leaves. */
export const SITE = 'https://builtiz.com';

/**
 * Whether this is the copy Builtiz runs, by the host of its web app (`APP_URL`), whatever its scheme or port. Another
 * copy has its own operator: Builtiz's prices, backups and public pages say nothing about it. Throws on what is not an
 * address, so a caller that guards something (new sign-ups) never reads a broken setting as "someone else's copy".
 */
export const isHosted = (appUrl: string): boolean => new URL(appUrl).hostname.replace(/\.$/, '') === 'app.builtiz.com';
