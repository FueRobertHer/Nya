// Nya signs in only with Clerk (lib/auth-mode.ts), so `next build` stops here
// when either of Clerk's keys is missing: a NEXT_PUBLIC_ value is written into
// the build, so one built without the publishable key could never sign anyone
// in, and a deploy that fails leaves the last good one serving. Only the build
// checks: a server started without a key answers every request the proxy
// sees with a 503 (proxy.ts). Next loads the .env files before it calls
// nextConfig, and `next typegen` calls it as a build too.
//
// /login, the old password page, goes to /sign-in for good (a 308), so old
// bookmarks and installed apps still arrive. Config redirects run before the
// proxy, so this one needs no public page and works signed out.
//
// The headers below are sent with every response: pages, API routes, static
// files, and the routes proxy.ts never sees. A page's Content-Security-Policy
// is added per request by proxy.ts (lib/security-headers.ts), since it carries
// a nonce.
//
// - X-Frame-Options: DENY forbids framing everywhere, whatever CSP_MODE says.
//   No Content-Security-Policy is sent from here: two headers of that name
//   would both be enforced, and how Vercel combines one from here with the
//   proxy's is not documented, so the page policy is the only one. Once it is
//   enforced it says frame-ancestors 'none' too.
// - HSTS: browsers use HTTPS only, for two years after a visit. Subdomains of
//   the app's host included; not submitted for preloading.
// - Referrer-Policy: other sites see at most this origin, never a path (an
//   invite link is a path).
// - Permissions-Policy: device features Nya never uses, off for every frame
//   too. Passkeys (publickey-credentials-*) and the clipboard stay available:
//   Clerk's sign-in and account window may use them.
// - Cross-Origin-Opener-Policy: same-origin-allow-popups, not same-origin, so a
//   bank's sign-in pop-up opened from Plaid Link (or a Clerk pop-up) keeps its
//   link back to the page that opened it, while other sites that open Nya get
//   no handle on its window.
// - X-Robots-Tag: noindex, the one header not on every response: only where
//   the demo accounts may be offered (demoEnvironment, further down), so search
//   engines leave the public demo unlisted. Vercel sends the same on its own
//   *.vercel.app preview addresses, but not on a custom domain such as
//   demo.nya.observer. Production never sends it, nor does a self-hosted
//   `next start` from a normal `next build`.
const securityHeaders = [
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  {
    key: 'Permissions-Policy',
    value:
      'accelerometer=(), browsing-topics=(), camera=(), display-capture=(), geolocation=(), gyroscope=(), hid=(), idle-detection=(), magnetometer=(), microphone=(), midi=(), payment=(), serial=(), usb=(), xr-spatial-tracking=()',
  },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' },
];

const { PHASE_PRODUCTION_BUILD } = require('next/constants');

// The keys lib/auth-mode.ts clerkConfigProblem checks, named again here: this
// file is plain CommonJS, loaded before anything is compiled, so it can't
// import that one (test/clerk-proxy.test.ts holds the two lists together).
const CLERK_KEYS = ['NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY', 'CLERK_SECRET_KEY'];

// Whether this deployment may offer the demo accounts: lib/demo.ts
// demoEnvironment, written again here for the same reason
// (test/security-headers.test.ts holds the two together). Vercel's Preview and
// Development, or a local `next dev`. Read when the headers are built, which
// on Vercel is the build, where VERCEL_ENV is set.
function demoEnvironment() {
  const vercel = process.env.VERCEL_ENV;
  if (vercel) return vercel === 'preview' || vercel === 'development';
  return process.env.NODE_ENV === 'development';
}

/** @type {import('next').NextConfig} */
const config = {
  experimental: {
    // Next's default TypeScript integration loads the legacy JS Compiler API
    // (lib/typescript.js), which the native TypeScript 7 package no longer
    // ships. This flag makes `next build`/`next dev` shell out to the local
    // `tsc` CLI instead, so the native TS7 compiler works. See
    // https://github.com/vercel/next.js/pull/95639
    useTypeScriptCli: true,
  },
  async headers() {
    const headers = demoEnvironment() ? [...securityHeaders, { key: 'X-Robots-Tag', value: 'noindex' }] : securityHeaders;
    return [{ source: '/:path*', headers }];
  },
  async redirects() {
    return [{ source: '/login', destination: '/sign-in', permanent: true }];
  },
};

/**
 * The config, for the phase Next loads it in (next/constants).
 * @param {string} phase
 * @returns {import('next').NextConfig}
 */
function nextConfig(phase) {
  if (phase === PHASE_PRODUCTION_BUILD) {
    const missing = CLERK_KEYS.filter((name) => !process.env[name]);
    if (missing.length > 0) {
      const names = missing.length === 1 ? `${missing[0]} is` : `${missing.join(' and ')} are`;
      throw new Error(`Nya signs in only with Clerk, and ${names} not set, so it can't be built. Set both of Clerk's keys and build again (docs/authentication.md).`);
    }
  }
  return config;
}

module.exports = nextConfig;
