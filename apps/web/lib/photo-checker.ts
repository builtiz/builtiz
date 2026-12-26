import { countSeen, imageProblems, RULES } from '@builtiz/connectors/rules';

/** The five public photo destinations covered by this tool. */
export const PHOTO_NETWORKS = ['bluesky', 'mastodon', 'linkedin', 'discord', 'telegram'] as const;
export type PhotoNetwork = (typeof PHOTO_NETWORKS)[number];

export type PhotoFormat = 'image/jpeg' | 'image/png';

export type PhotoInfo = {
  format: PhotoFormat;
  bytes: number;
  width: number;
  height: number;
};

/** Identify the bytes, even if a file was renamed or the browser didn't supply a MIME type. */
export function photoFormat(header: Uint8Array): PhotoFormat | null {
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, i) => header[i] === byte)) {
    return 'image/png';
  }
  if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) {
    return 'image/jpeg';
  }
  return null;
}

export function photoCheck(network: PhotoNetwork, photo: PhotoInfo | null, altText: string) {
  const rules = RULES[network].images!;
  const problems = photo ? imageProblems(network, [{
    id: 'local-photo',
    contentType: photo.format,
    width: photo.width,
    height: photo.height,
    description: altText,
  }], '') : [];
  const characters = countSeen(altText);
  return {
    maxBytes: rules.maxBytes,
    maxRatio: rules.maxRatio,
    tooLarge: photo !== null && photo.bytes > rules.maxBytes,
    shapeOutsideLimit: problems.some(problem => problem.kind === 'shape_not_taken'),
    characters,
    descriptionMax: rules.descriptionMax,
    descriptionOver: rules.descriptionMax !== null && characters > rules.descriptionMax,
    captionMax: rules.textMaxWithImages,
    descriptionEmpty: !altText.trim(),
  };
}
