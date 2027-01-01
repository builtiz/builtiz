'use client';

import type { AttachedMedia } from '@builtiz/contracts';
import { Images } from 'lucide-react';
import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { currentAccount } from '../lib/current-account';
import { listDrafts, readDraft } from '../lib/drafts-api';
import { listPosts } from '../lib/posts-api';
import { readMedia } from '../lib/media-api';
import { smallPicture } from '../lib/draft-images';
import { useTimeZone } from '../lib/time-zone';
import { zoneSentence } from '../lib/schedule-times';
import { mediaSourceLabel, recentMediaSources, reusableMedia, type MediaSource } from '../lib/media-reuse';

export interface MediaReuseOptions {
  draftId: string | null;
  media: readonly AttachedMedia[];
  room: number;
  onAdd: (media: AttachedMedia) => boolean;
}

/** Reuse files still kept by your own drafts or deliveries. No separate store or upload is involved. */
export function MediaReuse({ owner, phone, videos, options, trigger }: {
  owner: string;
  phone: boolean;
  videos: boolean;
  options: MediaReuseOptions;
  trigger: Pick<ComponentProps<typeof Button>, 'tabIndex' | 'onFocus'> & { 'data-tool': string };
}) {
  const [open, setOpen] = useState(false);
  const [sources, setSources] = useState<MediaSource[] | null>(null);
  const [sourceId, setSourceId] = useState('');
  const [files, setFiles] = useState<AttachedMedia[] | null>(null);
  const [sourceWarning, setSourceWarning] = useState('');
  const [warning, setWarning] = useState('');
  const [fileFailed, setFileFailed] = useState(false);
  const { shown: zone } = useTimeZone();
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  useEffect(() => () => { request.current += 1; }, []);
  const valid = (token: number) => request.current === token && currentAccount() === owner;

  async function loadSources() {
    const token = ++request.current;
    setSources(null);
    setSourceId('');
    setFiles(null);
    setSourceWarning('');
    setWarning('');
    setFileFailed(false);
    setBusy(false);
    const result = await Promise.allSettled([
      listDrafts('', null, owner),
      listPosts('scheduled', null, owner),
      listPosts('posted', null, owner),
    ] as const);
    if (!valid(token)) return;
    const recent = recentMediaSources(options.draftId,
      result[0].status === 'fulfilled' ? result[0].value.drafts : [],
      result[1].status === 'fulfilled' ? result[1].value.posts : [],
      result[2].status === 'fulfilled' ? result[2].value.posts : [],
    );
    setSources(recent);
    if (recent.length === 1 && result.every(value => value.status === 'fulfilled')) {
      await choose(recent[0]!.id);
    }
    if (result.some(value => value.status === 'rejected')) {
      setSourceWarning(recent.length ? "Builtiz couldn't load every recent draft or post. You can use the ones shown, or try again." : "Builtiz couldn't check every recent draft or post. Try again.");
    }
  }

  async function choose(id: string) {
    setSourceId(id);
    setFiles(null);
    setWarning('');
    setFileFailed(false);
    const token = ++request.current;
    if (!id) return;
    try {
      const draft = await readDraft(id, owner);
      if (valid(token)) setFiles(reusableMedia(draft, videos));
    } catch {
      if (valid(token)) {
        setFiles([]);
        setFileFailed(true);
        setWarning("Builtiz couldn't open that draft or post. Try again.");
      }
    }
  }

  async function add(file: AttachedMedia) {
    const token = ++request.current;
    setBusy(true);
    setWarning('');
    try {
      const ready = await readMedia(file.id, owner);
      if (!valid(token)) return;
      if (ready.id !== file.id || ready.state !== 'ready' || !options.onAdd(file)) {
        setWarning("This file couldn't be added. Check the space in your draft or choose another file.");
        return;
      }
      setOpen(false);
      request.current += 1;
    } catch {
      if (valid(token)) setWarning("Builtiz couldn't find that file. It may no longer be kept with the post.");
    } finally {
      if (valid(token)) setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={next => {
      setOpen(next);
      if (next) void loadSources();
      else request.current += 1;
    }}>
      <DialogTrigger asChild>
        <Button {...trigger} type="button" variant="ghost" size="sm" aria-disabled={options.room <= 0} onClick={event => { if (options.room <= 0) event.preventDefault(); }} className="text-body text-ink-secondary pointer-coarse:h-11 aria-disabled:opacity-50" aria-label="Reuse media" title="Reuse media">
          <Images aria-hidden />
          <span className={phone ? 'sr-only' : 'max-[1023px]:sr-only'}>Reuse media</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogTitle>Reuse media</DialogTitle>
        <DialogDescription>Pick a recent draft or post to reuse an image{videos ? ' or video' : ''} it still holds. The file stays on its original post.</DialogDescription>
        {sources === null ? (
          <p role="status" className="py-4 text-ink-secondary">Finding recent drafts and posts…</p>
        ) : sources.length ? (
          <label className="grid gap-1.5 font-medium">
            Draft or post
            <select value={sourceId} onChange={event => void choose(event.target.value)} disabled={busy} className="min-w-0 w-full rounded-lg border border-input-edge bg-card px-3 py-2.5">
              <option value="">Choose one</option>
              {sources.map(source => <option key={source.id} value={source.id}>{mediaSourceLabel(source, zone)}</option>)}
            </select>
            <span className="text-xs font-normal text-ink-secondary">{zoneSentence(zone)}</span>
          </label>
        ) : sourceWarning ? null : (
          <p className="rounded-lg bg-muted p-4">No other recent drafts or posts. Add a file to a draft to reuse it later.</p>
        )}
        {sourceWarning ? <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted p-3 text-body"><p role="status" className="flex-1">{sourceWarning}</p><Button variant="outline" disabled={busy} onClick={() => void loadSources()}>Refresh sources</Button></div> : null}
        {sourceId && files === null ? <p role="status">Finding its media…</p> : null}
        {files?.length === 0 && sourceId && !warning ? <p className="rounded-lg bg-muted p-4">There are no reusable files on this draft or post.</p> : null}
        {files && files.length > 0 ? (
          <ul className="grid grid-cols-2 gap-3">
            {files.map((file, index) => {
              const picture = smallPicture(file);
              const already = options.media.some(image => image.id === file.id);
              const name = file.description || `${file.kind === 'video' ? 'Video' : 'Image'} ${index + 1}`;
              return <li key={file.id}>
                <button type="button" disabled={already || busy || options.room <= 0} className="flex w-full min-w-0 flex-col overflow-hidden rounded-xl border border-input-edge/50 bg-card p-2 text-left hover:border-foreground disabled:opacity-60" onClick={() => void add(file)} aria-label={already ? name + ' already on this draft' : 'Add ' + name}>
                  {picture ? <img className="aspect-square w-full rounded-lg bg-muted object-contain" src={picture} alt="" loading="lazy" decoding="async" /> : <div className="grid aspect-square w-full place-items-center rounded-lg bg-muted"><Images aria-hidden /></div>}
                  <span className="mt-2 w-full truncate text-xs font-medium">{name}</span>
                  <span className="mt-1 text-xs text-ink-secondary">{already ? 'On this draft' : 'Add to draft'}</span>
                </button>
              </li>;
            })}
          </ul>
        ) : null}
        {warning ? <p role="status" className="rounded-lg bg-muted p-3 text-body">{warning}</p> : null}
        {busy ? <p role="status">Checking the file…</p> : null}
        {fileFailed && !busy ? <Button variant="outline" onClick={() => void choose(sourceId)}>Try opening this source again</Button> : null}
      </DialogContent>
    </Dialog>
  );
}
