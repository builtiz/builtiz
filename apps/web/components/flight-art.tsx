import Image from 'next/image';
import css from './flight-art.module.css';

type Scene = 'assistant' | 'calendar' | 'delivered' | 'draft';

/** Decorative scenery. Keep all meaningful states and instructions in the accompanying text. */
export function FlightArt({ scene, className = '' }: { scene: Scene; className?: string }) {
  return (
    <div aria-hidden="true" className={`${css.scene} ${className}`}>
      <svg className={css.sky} viewBox="0 0 480 300" fill="none">
        <path d="M4 238C82 302 185 279 180 230C176 184 123 223 186 252C229 273 300 291 380 242Q446 204 474 127" stroke="white" strokeWidth="3.5" strokeDasharray="6 10" strokeLinecap="round"/>
        <path d="M151 15q0 20-20 20 20 0 20 20 0-20 20-20-20 0-20-20M427 205q0 23-23 23 23 0 23 23 0-23 23-23-23 0-23-23" fill="white" />
        <circle cx="99" cy="52" r="6" fill="#97aff8"/><circle cx="453" cy="145" r="7" fill="white"/>
      </svg>
      <Image className={css.puffin} src="/brand/story/puffin.webp" alt="" width={960} height={960} unoptimized />
      <svg className={css.prop} viewBox="0 0 200 194" fill="none" stroke="#232538" strokeWidth="5" strokeLinejoin="round" strokeLinecap="round">
        {scene === 'assistant' ? <>
          <path d="M39 14H142Q160 14 160 34V85Q160 102 142 102H71L39 125V102Q20 102 20 82V34Q20 14 39 14Z" fill="#fff"/>
          <path d="M47 45H132M47 67H98" />
          <path d="M93 90H163Q182 90 182 109V139Q182 154 165 154V176L136 154H93Q75 154 75 136V108Q75 90 93 90Z" fill="#becdff"/>
          {[103,128,153].map(cx => <circle key={cx} cx={cx} cy="122" r="4" fill="#222438"/>)}
        </> : scene === 'delivered' ? <>
          <rect x="15" y="46" width="156" height="108" rx="16" fill="#fff"/>
          <path d="M21 52L94 112L165 52M21 149L68 95M123 94L166 149" />
          <circle cx="152" cy="55" r="37" fill="#a2eac2"/>
          <path d="M135 55L147 68L170 43" strokeWidth="8"/>
        </> : scene === 'calendar' ? <>
          <rect x="15" y="26" width="162" height="137" rx="20" fill="#fff"/>
          <path d="M15 61V46Q15 26 35 26H157Q177 26 177 46V61Z" fill="#adbeff"/>
          <path d="M49 16V37M143 16V37" strokeWidth="9"/>
          {[45,80,115,150].map(x => <path key={x} d={`M${x} 85v2m0 23v2m0 23v2`} stroke="#a0abcd" strokeWidth="12"/>)}
          <circle cx="132" cy="126" r="43" fill="#ffe2bf"/>
          <path d="M132 102V127L148 136" strokeWidth="7"/>
        </> : <>
          <rect x="29" y="17" width="117" height="151" rx="15" fill="#bacaff" transform="rotate(-6 85 92)"/>
          <rect x="39" y="17" width="123" height="155" rx="15" fill="#fff"/>
          <path d="M62 49H138M62 73H128M62 97H93"/>
          <path d="M96 143L104 117L161 60L179 78L122 135Z" fill="#ffd294"/>
          <path d="M104 117L122 135M150 72L167 89"/>
        </>}
      </svg>
    </div>
  );
}
