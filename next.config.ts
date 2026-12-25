import type { NextConfig } from 'next';

const config: NextConfig = {
  outputFileTracingRoot: process.cwd(),
  serverExternalPackages: ['@sentry/node', '@typesafe-ai/sdk'],
  outputFileTracingIncludes: { '/api/*': ['./data/**/*'] },
};
export default config;
