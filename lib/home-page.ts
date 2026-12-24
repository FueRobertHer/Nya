// lib/home-page.ts
//
// The page that introduces Nya (app/welcome): where it lives, and the request
// header by which proxy.ts tells the page and the root layout (app/layout.tsx)
// that a request is for it. Names alone, so the layout, which every page
// loads, brings nothing else with them. Who sees the page is
// lib/home-gate.ts's.

/** Where the page lives. At the site's address it is shown at `/`, by a
 *  rewrite. */
export const HOME_PAGE = '/welcome';

/** The header. Only proxy.ts sets it, and it drops one a visitor sends. (On a
 *  path it doesn't run for, one a visitor sends is read, and at most draws
 *  them a 404 without Clerk.) */
export const HOME_HEADER = 'x-nya-home';

/** The browser's chrome color: about what the glow the page opens on comes to
 *  along its top edge (--top in app/welcome/home.module.css). */
export const HOME_TOP = '#1a2f63';

/** Where the page is being shown: at the site's address (SITE_URL), or in the
 *  app, at HOME_PAGE. */
export type HomePlace = 'site' | 'app';

/** The header's value, or null for a request that is not the page's. */
export function homePlace(headers: { get(name: string): string | null }): HomePlace | null {
  const value = headers.get(HOME_HEADER);
  return value === 'site' || value === 'app' ? value : null;
}
