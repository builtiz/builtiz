import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { GuidePickerList } from '@/components/site/guide-picker';
import type { FooterLink } from './site-map';

vi.mock('next/navigation', () => ({ usePathname: () => '/assistants/chatgpt' }));

function assistant(id: string, name: string): FooterLink {
  return { href: '/assistants/' + id, label: name, mark: { assistant: id } };
}

describe('shared guide picker', () => {
  it('groups every supplied guide, including an assistant without a category, and marks the current page', () => {
    const items = [
      assistant('opencode', 'OpenCode'),
      assistant('chatgpt', 'ChatGPT'),
      assistant('notion', 'Notion Custom Agents'),
      assistant('another-client', 'Another client'),
    ];
    const html = renderToStaticMarkup(createElement(GuidePickerList, { items, grouped: true, wide: true }));
    expect(html.indexOf('>Chat<')).toBeLessThan(html.indexOf('>Work apps<'));
    expect(html.indexOf('>Work apps<')).toBeLessThan(html.indexOf('>Coding<'));
    expect(html).toContain('>Other assistants<');
    expect([...html.matchAll(/href="([^"]+)"/g)].map(match => match[1]))
      .toEqual(['/assistants/chatgpt', '/assistants/notion', '/assistants/opencode', '/assistants/another-client']);
    expect(html).toMatch(/aria-current="page"[^>]+href="\/assistants\/chatgpt"/);
  });

  it('pairs X with a visible paid badge and an accessible description', () => {
    const html = renderToStaticMarkup(createElement(GuidePickerList, {
      items: [{ href: '/networks/x', label: 'X', mark: { network: 'x' } }],
    }));
    expect(html).toContain('href="/networks/x"');
    expect(html).toContain('aria-description="Requires a paid plan"');
    expect(html).toMatch(/<span aria-hidden="true"[^>]+>Paid<\/span>X<\/a>/);
    expect(html).toContain('min-h-11');
  });
});
