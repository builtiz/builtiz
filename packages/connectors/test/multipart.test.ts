import { describe, expect, it } from 'vitest';
import { multipart } from '../src/multipart.js';

describe('a multipart body built by hand', () => {
  it('reads back as the same fields and files, byte for byte, with words that need care', async () => {
    const payload = JSON.stringify({ content: 'Line one\r\nline "two" 🚀 --not-a-boundary', attachments: [{ id: 0, description: 'A chart' }] });
    const first = Uint8Array.from({ length: 70_000 }, (_, at) => at % 256);
    const second = new Uint8Array([0x0d, 0x0a, 0x2d, 0x2d, 0x00, 0xff]);
    const { bytes, contentType } = await multipart({ payload_json: payload, chat_id: '-100' }, [
      { name: 'files[0]', filename: 'image-1.png', contentType: 'image/png', bytes: first },
      { name: 'a"b\nc', filename: 'image-2.jpg', contentType: 'image/jpeg', bytes: second },
    ]);
    expect(contentType).toMatch(/^multipart\/form-data; boundary=----builtiz[0-9a-f]{32}$/);
    const form = await new Response(bytes as Uint8Array<ArrayBuffer>, { headers: { 'content-type': contentType } }).formData();
    expect(form.get('payload_json')).toBe(payload);
    expect(form.get('chat_id')).toBe('-100');
    const one = form.get('files[0]') as File;
    expect(one.name).toBe('image-1.png');
    expect(one.type).toBe('image/png');
    expect(new Uint8Array(await one.arrayBuffer())).toEqual(first);
    // The name is escaped on the wire and read back with its quote and a CRLF line break, as browsers send it.
    const two = form.get('a"b\r\nc') as File;
    expect(new Uint8Array(await two.arrayBuffer())).toEqual(second);
    // One copy of the files: the body is their bytes and little more.
    expect(bytes.length).toBeLessThan(first.length + second.length + payload.length + 1_000);
  });

  it('draws a new boundary each time', async () => {
    const a = await multipart({ x: '1' }, []);
    const b = await multipart({ x: '1' }, []);
    expect(a.contentType).not.toBe(b.contentType);
  });
});
