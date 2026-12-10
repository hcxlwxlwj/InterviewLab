import type { NextConfig } from 'next';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
const rootEnvironment = resolve(__dirname, '../../.env');
if (existsSync(rootEnvironment)) process.loadEnvFile(rootEnvironment);
const backendOrigin = process.env.BACKEND_ORIGIN ?? 'http://127.0.0.1:3001';
const target = new URL(backendOrigin);
if (!['http:', 'https:'].includes(target.protocol) || target.origin !== backendOrigin)
  throw new Error('BACKEND_ORIGIN must be an HTTP origin without a path');
const publicOrigin = process.env.PUBLIC_ORIGIN ?? 'http://127.0.0.1:3000';
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), geolocation=()' },
  { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
  ...(publicOrigin.startsWith('https://')
    ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000' }]
    : []),
];
const config: NextConfig = {
  allowedDevOrigins: ['127.0.0.1'],
  transpilePackages: ['@interviewlab/core', '@interviewlab/backend'],
  devIndicators: false,
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
  async rewrites() {
    return {
      beforeFiles: [{ source: '/api/v1/:path*', destination: `${backendOrigin}/api/v1/:path*` }],
      afterFiles: [],
      fallback: [],
    };
  },
};
export default config;
