import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import PrivacyPage, { metadata } from '../app/(site)/site/privacy/page';
import { LegalPage } from '../components/site/legal-page';

describe('privacy policy', () => {
  it('shows the effective date and normal public metadata', () => {
    const html = renderToStaticMarkup(createElement(PrivacyPage));
    expect(html).toContain('Effective <time dateTime="2027-01-02">January 2, 2027</time>');
    expect(html).not.toContain('Proposed update');
    expect(metadata.title).toBe('Privacy policy');
    expect(metadata.robots).not.toEqual({ index: false });
  });

  it('keeps the notice promise and covers the storage and access practices', () => {
    const html = renderToStaticMarkup(createElement(PrivacyPage));
    expect(html).toContain('Before a change that affects your data, Builtiz emails everyone with an account at least 30 days ahead.');
    expect(html).toContain('The same notice applies to changes that affect your rights.');
    expect(html).toContain('In short');
    expect(html).toContain('Builtiz may fix wording or links without emailing if those edits leave your data');
    expect(html).toContain('and rights unaffected. Builtiz also gives any notice the law requires.');
    expect(html).toContain('Removing a template erases its name and text.');
    expect(html).toContain('Access starts off for new and existing connections.');
    expect(html).toContain('If you choose Allow again to reconnect an assistant, this access turns off.');
    expect(html).toContain('Automatic renewals keep your choice.');
    expect(html).toContain('This choice does not give an assistant permission to schedule or post.');
    expect(html).toContain('It never gets the image or the video itself.');
    expect(html).toContain('When you or a connected assistant check public stats');
    expect(html).toContain('It saves at most one set of counts per post');
    expect(html).toContain('in each hour of the day, measured in <abbr title="Coordinated Universal Time">UTC</abbr>.');
    expect(html).toContain('Builtiz removes them when it deletes that record or your account.');
    expect(html).toContain('If you share usage, Builtiz can count how you use the app');
    expect(html).toContain('The estimate stays in your browser');
  });

  it('keeps the effective-date format on the other legal pages', () => {
    const html = renderToStaticMarkup(createElement(LegalPage, { title: 'Terms of service', effective: '2026-12-15', sections: [] }));
    expect(html).toContain('Effective <time dateTime="2026-12-15">December 15, 2026</time>');
    expect(html).not.toContain('Proposed update');
  });
});
