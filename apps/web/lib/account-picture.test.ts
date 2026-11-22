import { afterEach, describe, expect, it } from 'vitest';
import { forgetFailedPictures, pictureFailed, pictureKnownToFail, pictureOf, usablePicture } from './account-picture';

afterEach(() => forgetFailedPictures());

describe('which picture address may be shown', () => {
  it('shows a whole https address', () => {
    expect(usablePicture('https://cdn.bsky.app/img/avatar/plain/did:plc:abc/xyz@jpeg')).toBe('https://cdn.bsky.app/img/avatar/plain/did:plc:abc/xyz@jpeg');
    expect(usablePicture('  https://cdn.example.test/avatar.png  ')).toBe('https://cdn.example.test/avatar.png');
    expect(usablePicture('HTTPS://CDN.example.test/a.png')).toBe('https://cdn.example.test/a.png');
  });

  it('shows nothing for no address', () => {
    expect(usablePicture(null)).toBeNull();
    expect(usablePicture(undefined)).toBeNull();
    expect(usablePicture('')).toBeNull();
    expect(usablePicture('   ')).toBeNull();
  });

  it('refuses everything that is not https', () => {
    for (const address of [
      'http://cdn.example.test/avatar.png',
      'data:image/png;base64,AAAA',
      'javascript:alert(1)',
      'blob:https://builtiz.test/1',
      '//cdn.example.test/avatar.png',
      '/avatar.png',
      'avatar.png',
      'ftp://cdn.example.test/avatar.png',
      'https:avatar.png',
      'https://',
    ]) {
      expect(usablePicture(address), address).toBeNull();
    }
  });

  it('refuses an address with a sign-in written into it, and one that is too long', () => {
    expect(usablePicture('https://name:secret@cdn.example.test/a.png')).toBeNull();
    expect(usablePicture('https://name@cdn.example.test/a.png')).toBeNull();
    expect(usablePicture(`https://cdn.example.test/${'a'.repeat(2100)}`)).toBeNull();
  });
});

describe('the picture of a named social account', () => {
  const accounts = [
    { id: 'a', avatarUrl: 'https://cdn.example.test/a.png' },
    { id: 'b', avatarUrl: 'http://cdn.example.test/b.png' },
    { id: 'c', avatarUrl: null },
  ];

  it('is the usable address of that account in the list', () => {
    expect(pictureOf(accounts, 'a')).toBe('https://cdn.example.test/a.png');
  });

  it('is nothing for an account with no usable address, one not listed, or the test network', () => {
    expect(pictureOf(accounts, 'b')).toBeNull();
    expect(pictureOf(accounts, 'c')).toBeNull();
    expect(pictureOf(accounts, 'z')).toBeNull();
    expect(pictureOf(accounts, null)).toBeNull();
  });
});

describe('a picture that did not load', () => {
  it('is remembered for this tab, so it is not asked for again', () => {
    expect(pictureKnownToFail('https://cdn.example.test/a.png')).toBe(false);
    pictureFailed('https://cdn.example.test/a.png');
    expect(pictureKnownToFail('https://cdn.example.test/a.png')).toBe(true);
    expect(pictureKnownToFail('https://cdn.example.test/b.png')).toBe(false);
  });
});
