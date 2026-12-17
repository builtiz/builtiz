import { NETWORKS } from '@builtiz/connectors/rules';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NetworkIcon as SharedNetworkIcon } from '../components/network-mark';
import { NetworkIcon } from '../components/site/network-icon';

describe('public network marks', () => {
  it.each(['size-4', 'size-5', 'size-7'])('keeps the gradient Instagram glyph decorative at %s', (className) => {
    const icon = renderToStaticMarkup(createElement(NetworkIcon, { network: 'instagram', className }));
    expect(icon).toContain('instagram-glyph.webp');
    expect(icon).toContain('alt=""');
    expect(icon).toContain('aria-hidden="true"');
    expect(icon).toContain(className);
  });

  it('keeps Instagram named alongside its gradient glyph on the network directory card', async () => {
    const { default: directory } = await import('../app/(site)/site/networks/page');
    const link = renderToStaticMarkup(directory()).split('href="/networks/instagram"')[1]?.split('</a>')[0];
    expect(link).toContain('instagram-glyph.webp');
    expect(link).toContain('Instagram');
  });

  it('uses the shared app marks for every other network', () => {
    for (const network of NETWORKS) {
      if (network === 'instagram') continue;
      const props = { network, className: 'size-5' };
      expect(renderToStaticMarkup(createElement(NetworkIcon, props))).toBe(renderToStaticMarkup(createElement(SharedNetworkIcon, props)));
    }
  });
});
