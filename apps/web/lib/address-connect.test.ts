import { describe, expect, it } from 'vitest';
import { addressHint, addressProblemWords, addressWords, readAddress } from './address-connect';

describe('a Mastodon address', () => {
  it('is read with or without its first @, with no spaces, the server in small letters', () => {
    expect(readAddress('@maya@mastodon.social')).toBe('@maya@mastodon.social');
    expect(readAddress(' maya@Mastodon.Social ')).toBe('@maya@mastodon.social');
    expect(readAddress('maya_dev@fosstodon.org')).toBe('@maya_dev@fosstodon.org');
  });

  it('is refused when it lacks a part', () => {
    for (const typed of ['', 'maya', '@maya', 'mastodon.social', '@maya@', '@maya@localhost', 'maya@@mastodon.social']) expect(readAddress(typed)).toBeNull();
    // A copied profile link is read as the address it shows.
    expect(readAddress('https://Mastodon.Social/@maya/')).toBe('@maya@mastodon.social');
    expect(readAddress('https://mastodon.social/@maya/123')).toBeNull();
  });

  it('says what to type, where it goes, and each problem in a whole sentence', () => {
    expect(addressWords('mastodon')).toEqual({ title: 'Connect Mastodon', label: 'Your Mastodon address', example: '@name@mastodon.social', button: 'Continue', going: 'Opening Mastodon…' });
    expect(addressHint('mastodon')).toBe('It looks like @name@mastodon.social. Builtiz opens the sign-in page for your Mastodon account. You allow posting there, then return here.');
    expect(addressProblemWords('mastodon', 'no_address', '')).toBe('Enter your Mastodon address, like @name@mastodon.social.');
    expect(addressProblemWords('mastodon', 'address_shape', 'maya')).toBe('That is not a Mastodon address. Write it with both parts, like @name@mastodon.social.');
    expect(addressProblemWords('mastodon', 'address_not_found', 'nobody@one.example')).toBe("Builtiz couldn't find @nobody@one.example. Check the spelling of both parts.");
    expect(addressProblemWords('mastodon', 'network_unreachable', '@maya@down.example')).toBe("Builtiz couldn't reach down.example. Check the part after the last @, or try again in 1 minute.");
  });
});
