/** heic-decode ships no types. It answers the first image of a HEIC file as RGBA bytes, already turned upright. */
declare module 'heic-decode' {
  export default function decode(input: { buffer: Uint8Array }): Promise<{ width: number; height: number; data: Uint8ClampedArray }>;
}
