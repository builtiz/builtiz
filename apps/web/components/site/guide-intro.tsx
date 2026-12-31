import Image from 'next/image';
import { CalendarClock, MessageCircleMore, PenLine } from 'lucide-react';
import type { ReactNode } from 'react';
import styles from './guide-intro.module.css';

/** An illustration of the two choices after connecting. No user data or simulated controls. */
export function GuideIntro({ source, destination, integrations, children }: {
  source?: ReactNode;
  destination?: ReactNode;
  integrations?: ReactNode;
  children: ReactNode;
}) {
  return (
    <header className={`${styles.intro} relative isolate grid items-center gap-x-6 overflow-hidden rounded-3xl px-5 py-6 sm:px-8 sm:py-8 ${integrations ? 'lg:grid-cols-[minmax(0,1fr)_44%]' : 'lg:grid-cols-[minmax(0,1fr)_32%]'}`}>
      <div>{children}</div>
      {integrations ? <div className="mt-3 flex min-w-0 flex-wrap items-start justify-start gap-2 sm:gap-3 lg:mt-0 lg:justify-end">{integrations}</div> : (
        <div aria-hidden="true" className="relative hidden aspect-[340/174] w-full max-w-[23rem] justify-self-end lg:block">
          <svg className="absolute inset-0 size-full" viewBox="0 0 340 174" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M67 88C79 54 112 55 121 79 M197 79C227 77 220 23 261 35 M199 95C235 100 223 153 267 137" strokeDasharray="4 6" />
            <path d="m110 76 12 6 3-13m-70-26 5-14m7 18 12-10M43 44l-5-11M243 147l-5 11m16-7 1 10" />
            <path d="M191 16q1 12 12 13-11 1-12 13-1-12-12-13 11-1 12-13ZM98 125q1 9 9 10-8 1-9 10-1-9-9-10 8-1 9-10Z" fill="white" strokeWidth="1.8" />
          </svg>
          <div className="absolute top-[32%] left-[3%] grid aspect-square w-[18%] place-items-center rounded-[28%] bg-card shadow-lift">
            {source ?? <MessageCircleMore className="size-[55%] -rotate-6" />}
          </div>
          <Image alt="" unoptimized src="/brand/icon.svg" width={84} height={84} className="absolute top-[27%] left-[37%] h-auto w-[24%] -rotate-6 rounded-[28%] shadow-write" />
          <div className="absolute top-[4%] left-[79%] grid aspect-square w-[17%] place-items-center rounded-[28%] bg-card shadow-lift">
            {destination ?? <PenLine className="size-1/2 rotate-6" />}
          </div>
          <div className="absolute top-[57%] left-[81%] grid aspect-square w-[18%] -rotate-6 place-items-center rounded-[28%] bg-card shadow-lift">
            <CalendarClock className="size-1/2 text-scheduled-foreground" />
          </div>
        </div>
      )}
    </header>
  );
}
