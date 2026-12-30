import type { Locator } from '@playwright/test';

/** Which picture is drawn and how large, against its size in the app (half its pixels: the pictures are taken at twice the size). */
export const drawn = (picture: Locator) => picture.evaluate(async (element) => {
  const image = element as HTMLImageElement;
  // A picture that has not loaded says it is 0 px wide, and every check on its size would pass.
  image.loading = 'eager';
  await image.decode();
  return { src: image.currentSrc, width: image.getBoundingClientRect().width, appWidth: image.naturalWidth / 2 };
});
