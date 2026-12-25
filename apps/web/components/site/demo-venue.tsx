import { useId, useRef, useState } from 'react';
import { demoVenueChanges, NEW_DEMO_VENUE, type DemoVenueChange } from '@/lib/site-demo-venue';
import type { SchedulePost } from '@/lib/site-demo-schedule';

const actionClass = 'min-h-11 rounded-sm text-body font-semibold text-link underline underline-offset-4 hover:text-foreground disabled:cursor-default disabled:text-muted-foreground disabled:no-underline';

type Props = {
  posts: SchedulePost[];
  onChange: (changes: readonly DemoVenueChange[], direction: 'apply' | 'undo') => void;
};

export function DemoVenue({ posts, onChange }: Props) {
  const id = useId();
  const summary = useRef<HTMLElement>(null);
  const [selected, setSelected] = useState<DemoVenueChange['network'][]>([]);
  const [applied, setApplied] = useState<DemoVenueChange[]>([]);
  const [status, setStatus] = useState('');
  const changes = demoVenueChanges(posts);
  const chosen = changes.filter(({ network }) => selected.includes(network));
  const canUndo = applied.filter(({ network, after }) => posts.some((post) => post.network === network && post.text === after));
  if (changes.length === 0 && applied.length === 0 && !status) return null;

  function apply() {
    summary.current?.focus({ preventScroll: true });
    onChange(chosen, 'apply');
    setApplied([...canUndo, ...chosen]);
    setSelected([]);
    setStatus(chosen.length === 1 ? 'Meeting place updated in one post.' : 'Meeting place updated in both posts.');
  }

  function undo() {
    summary.current?.focus({ preventScroll: true });
    onChange(canUndo, 'undo');
    setApplied([]);
    setStatus('Meeting place restored.');
  }

  return (
    <details className="mt-4 rounded-xl border border-input-edge/60 px-4">
      <summary ref={summary} className="min-h-11 cursor-pointer rounded-sm py-3 text-body font-semibold">Try a change to the photo walk</summary>
      <div className="pb-3">
        {changes.length > 0 ? (
          <fieldset>
            <legend className="text-body font-semibold">The walk now meets at the east gate. Choose which posts to update.</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {changes.map(({ network, after }) => {
                const name = posts.find((post) => post.network === network)?.name;
                const [lead, tail] = after.split(NEW_DEMO_VENUE);
                return (
                  <label key={network} className="flex min-w-0 cursor-pointer items-start gap-3 rounded-lg bg-secondary p-3 text-body">
                    <input
                      type="checkbox"
                      aria-label={`Update ${name} post`}
                      aria-describedby={`${id}-${network}`}
                      className="mt-0.5 size-4 shrink-0 accent-foreground"
                      checked={selected.includes(network)}
                      onChange={(event) => {
                        const checked = event.currentTarget.checked;
                        setSelected((before) => checked ? [...before, network] : before.filter((one) => one !== network));
                      }}
                    />
                    <span className="min-w-0">
                      <strong>{name}</strong>
                      <span id={`${id}-${network}`} className="mt-1 block whitespace-pre-wrap [overflow-wrap:anywhere]">
                        {lead}<mark className="rounded-sm bg-scheduled text-scheduled-foreground">{NEW_DEMO_VENUE}</mark>{tail}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        ) : null}
        <div className="flex flex-wrap items-center gap-x-4">
          {changes.length > 0 ? (
            <button type="button" className={actionClass} onClick={apply} disabled={chosen.length === 0}>
              Update selected posts
            </button>
          ) : null}
          {canUndo.length > 0 ? (
            <button type="button" className={actionClass} onClick={undo}>
              Undo venue change
            </button>
          ) : null}
        </div>
        <p role="status" className="text-body text-ink-secondary">{status}</p>
      </div>
    </details>
  );
}
