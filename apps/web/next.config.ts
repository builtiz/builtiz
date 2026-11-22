import type { NextConfig } from 'next';

const config: NextConfig = {
  reactStrictMode: true,
  // Shared shapes and limits come from the workspace as source, so the web app builds without building them first.
  transpilePackages: ['@builtiz/contracts', '@builtiz/connectors'],
};

export default config;
