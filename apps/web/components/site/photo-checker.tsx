'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, Check, Copy, ImagePlus, LockKeyhole } from 'lucide-react';
import { countSeen, RULES } from '@builtiz/connectors/rules';
import { Button } from '@/components/ui/button';
import { NetworkIcon } from '@/components/network-mark';
import { PHOTO_NETWORKS, photoCheck, photoFormat, type PhotoInfo, type PhotoNetwork } from '@/lib/photo-checker';
import { readPicture } from '@/lib/profile-images';
import { TEXT_LINK } from './text-link';
import styles from './draft-example.module.css';

const MAX_FILE_BYTES = 12_000_000;
const MAX_ALT_INPUT = 12_000;
const number = (value: number) => value.toLocaleString('en-US');

function fileSize(bytes: number): string {
  if (bytes >= 1_000_000) return `${number(Math.ceil(bytes / 10_000) / 100)} MB`;
  if (bytes >= 1000) return `${number(Math.ceil(bytes / 100) / 10)} KB`;
  return `${number(bytes)} bytes`;
}

function RelatedToolLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" aria-describedby="photo-check-guide-note" className={TEXT_LINK}>
      {children}
    </a>
  );
}

function NetworkCheck({ network, photo, description }: { network: PhotoNetwork; photo: PhotoInfo | null; description: string }) {
  const result = photoCheck(network, photo, description);
  const name = RULES[network].name;
  const hasWarning = result.tooLarge || result.shapeOutsideLimit || result.descriptionOver;
  const hasDescription = result.descriptionMax !== null;
  const extraCharacters = result.descriptionMax === null ? 0 : result.characters - result.descriptionMax;
  return (
    <li className="grid min-w-0 gap-3 rounded-panel bg-card p-5 shadow-card sm:grid-cols-[minmax(7rem,0.75fr)_minmax(0,1fr)_minmax(0,1fr)] sm:items-start sm:gap-5">
      <div>
        <h3 className="flex items-center gap-2 text-lead font-semibold">
          <NetworkIcon network={network} className="size-6 shrink-0" />
          <RelatedToolLink href={`/networks/${network}`}>{name}</RelatedToolLink>
        </h3>
        {hasWarning ? (
          <span className="mt-2 inline-block rounded-lg bg-not-posted px-2 py-1 text-body font-semibold text-not-posted-foreground">Adjust before posting</span>
        ) : photo && (hasDescription ? !result.descriptionEmpty : true) ? (
          <span className="mt-2 inline-flex items-center gap-1 rounded-lg bg-posted px-2 py-1 text-body font-semibold text-posted-foreground"><Check aria-hidden className="size-4" /> Fits these checks</span>
        ) : null}
      </div>
      <div className="min-w-0 space-y-1">
        <h4 className="text-body font-semibold text-ink-secondary">Photo</h4>
        <p className="text-lead font-medium">{fileSize(result.maxBytes)} per image</p>
        {photo ? (
          <p className={`text-body ${result.tooLarge ? 'font-semibold text-not-posted-foreground' : 'text-ink-secondary'}`}>
            {result.tooLarge ? 'Make a smaller copy to fit this size.' : 'File size fits.'}
          </p>
        ) : null}
        {result.maxRatio !== undefined ? (
          <p className={`text-body ${result.shapeOutsideLimit ? 'font-semibold text-not-posted-foreground' : 'text-ink-secondary'}`}>
            {result.shapeOutsideLimit ? `Crop the long side to at most ${result.maxRatio} times the short side.` : `The long side may be up to ${result.maxRatio} times the short side.`}
          </p>
        ) : null}
        {network === 'mastodon' ? <p className="text-body text-ink-secondary">Limits can vary by Mastodon address.</p> : null}
      </div>
      <div className="min-w-0 space-y-1">
        <h4 className="text-body font-semibold text-ink-secondary">Image description</h4>
        {result.descriptionMax === null ? (
          <>
            <p className="text-lead font-medium">Use the caption</p>
            <p className="text-body text-ink-secondary">Include essential image details within the {number(result.captionMax ?? 0)}-character caption. Telegram has no separate image description here.</p>
          </>
        ) : (
          <>
            <p className="text-lead font-medium">{number(result.characters)} of {number(result.descriptionMax)} characters</p>
            <p className={`text-body ${result.descriptionOver ? 'font-semibold text-not-posted-foreground' : 'text-ink-secondary'}`}>
              {result.descriptionOver ? `Shorten by ${number(extraCharacters)} ${extraCharacters === 1 ? 'character' : 'characters'}.` : result.descriptionEmpty ? 'Describe what a reader needs to know.' : 'Image description is within the limit.'}
            </p>
          </>
        )}
      </div>
    </li>
  );
}

export function PhotoChecker() {
  const [photo, setPhoto] = useState<PhotoInfo | null>(null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');
  const [description, setDescription] = useState('');
  const [feedback, setFeedback] = useState('');
  const work = useRef({ bitmap: null as ImageBitmap | null, revision: 0, copyRevision: 0 });
  const preview = useRef<HTMLCanvasElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const textArea = useRef<HTMLTextAreaElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const current = work.current;
    setReady(true);
    return () => {
      current.revision++;
      current.copyRevision++;
      current.bitmap?.close();
      current.bitmap = null;
    };
  }, []);

  useLayoutEffect(() => {
    const canvas = preview.current;
    const image = work.current.bitmap;
    if (!photo || !canvas || !image) return;
    const scale = Math.min(1, 480 / Math.max(photo.width, photo.height));
    canvas.width = Math.max(1, Math.round(photo.width * scale));
    canvas.height = Math.max(1, Math.round(photo.height * scale));
    canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);
  }, [photo]);

  function cancelOpening() {
    work.current.revision++;
    setOpening(false);
    setError('');
  }

  function clear() {
    cancelOpening();
    work.current.bitmap?.close();
    work.current.bitmap = null;
    setPhoto(null);
    // Keep the description separately so changing the selected photo does not erase a draft.
  }

  async function open(file: File) {
    const attempt = ++work.current.revision;
    setError('');
    setOpening(true);
    let image: ImageBitmap | string;
    let format: PhotoInfo['format'] | null = null;

    if (file.size > MAX_FILE_BYTES) {
      image = 'Choose a JPG or PNG up to 12 MB.';
    } else if (typeof createImageBitmap !== 'function') {
      image = 'Open this tool in a newer browser to check photos.';
    } else {
      try {
        format = photoFormat(new Uint8Array(await file.slice(0, 8).arrayBuffer()));
        image = format
          ? await readPicture(file.slice(0, file.size, format))
          : 'Choose a JPG or PNG file.';
        if (typeof image === 'string' && format) {
          image = image.replace('JPG, PNG or WebP', 'JPG or PNG');
        }
      } catch {
        image = 'Your browser could not open this photo. Try another JPG or PNG.';
      }
    }

    if (attempt !== work.current.revision) {
      if (typeof image !== 'string') image.close();
      return;
    }
    setOpening(false);
    if (typeof image === 'string') {
      setError(image);
      return;
    }
    if (!format) {
      image.close();
      return;
    }
    work.current.bitmap?.close();
    work.current.bitmap = image;
    setPhoto({ format, bytes: file.size, width: image.width, height: image.height });
  }

  async function copy() {
    const attempt = ++work.current.copyRevision;
    try {
      await navigator.clipboard.writeText(description);
      if (attempt === work.current.copyRevision) setFeedback('Copied');
    } catch {
      if (attempt !== work.current.copyRevision) return;
      textArea.current?.focus();
      textArea.current?.select();
      setFeedback('Copy the selected text.');
    }
  }

  return (
    <div className="ph-no-capture mt-5 min-w-0 space-y-6 sm:mt-8">
      <section aria-labelledby="photo-check-input-heading" className="rounded-panel bg-card p-5 shadow-card sm:p-7">
        <h2 id="photo-check-input-heading" className="text-display">Choose a photo and write its description</h2>
        <div className="mt-5 grid min-w-0 gap-6 md:grid-cols-2 md:gap-8">
          <div className="min-w-0">
            <div className={`grid min-h-28 place-items-center overflow-hidden rounded-xl p-4 sm:min-h-48 ${styles.paper}`}>
              {photo ? (
                <canvas ref={preview} role="img" aria-label="Your selected photo" className="max-h-56 max-w-full rounded-lg object-contain" />
              ) : (
                <div className="grid justify-items-center gap-2 text-center">
                  <span className="grid size-11 place-items-center rounded-xl bg-card shadow-card sm:size-14"><ImagePlus aria-hidden className="size-6 text-ink-secondary sm:size-8" /></span>
                  <p className="text-lead font-semibold">Add your photo</p>
                  <p className="text-body text-ink-secondary">JPG or PNG, up to 12 MB</p>
                </div>
              )}
            </div>
            {photo ? (
              <dl className="mt-3 grid grid-cols-3 gap-2 rounded-xl bg-background p-3 text-body">
                <div className="min-w-0"><dt className="text-ink-secondary">File type</dt><dd className="font-semibold">{photo.format === 'image/jpeg' ? 'JPEG' : 'PNG'}</dd></div>
                <div className="min-w-0"><dt className="text-ink-secondary">File size</dt><dd className="font-semibold wrap-anywhere" title={`${number(photo.bytes)} bytes`}>{fileSize(photo.bytes)}</dd></div>
                <div className="min-w-0"><dt className="text-ink-secondary">Pixels</dt><dd className="font-semibold wrap-anywhere">{number(photo.width)} × {number(photo.height)}</dd></div>
              </dl>
            ) : null}
            <input ref={input} hidden type="file" aria-label="Photo file" accept="image/jpeg,image/png" onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) void open(file);
            }} />
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Button type="button" size={photo ? 'default' : 'hero'} variant={photo ? 'outline' : 'default'} className="min-h-11" data-main={photo ? undefined : ''} disabled={!ready || opening} onClick={() => input.current?.click()}>
                <ImagePlus aria-hidden /> {opening ? 'Checking photo…' : photo ? 'Change photo' : 'Choose photo'}
              </Button>
              {photo || opening ? <Button type="button" variant="ghost" className="min-h-11" onClick={opening ? cancelOpening : clear}>{opening ? 'Cancel' : 'Remove photo'}</Button> : null}
            </div>
            <p role="status" className="sr-only">
              {photo && !opening ? 'Photo checked. Review the results for five networks below.' : ''}
            </p>
            {error ? <p role="alert" className="mt-2 text-body font-semibold text-not-posted-foreground">{error}{photo ? ' Your previous photo remains selected.' : ''}</p> : null}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <label htmlFor="photo-check-alt" className="text-lead font-semibold">Image description</label>
              <span className="text-body text-ink-secondary" id="photo-check-count">{number(countSeen(description))} characters</span>
            </div>
            <textarea id="photo-check-alt" ref={textArea} dir="auto" translate="no" maxLength={MAX_ALT_INPUT}
              className="mt-2 block min-h-36 w-full min-w-0 resize-y rounded-xl border border-input-edge/70 bg-card px-4 py-3 text-title leading-7 placeholder:text-muted-foreground"
              placeholder="A volunteer fixes a red bicycle in a busy repair café."
              value={description}
              aria-describedby="photo-check-tip photo-check-count"
              onChange={event => {
                work.current.copyRevision++;
                setFeedback('');
                setDescription(event.currentTarget.value);
              }}
            />
            <p id="photo-check-tip" className="mt-2 text-body text-ink-secondary">Describe the subject and any important details or words in the image. A shorter description can work across more networks.</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" className="min-h-11" disabled={!ready || !description.trim()} onClick={copy}>
                {feedback === 'Copied' ? <Check aria-hidden /> : <Copy aria-hidden />} Copy image description
              </Button>
              {feedback ? <span role="status" className="text-body">{feedback}</span> : null}
            </div>
          </div>
        </div>
        {photo ? (
          <button type="button" className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-lg border border-input-edge/35 bg-background px-3 text-body font-semibold hover:bg-accent" onClick={() => {
            const results = document.getElementById('photo-check-results');
            results?.focus({ preventScroll: true });
            results?.scrollIntoView({ block: 'start', behavior: 'instant' });
          }}>
            See checks for five networks <ArrowDown aria-hidden="true" className="size-4" />
          </button>
        ) : null}
        <p className="mt-5 flex items-start gap-2 border-t border-input-edge/30 pt-4 text-body text-ink-secondary">
          <LockKeyhole aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>Your photo and image description stay in this tab. Copy your description before closing or reloading the page.</span>
        </p>
      </section>
      <section aria-labelledby="photo-check-results" className={`rounded-panel p-3 sm:p-5 ${styles.paper}`}>
        <h2 id="photo-check-results" tabIndex={-1} className="scroll-mt-3 text-display">Compare five networks</h2>
        <p className="mt-2 text-body text-ink-secondary">These are the photo and image description limits Builtiz uses. A larger file may fit after Builtiz prepares a smaller copy. Network limits and account permissions can still affect delivery.</p>
        <p id="photo-check-guide-note" className="mt-2 text-body text-ink-secondary">The network guides and post checker open in a new tab to keep your work here.</p>
        <ul className="mt-4 space-y-3">
          {PHOTO_NETWORKS.map(network => <NetworkCheck key={network} network={network} photo={photo} description={description} />)}
        </ul>
        <p className="mt-4 text-body text-ink-secondary [&_a]:text-foreground [&_a:hover]:decoration-2">Need text for the post itself? <RelatedToolLink href="/tools/social-post-checker">Compare post lengths</RelatedToolLink>.</p>
      </section>
      <noscript><p className="text-lead text-ink-secondary">Enable JavaScript to check a photo and count characters in its description on your device.</p></noscript>
    </div>
  );
}
