/** Small illustrations on the same dotted paper as the assistant guides. Labels carry all the meaning. */
export type WorkspaceArtName = 'accounts' | 'approvals' | 'analytics' | 'settings' | 'write' | 'calendar' | 'publish';

export function WorkspaceArt({ name, className }: { name: WorkspaceArtName; className?: string }) {
  return (
    <svg aria-hidden="true" focusable="false" className={className} viewBox="0 0 116 68" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M13 35h8m-4-4v8m75-25h8m-4-4v8" strokeWidth="1.7" />
      <circle cx="94" cy="51" r="2.3" strokeWidth="1.6" />
      {name === 'calendar' && <g transform="rotate(-7 58 35)">
        <rect x="29" y="13" width="54" height="44" rx="8" fill="var(--card)" />
        <path d="M29 26h54M42 9v9m28-9v9M40 35h4m9 0h4m9 0h4M40 44h4m9 0h4" />
        <circle cx="77" cy="46" r="13" fill="var(--paper-blue)" />
        <path d="M77 39v7l5 3" />
      </g>}
      {name === 'publish' && <>
        <path d="M44 32C60 32 56 15 71 15M44 34h42M44 36C60 36 56 53 71 53" strokeDasharray="3 4" strokeWidth="1.6" />
        <g transform="rotate(-10 33 33)">
          <rect x="19" y="13" width="30" height="40" rx="5" fill="var(--paper-blue)" />
          <rect x="24" y="16" width="30" height="40" rx="5" fill="var(--card)" />
          <path d="M31 26h16M31 33h13M31 40h8" />
        </g>
        <g transform="rotate(9 80 15)">
          <rect x="68" y="6" width="22" height="17" rx="5" fill="var(--paper-blue)" />
          <path d="M74 12h10m-10 5h6" strokeWidth="1.6" />
        </g>
        <rect x="79" y="26" width="23" height="17" rx="5" fill="var(--card)" />
        <path d="m84 34 4 4 8-8" strokeWidth="2.3" />
        <g transform="rotate(-8 78 54)">
          <rect x="67" y="45" width="22" height="17" rx="5" fill="var(--paper-blue)" />
          <path d="M73 51h10m-10 5h6" strokeWidth="1.6" />
        </g>
      </>}
      {name === 'accounts' && <>
        <g transform="rotate(-12 43 32)">
          <rect x="26" y="11" width="36" height="42" rx="8" fill="var(--paper-blue)" />
          <circle cx="44" cy="26" r="5" fill="var(--card)" />
          <path d="M34 42a10 9 0 0 1 20 0Z" fill="var(--card)" />
        </g>
        <g transform="rotate(10 68 37)">
          <rect x="51" y="16" width="36" height="42" rx="8" fill="var(--card)" />
          <circle cx="69" cy="31" r="5" />
          <path d="M59 47a10 9 0 0 1 20 0Z" fill="var(--paper-blue)" />
        </g>
      </>}
      {name === 'approvals' && <>
        <g transform="rotate(-9 51 33)">
          <rect x="32" y="10" width="39" height="46" rx="6" fill="var(--card)" />
          <path d="M42 23h19M42 31h14M42 39h10" />
        </g>
        <circle cx="72" cy="42" r="15" fill="var(--paper-blue)" />
        <path d="m65 42 5 5 9-10" strokeWidth="2.8" />
      </>}
      {name === 'analytics' && <>
        <path d="M28 54h58" />
        <rect x="32" y="37" width="12" height="17" rx="3" fill="var(--card)" />
        <rect x="51" y="28" width="12" height="26" rx="3" fill="var(--paper-blue)" />
        <rect x="70" y="17" width="12" height="37" rx="3" fill="var(--card)" />
        <path d="m30 25 14-10 11 3L68 8m-8 1 8-1-1 7" />
      </>}
      {name === 'settings' && <g transform="rotate(-7 58 34)">
        <rect x="31" y="13" width="54" height="42" rx="9" fill="var(--card)" />
        <path d="M40 27h36M40 41h36" />
        <circle cx="50" cy="27" r="5" fill="var(--paper-blue)" />
        <circle cx="66" cy="41" r="5" fill="var(--paper-blue)" />
      </g>}
      {name === 'write' && <>
        <g transform="rotate(-8 51 33)">
          <rect x="31" y="10" width="41" height="48" rx="6" fill="var(--card)" />
          <path d="M41 23h20M41 31h12M41 39h8" />
        </g>
        <path d="m56 52 3-11 23-26a4 4 0 0 1 6 0l2 2a4 4 0 0 1 0 6L67 49Z" fill="var(--paper-blue)" />
        <path d="m59 41 8 8m11-29 8 8" />
      </>}
    </svg>
  );
}
