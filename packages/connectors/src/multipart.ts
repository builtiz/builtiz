/**
 * A `multipart/form-data` body for a network that takes files inside the call itself (Telegram, Discord), built with
 * Node's own `FormData`, so the boundary and the escaping of names are the platform's, not ours. Answers the bytes
 * and the content type with its boundary, ready for `HttpRequest.bytes`.
 */
export interface FilePart {
  /** The form field's name (`files[0]`, `photo`). */
  name: string;
  filename: string;
  contentType: string;
  bytes: Uint8Array;
}

export async function multipart(fields: Record<string, string>, files: readonly FilePart[]): Promise<{ bytes: Uint8Array; contentType: string }> {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  for (const file of files) form.append(file.name, new Blob([file.bytes as Uint8Array<ArrayBuffer>], { type: file.contentType }), file.filename);
  const request = new Request('http://multipart.invalid/', { method: 'POST', body: form });
  return { bytes: new Uint8Array(await request.arrayBuffer()), contentType: request.headers.get('content-type') ?? 'multipart/form-data' };
}

/** A file name for an image of a post: its place in the post and an ending for its type, never the person's own name for it. */
export function imageFilename(position: number, contentType: string): string {
  const ending = contentType === 'image/png' ? 'png' : contentType === 'image/gif' ? 'gif' : 'jpg';
  return `image-${position + 1}.${ending}`;
}
