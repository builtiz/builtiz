/** heic-decode ships no types. It answers a HEIC file's images as RGBA bytes, already turned upright. */
declare module 'heic-decode' {
  interface Pixels {
    width: number;
    height: number;
    data: Uint8ClampedArray;
  }
  interface Picture {
    width: number;
    height: number;
    /** Only this opens the pixels: the size above is read first. */
    decode(): Promise<Pixels>;
  }
  const decode: {
    (input: { buffer: Uint8Array }): Promise<Pixels>;
    all(input: { buffer: Uint8Array }): Promise<Picture[] & { dispose(): void }>;
  };
  export default decode;
}
