// lib/app-url.ts
//
// The app's public address, from APP_URL: the link in a notice email
// (lib/connection-notices.ts) and the address the developer page
// (app/developers) shows in its examples. And the site's, from SITE_URL, when
// the app has an address of its own beside it. Reads the environment only, so
// a public page can use it.

/** An address from the environment: https, or http on this machine for local
 *  development. Null when unset or unusable. */
function address(value: string | undefined): string | null {
  const raw = value?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return null;
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

/** The app's public address, from APP_URL. Null when unset or unusable. */
export function appUrl(): string | null {
  return address(process.env.APP_URL);
}

/**
 * Where a page asked for at the site's address (SITE_URL, nya.observer) is, when
 * the app is at one of its own (APP_URL, app.nya.observer): the same path and
 * query there. Null for any other host, and while either address is unset or
 * both name one host, so a copy of Nya at a single address answers there.
 *
 * `host` is the one the request named. The path is put after the app's
 * origin as it stands, never resolved against it: resolved, a path starting
 * "//" would name another site.
 */
export function movedToApp(host: string | null, path: string): string | null {
  const site = address(process.env.SITE_URL);
  const app = appUrl();
  if (!site || !app || !host) return null;
  const from = new URL(site).host;
  const to = new URL(app);
  if (from === to.host || host.toLowerCase() !== from) return null;
  return `${to.origin}${path}`;
}
