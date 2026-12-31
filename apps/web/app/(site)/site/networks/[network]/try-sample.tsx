'use client';

import { ArrowDown } from 'lucide-react';
import css from '../network-story.module.css';

export function TrySample() {
  return (
    <a className={css.action} href="#try-sample" onClick={(event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const sample = document.getElementById('try-sample');
      const option = sample?.querySelector<HTMLInputElement>('input[type="radio"]:not(:checked)');
      if (!sample || !option) return;
      event.preventDefault();
      option.click();
      option.focus({ preventScroll: true });
      sample.scrollIntoView({ block: 'nearest' });
    }}>
      Try the example <ArrowDown size={18} aria-hidden="true" />
    </a>
  );
}
