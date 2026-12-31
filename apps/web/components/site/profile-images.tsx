'use client';

import { useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { Download, ImagePlus, RotateCcw, UserRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import type { BioDestination } from '@/lib/site-bio-destinations';
import { NetworkIcon } from './network-icon';
import styles from './draft-example.module.css';
import { H2_REFERENCE, STANDALONE_LINK } from './site-pieces';
import { CENTER, PICTURE_SIZES, cropArea, drawPicture, movePicture, pictureFile, picturePicker, type Frame, type PictureFormat } from '@/lib/profile-images';

const quiet = 'min-h-11 border-input-edge/60 text-lead font-semibold transition-colors';
const axes = [
  { key: 'zoom', label: 'Zoom', min: 100, max: 400 },
  { key: 'x', label: 'Horizontal position', min: 0, max: 100 },
  { key: 'y', label: 'Vertical position', min: 0, max: 100 },
] as const;

type Profile = {
  name: string;
  text: string;
  sample: boolean;
  network: BioDestination;
  networks: BioDestination[];
  onNetwork: (id: BioDestination['id']) => void;
  onPicture: (present: boolean) => void;
  onName: () => void;
};

/** Local only. The picker has no form field name, and the original file never gets a URL. */
export function ProfileImages({ name, text, sample, network, networks, onNetwork, onPicture, onName }: Profile) {
  const circle = useRef<HTMLCanvasElement>(null);
  const [preset, setPreset] = useState(0);
  const size = PICTURE_SIZES[preset]!;
  const square = size.width === size.height;
  const input = useRef<HTMLInputElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  const [picker] = useState(picturePicker);
  const [selected, setSelected] = useState<{ id: number; image: ImageBitmap } | null>(null);
  const [ready, setReady] = useState(false);
  const [opening, setOpening] = useState(false);
  const [problem, setProblem] = useState('');

  // Cancel pending decodes as soon as a replacement kit unmounts this picker.
  useLayoutEffect(() => {
    setReady(true);
    return picker.clear;
  }, [picker]);

  async function open(file: File) {
    setProblem('');
    setOpening(true);
    const next = await picker.open(file);
    if (!next) return;
    setOpening(false);
    if (typeof next === 'string') setProblem(next);
    else {
      setPreset(0);
      setSelected(next);
      onPicture(true);
    }
  }

  return (
    <section id="pictures" tabIndex={-1} aria-labelledby="picture-heading" className="ph-no-capture min-w-0 scroll-mt-24">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <h2 className={H2_REFERENCE} id="picture-heading">Profile preview</h2>
        <a className={STANDALONE_LINK} href={sample ? '#description' : '#versions'}>{sample ? 'Write my own bio' : 'Back to editing'}</a>
      </div>
      <p className="mt-1 text-lead text-ink-secondary">See your picture and bio together. Each network’s layout may differ.</p>
      <div className="@container mt-4 min-w-0 rounded-2xl bg-card p-4 shadow-card sm:p-6">
        <div className="grid min-w-0 items-center gap-5 @min-[39rem]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] @min-[39rem]:gap-8">
          <div className={`min-w-0 space-y-3 rounded-2xl p-4 sm:p-5 ${styles.paper}`}>
            <div className="flex items-center gap-2">
              <NetworkIcon network={network.id} className="size-6" />
              <NativeSelect aria-label="Preview network" value={network.id} className="max-w-40 min-w-0 font-semibold [&_select]:min-h-11"
                onChange={event => onNetwork(networks[event.target.selectedIndex]!.id)}>
                {networks.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </NativeSelect>
            </div>
            <div className="rounded-xl bg-card p-4">
              <div className="flex items-center gap-3">
                {selected ?
                  <canvas ref={circle} role="img" aria-label="Round picture preview" width={160} height={160} className="size-16 shrink-0 rounded-full bg-background shadow-card sm:size-20" /> :
                  <span className="grid size-16 shrink-0 place-items-center rounded-full bg-secondary sm:size-20"><UserRound aria-hidden className="size-8 text-ink-secondary" /></span>}
                <div className="min-w-0">
                  {sample && <p className="text-body text-ink-secondary">Example</p>}
                  {name ? <p dir="auto" className="text-step font-semibold wrap-anywhere">{name}</p> :
                    <button type="button" className={STANDALONE_LINK} onClick={onName}>Add your name</button>}
                </div>
              </div>
              <div className="mt-3">
                <p className="text-body font-semibold text-ink-secondary">{network.name} · {network.field}</p>
                <p dir="auto" className="mt-1 text-lead whitespace-pre-wrap wrap-anywhere">{text || <span className="text-ink-secondary">No text yet.</span>}</p>
              </div>
            </div>
          </div>
          <div className="min-w-0 space-y-2">
            <h3 className="text-step font-semibold">{square ? 'Profile picture' : 'Banner'}</h3>
            <p className="text-lead">{square ? 'Preview a round crop and download a square picture.' : 'Cropping the banner keeps your profile picture unchanged.'}</p>
            <div className="flex flex-wrap items-center gap-2">
              <input hidden aria-label="Picture file" ref={input} type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (file) void open(file);
              }} />
              <Button type="button" ref={choose} variant="outline" className={quiet} disabled={!ready}
                aria-describedby="picture-files" aria-disabled={opening} onClick={() => { if (!opening) input.current?.click(); }}>
                <ImagePlus aria-hidden="true" />{selected ? 'Change picture' : 'Add profile picture'}
              </Button>
              {selected ? (
                <Button type="button" variant="ghost" className="min-h-11 text-lead" onClick={() => {
                  picker.clear();
                  setSelected(null);
                  setPreset(0);
                  onPicture(false);
                  setOpening(false);
                  setProblem('');
                  choose.current?.focus();
                }}>Remove</Button>
              ) : null}
            </div>
            <p className="text-body text-ink-secondary" id="picture-files">JPG, PNG or WebP up to 12 MB. Your picture stays on this device and out of the saved kit.</p>
          </div>
        </div>
        <p role="status" className="text-lead empty:hidden">{opening ? 'Opening picture…' : selected && !problem ? <span className="sr-only">Picture ready to crop.</span> : ''}</p>
        {problem ? <p role="alert" className="mt-3 text-lead text-destructive">{problem}{selected ? ' Your previous picture is still here.' : ''}</p> : null}
        {selected ? <PictureEditor key={selected.id} image={selected.image} circle={circle} preset={preset} setPreset={setPreset} /> : null}
      </div>
    </section>
  );
}

function PictureEditor({ image, circle, preset, setPreset }: {
  image: ImageBitmap;
  circle: RefObject<HTMLCanvasElement | null>;
  preset: number;
  setPreset: (value: number) => void;
}) {
  const [avatar, setAvatar] = useState(CENTER);
  const [banner, setBanner] = useState(CENTER);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const preview = useRef<HTMLCanvasElement>(null);
  const thumbnail = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ id: number; frame: Frame; x: number; y: number } | null>(null);
  const active = useRef(false);
  const size = PICTURE_SIZES[preset]!;
  const square = size.width === size.height;
  // Adjusting a banner must not move the face in a previously chosen avatar crop.
  const frame = square ? avatar : banner;
  const setFrame = square ? setAvatar : setBanner;
  const area = cropArea(image, size, frame);
  const canMove = { zoom: true, x: image.width - area.width > 0.001, y: image.height - area.height > 0.001 };

  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  useLayoutEffect(() => {
    try {
      const crop = cropArea(image, size, frame);
      drawPicture(preview.current!, image, crop);
      // Scale from the crop. While editing a banner, leave the profile card's round picture alone.
      for (const canvas of [thumbnail.current, square ? circle.current : null]) {
        if (!canvas) continue;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error();
        const { width, height } = canvas;
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(preview.current!, 0, 0, width, height);
      }
      setError('');
    } catch {
      setError('The preview could not open. Try a smaller picture.');
    }
    setNotice('');
  }, [image, size, square, frame, circle]);

  function move(event: PointerEvent<HTMLCanvasElement>) {
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return;
    const rect = event.currentTarget.getBoundingClientRect();
    setFrame(movePicture(image, size, start.frame, (event.clientX - start.x) / rect.width, (event.clientY - start.y) / rect.height));
  }

  async function download(format: PictureFormat) {
    if (saving) return;
    setSaving(true);
    setNotice('');
    try {
      const { blob, filename } = await pictureFile(image, size, frame, format);
      if (!active.current) return;
      const link = document.createElement('a');
      const url = URL.createObjectURL(blob);
      try {
        link.download = filename;
        link.href = url;
        link.click();
        setNotice(`Check your downloads for ${filename}.`);
      } finally {
        // Give the browser time to start reading before releasing the exported copy.
        setTimeout(() => URL.revokeObjectURL(url), 30_000);
      }
    } catch {
      setNotice('Your browser could not save this file. Try another size or format.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-5 grid min-w-0 gap-5 border-t pt-5 @min-[39rem]:grid-cols-2 @min-[39rem]:gap-8">
      <div className="flex min-w-0 flex-col items-center justify-center gap-4 rounded-2xl bg-secondary p-4">
        <canvas
          ref={preview}
          role="img"
          aria-label={square ? 'Square picture preview' : 'Banner preview'}
          width={square ? 640 : 960}
          height={square ? 640 : 960 * size.height / size.width}
          className={`block h-auto w-full bg-card shadow-card ${square ? 'max-w-[17rem]' : ''} ${canMove.x || canMove.y ? 'touch-none cursor-grab active:cursor-grabbing' : ''}`}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0 || !(canMove.x || canMove.y)) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { id: event.pointerId, frame, x: event.clientX, y: event.clientY };
          }}
          onPointerMove={move}
          onPointerCancel={(event) => { if (drag.current?.id === event.pointerId) setFrame(drag.current.frame); }}
          onLostPointerCapture={() => { drag.current = null; }}
        />
      </div>
      <div className="min-w-0 self-center">
        <label className="block text-lead font-semibold">
          Download size in pixels
          <NativeSelect className="mt-2 min-w-0 font-normal [&_select]:min-h-11" value={preset} onChange={(event) => setPreset(Number(event.target.value))}>
            {PICTURE_SIZES.map(({ width, height }, i) => (
              <option key={width} value={i}>{width === height ? 'Square' : 'Banner'} · {width} × {height}</option>
            ))}
          </NativeSelect>
        </label>
        <div className="mt-4 flex items-center gap-3">
          <div className="min-w-0 flex-1">
            {axes.map(({ key, label, min, max }) => (
              <label key={key} className="block text-lead">
                <span className="flex flex-wrap justify-between gap-x-2 font-semibold">{label}
                  <span aria-hidden="true" className="font-normal text-ink-secondary tabular-nums">{frame[key]}%</span>
                </span>
                <input type="range" min={min} max={max} value={frame[key]} aria-valuetext={`${frame[key]}%`} disabled={!canMove[key]}
                  onChange={(event) => setFrame({ ...frame, [key]: Number(event.target.value) })}
                  className="block h-11 w-full min-w-0 cursor-pointer accent-foreground disabled:cursor-default" />
              </label>
            ))}
          </div>
          {/* The full preview can scroll out of view when a phone user moves the sliders. */}
          <canvas ref={thumbnail} aria-hidden="true" width={192} height={square ? 192 : 192 * size.height / size.width}
            className={`h-auto w-16 shrink-0 bg-card shadow-card @min-[26rem]:w-20 ${square ? 'rounded-full' : 'rounded-sm'}`} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-2">
          <p className="min-w-[min(100%,10rem)] flex-1 text-body leading-5 text-ink-secondary">Drag the picture or use the sliders. Zoom in to move in any direction.</p>
          <Button type="button" variant="ghost" className="min-h-11" onClick={() => setFrame(CENTER)}>
            <RotateCcw aria-hidden="true" />Reset crop
          </Button>
        </div>
        {area.width + 0.001 < size.width ? <p className="mt-2 text-body text-ink-secondary">This crop may look soft at this size.</p> : null}
        {error ? <p role="alert" className="mt-3 text-lead text-destructive">{error}</p> : (
          <div className="mt-4 flex flex-wrap gap-2">
            <Button type="button" variant="outline" className={quiet} aria-disabled={saving} onClick={() => download('image/png')}>
              <Download aria-hidden="true" />Save PNG
            </Button>
            <Button type="button" variant="outline" className={quiet} aria-disabled={saving} onClick={() => download('image/jpeg')}>
              <Download aria-hidden="true" />Save JPG
            </Button>
          </div>
        )}
        <p className="mt-2 text-body text-ink-secondary">PNG keeps transparent areas. JPG fills them with white.</p>
        <p role="status" className="mt-2 break-words text-lead empty:hidden">{saving ? 'Preparing file…' : notice}</p>
      </div>
    </div>
  );
}
