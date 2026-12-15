/**
 * A `multipart/form-data` body for a network that takes files inside the call itself (Telegram, Discord). Built by
 * hand into one buffer, so a post's images are copied once: Node's own `FormData` copied each file into a Blob and
 * then the whole body again (by reading, not measured: about 150 MB for ten 5 MB images, against 50 MB now). Names are escaped as browsers
 * do (WHATWG: `"` as %22, line breaks as %0D%0A). Answers the bytes and the content type with its boundary, ready for
 * `HttpRequest.bytes`.
 */
export interface FilePart {
  /** The form field's name (`files[0]`, `photo`). */
  name: string;
  filename: string;
  contentType: string;
  bytes: Uint8Array;
}

const encoder = new TextEncoder();
const escaped = (name: string) => name.replace(/\r\n|\r|\n/g, '%0D%0A').replace(/"/g, '%22');

export async function multipart(fields: Record<string, string>, files: readonly FilePart[]): Promise<{ bytes: Uint8Array; contentType: string }> {
  const random = new Uint8Array(16);
  globalThis.crypto.getRandomValues(random);
  const boundary = `----builtiz${Array.from(random, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
  const pieces: Uint8Array[] = [];
  for (const [name, value] of Object.entries(fields)) {
    pieces.push(encoder.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${escaped(name)}"\r\n\r\n${value}\r\n`));
  }
  for (const file of files) {
    pieces.push(encoder.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${escaped(file.name)}"; filename="${escaped(file.filename)}"\r\nContent-Type: ${file.contentType}\r\n\r\n`));
    pieces.push(file.bytes);
    pieces.push(encoder.encode('\r\n'));
  }
  pieces.push(encoder.encode(`--${boundary}--\r\n`));
  const bytes = new Uint8Array(pieces.reduce((total, piece) => total + piece.length, 0));
  let at = 0;
  for (const piece of pieces) {
    bytes.set(piece, at);
    at += piece.length;
  }
  return { bytes, contentType: `multipart/form-data; boundary=${boundary}` };
}

/** A file name for an image of a post: its place in the post and an ending for its type, never the person's own name for it. */
export function imageFilename(position: number, contentType: string): string {
  const ending = contentType === 'image/png' ? 'png' : contentType === 'image/gif' ? 'gif' : 'jpg';
  return `image-${position + 1}.${ending}`;
}
