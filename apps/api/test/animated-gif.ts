import sharp from 'sharp';

/** Two differently colored frames so the encoder keeps both. Dimensions describe one frame. */
export async function animatedGif(width = 40, height = 40): Promise<Buffer> {
  const frame = (background: string) => sharp({ create: { width, height, channels: 3, background } }).raw().toBuffer();
  const frames = Buffer.concat([await frame('#ff0000'), await frame('#0000ff')]);
  const gif = await sharp(frames, { raw: { width, height: height * 2, channels: 3, pageHeight: height } }).gif({ loop: 0 }).toBuffer();
  const { pages } = await sharp(gif).metadata();
  if (pages !== 2) throw new Error('The animation fixture must contain two frames.');
  return gif;
}
