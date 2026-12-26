import { describe, expect, it } from 'vitest';
import { RULES } from '@builtiz/connectors/rules';
import { PHOTO_NETWORKS, photoCheck, photoFormat, type PhotoInfo } from './photo-checker';

const photo: PhotoInfo = { format: 'image/png', bytes: 2_000_000, width: 1600, height: 900 };

describe('photo checker', () => {
  it('reads real PNG and JPEG signatures instead of trusting a filename', () => {
    expect(photoFormat(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png');
    expect(photoFormat(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(photoFormat(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
    expect(photoFormat(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]))).toBeNull();
    expect(photoFormat(new Uint8Array())).toBeNull();
  });

  it.each(PHOTO_NETWORKS)('checks the exact original file size at the %s limit', network => {
    const maxBytes = RULES[network].images!.maxBytes;
    expect(photoCheck(network, { ...photo, bytes: maxBytes }, '').tooLarge).toBe(false);
    expect(photoCheck(network, { ...photo, bytes: maxBytes + 1 }, '').tooLarge).toBe(true);
    expect(photoCheck(network, null, '').tooLarge).toBe(false);
  });

  it('uses the network’s image description limit and counts visible characters', () => {
    const text = '👨‍👩‍👧‍👦e\u0301';
    expect(photoCheck('bluesky', photo, text).characters).toBe(2);
    expect(photoCheck('bluesky', photo, 'a'.repeat(2000)).descriptionOver).toBe(false);
    expect(photoCheck('bluesky', photo, 'a'.repeat(2001)).descriptionOver).toBe(true);
    expect(photoCheck('discord', photo, 'a'.repeat(1025)).descriptionOver).toBe(true);
    expect(photoCheck('mastodon', photo, ' \n ').descriptionEmpty).toBe(true);
  });

  it('checks Telegram’s aspect ratio in either direction and describes its caption allowance', () => {
    expect(photoCheck('telegram', { ...photo, width: 2_000, height: 100 }, '').shapeOutsideLimit).toBe(false);
    expect(photoCheck('telegram', { ...photo, width: 2_001, height: 100 }, '').shapeOutsideLimit).toBe(true);
    expect(photoCheck('telegram', { ...photo, width: 100, height: 2_001 }, '').shapeOutsideLimit).toBe(true);
    expect(photoCheck('bluesky', { ...photo, width: 2_001, height: 100 }, '').shapeOutsideLimit).toBe(false);
    expect(photoCheck('telegram', photo, 'a'.repeat(5000))).toMatchObject({
      descriptionOver: false,
      descriptionMax: null,
      captionMax: 1024,
    });
  });
});
