/**
 * A picture's address as a network answered it (Threads, Instagram, LinkedIn, TikTok): kept only when it is https
 * and of ordinary length, else null and the network's mark stands. The web app checks it again before showing it.
 */
export function pictureOf(value: unknown): string | null {
  return typeof value === 'string' && value.startsWith('https://') && value.length <= 2_000 ? value : null;
}
