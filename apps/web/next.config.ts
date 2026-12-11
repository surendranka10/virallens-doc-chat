import type { NextConfig } from 'next';

const api = `http://127.0.0.1:${process.env.API_PORT ?? 4000}`;

const maxUploadMb = Number(process.env.MAX_UPLOAD_MB ?? 25);

const config: NextConfig = {
  devIndicators: false,
  // Uploads pass through the /api rewrite; Next buffers 10 MB by default. Allow the API's limit plus form overhead.
  experimental: { proxyClientMaxBodySize: `${maxUploadMb + 1}mb` },
  // The browser only ever talks to this origin; /api is proxied to Express, so the session
  // cookie is first-party and there is no CORS surface to get wrong.
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${api}/api/:path*` }];
  },
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'no-referrer' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
      ],
    }];
  },
};
export default config;
