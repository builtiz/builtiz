import type { NextConfig } from 'next';

const config: NextConfig = {
  reactStrictMode: true,
  // The Next.js badge (development only) sits bottom right, off the account menu at the menu's foot.
  devIndicators: { position: 'bottom-right' },
  // Shared shapes and limits come from the workspace as source, so the web app builds without building them first.
  transpilePackages: ['@builtiz/contracts', '@builtiz/connectors'],
};

export default config;
