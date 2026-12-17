/**
 * A picture's address as a network answered it (Threads, Instagram, LinkedIn, TikTok): kept only when it is https
 * and of ordinary length, else null and the network's mark stands. The web app checks it again before showing it.
 */
export function pictureOf(value: unknown): string | null {
  return typeof value === 'string' && value.startsWith('https://') && value.length <= 2_000 ? value : null;
}

export function isMetaUsername(username: unknown): username is string {
  return typeof username === 'string' && /^[A-Za-z0-9._]{1,30}$/.test(username) && /\w/.test(username);
}

/**
 * Instagram and Threads link by username. After a rename, reconnect before showing the new
 * picture beside an old handle. A connection saved without a handle has no profile link.
 */
export function confirmsMetaUsername(username: unknown, handle: string): boolean {
  return isMetaUsername(username) && (handle === '' || username.toLowerCase() === handle.toLowerCase());
}

/** A confirmed profile may explicitly return no picture. A bad address is a failed read. */
export function refreshedPicture(value: unknown, maxLength = 2_000): string | null {
  if (value === null) return null;
  if (typeof value === 'string' && value.length <= maxLength && /^https:\/\/[^\s"'<>\u0000-\u001f\u007f]+$/.test(value)) {
    const url = URL.parse(value);
    if (url?.protocol === 'https:' && !url.username && !url.password) return value;
  }
  throw new Error('the profile gave an invalid picture address');
}
