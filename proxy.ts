import { NextRequest, NextResponse, type NextFetchEvent, type NextMiddleware } from 'next/server';
import { clerkMiddleware } from '@clerk/nextjs/server';
import { clerkConfigProblem, clerkUserAllowed, reportClerkConfigProblem } from '@/lib/auth-mode';
import { buildCsp, cspHeaderName, CSP_MODE_HEADER, newNonce } from '@/lib/security-headers';
import { cspModeCached } from '@/lib/flag-read';
import { isAdminSignIn } from '@/lib/admin-gate';
import { movedToApp } from '@/lib/app-url';
import { homeOpen } from '@/lib/home-gate';
import { HOME_HEADER, HOME_PAGE, type HomePlace } from '@/lib/home-page';

// Everything is protected EXCEPT: the public pages (PUBLIC_PAGES below); static
// PWA assets (they must be publicly fetchable for install/offline to work); and
// routes that authenticate themselves:
//   - the cron endpoints (the snapshot and its catch-up, the nightly backup, the
//     ECB rates' fetch, the unused-Item check, the receipts' clean-up), via
//     CRON_SECRET;
//   - the manual-balance ingest, via INGEST_SECRET;
//   - the API (each /api/v1 endpoint, listed one by one) and the MCP server
//     (/api/mcp), via a personal API token (lib/api-tokens.ts). They read no
//     cookie, so a session alone reaches none of them. Any other path under
//     /api/v1 is answered 404 here (proxy below), so a new endpoint isn't
//     reached until it is added. An endpoint with a resource's id in its path
//     takes one segment of the characters an id has (and a colon written as
//     %3A, as encodeURIComponent writes it), never starting with a dot, so
//     no "..", no "/" however written, and nothing else reaches past here;
//   - Plaid's webhook, by verifying Plaid's signature (lib/plaid-webhook.ts);
//   - the ops routes (export, rotate-master, reencrypt, containers,
//     container-keys, sign-repair), via
//     OPS_SECRET, and off entirely unless the `ops` feature switch is on
//     (lib/ops.ts);
//   - the demo sign-in (Preview only, and only ever as a listed demo account;
//     lib/demo.ts);
//   - the link that turns a weekly summary off (api/weekly-summary/
//     unsubscribe), via the signed, expiring token in its own address
//     (lib/weekly-summary/unsubscribe.ts). It must work from an email, signed
//     out, and from a mail app's own one-click unsubscribe, which sends no
//     cookie; it can only ever turn that summary off. Only that path: the rest
//     of api/weekly-summary is gated as usual.
//
// Note the `$` anchors on the API entries: they exclude exactly those paths. A
// bare prefix like `api/ingest/` would un-gate every future route under it.
//
// Every page runs through here, the public ones included, because this is where
// a page gets its Content-Security-Policy. The headers that are the same on
// every response are set in next.config.js, so they reach the paths excluded
// here too.
//
// A deployment missing a Clerk key answers every request it sees here with a
// 503 (notSetUp, below), the public pages included.
export const config = {
  matcher: [
    '/((?!api/demo/sign-in$|api/snapshot$|api/snapshot/catchup$|api/backup$|api/attachments/sweep$|api/fx/fetch$|api/ingest/balance$|api/v1/me$|api/v1/accounts$|api/v1/net-worth$|api/v1/balance-history$|api/v1/transactions$|api/v1/categories$|api/v1/tags$|api/v1/rules$|api/v1/budgets$|api/v1/spending$|api/v1/cash-flow$|api/v1/recurring$|api/v1/goals$|api/v1/shared-expenses$|api/v1/holdings$|api/v1/runway$|api/v1/year-over-year$|api/v1/transactions/(?:[A-Za-z0-9_:-]|%3[Aa])(?:[A-Za-z0-9_.:-]|%3[Aa])*$|api/v1/manual-accounts$|api/v1/manual-accounts/(?:[A-Za-z0-9_:-]|%3[Aa])(?:[A-Za-z0-9_.:-]|%3[Aa])*$|api/v1/manual-accounts/(?:[A-Za-z0-9_:-]|%3[Aa])(?:[A-Za-z0-9_.:-]|%3[Aa])*/balance$|api/v1/categories/(?:[A-Za-z0-9_:-]|%3[Aa])(?:[A-Za-z0-9_.:-]|%3[Aa])*$|api/v1/category-groups$|api/v1/category-groups/(?:[A-Za-z0-9_:-]|%3[Aa])(?:[A-Za-z0-9_.:-]|%3[Aa])*$|api/v1/tags/(?:[A-Za-z0-9_:-]|%3[Aa])(?:[A-Za-z0-9_.:-]|%3[Aa])*$|api/v1/changes$|api/v1/changes/(?:[A-Za-z0-9_:-]|%3[Aa])(?:[A-Za-z0-9_.:-]|%3[Aa])*/undo$|api/mcp$|api/plaid/webhook$|api/plaid/check-items$|api/ops/export$|api/ops/rotate-master$|api/ops/reencrypt$|api/ops/containers$|api/weekly-summary/unsubscribe$|api/ops/container-keys$|api/ops/sign-repair$|_next/static/|_next/image/|favicon.ico$|icon.svg$|apple-icon.png$|manifest.json$|icons/|service-worker.js$).*)',
  ],
};

// Pages anyone may open, signed in or not, while sign-in is set up (without a
// Clerk key, the 503 below comes first, and every page's layout needs the
// keys): the pages that say how Nya protects data and who can read it
// (app/security, app/privacy), which people read before deciding to sign up,
// the developer page (app/developers), which documents the API for whoever
// writes a program against it, the page that opens a protected download in
// the browser (app/open-download), which must work after the account it came
// from is gone, and the page a weekly summary's link opens (app/unsubscribe),
// which asks before it turns the summary off, signed out, by posting the
// link's token to the route above. Exact paths.
// None of them reads stored data or has a server action of its own (Clerk's,
// on every page, only clears a cache cookie); a page that does must never be
// listed here. The home page (HOME_PAGE) is held to the same rule: it is one
// of them once its switch is on for everyone (lib/home-gate.ts), and until
// then a page of the app's, for those it is on for.
const PUBLIC_PAGES: ReadonlySet<string> = new Set(['/security', '/privacy', '/developers', '/open-download', '/unsubscribe']);

// Request headers a nonce could be read from (by Next.js, and by Clerk for its
// script tags), and the one that tells the Security page which mode the page
// was sent with (CSP_MODE_HEADER). Only this proxy sets them: whatever a
// request brings is dropped.
const NONCE_CARRIERS = ['x-nonce', 'content-security-policy', 'content-security-policy-report-only', CSP_MODE_HEADER];

// Where to come back to after signing in with Clerk: this path and its query,
// so the link in a notice email (/?view=connections, lib/connection-notices.ts)
// still opens the Connection health card for someone signed out. Only a path
// on this site: one starting "//" or with a backslash could be read as another
// host.
function returnPath(req: NextRequest): string | null {
  const { pathname, search } = req.nextUrl;
  if (!pathname.startsWith('/') || pathname.startsWith('//') || pathname.includes('\\')) return null;
  const path = `${pathname}${search}`;
  return path === '/' ? null : path;
}

// Lets a request through. A page also gets its Content-Security-Policy
// (lib/security-headers.ts), in the mode the `csp` feature switch sets
// (CSP_MODE while set; read through this instance's copy, lib/flag-read.ts,
// which keeps the last mode read if a read fails), with a nonce made for
// this request alone and passed on in the request headers as well: Next.js
// reads it there to put it on its own scripts, and Clerk on its. An API call
// is answered with JSON, not a document, so it gets none; but a browser that
// navigates to an /api/ path that does not exist is shown the HTML 404 page,
// so a request that asks for HTML gets the policy wherever it goes.
// `to`, when given, is a path to render in the request's place (a rewrite):
// an admin page sent where it lives, or to MISSING (ADMIN_PAGES), gets the
// policy as every page does. A receipt or document (ATTACHMENT_FILE) is the
// exception: a navigation to one asks for HTML too, and the page's policy
// would stop a browser's own viewer, so its route sends a policy of its own
// (lib/attachment-http.ts fileHeaders), stricter for what it is. Every page,
// off included, is told the mode in CSP_MODE_HEADER, for the Security page to
// say which this copy uses without reading stored data itself. `home`, given
// only for the home page, tells it and the root layout where it is being
// shown (HOME_HEADER). One a visitor sends is dropped from every request.
const ATTACHMENT_FILE = /^\/api\/attachments\/[0-9a-f-]{36}\/(file|thumb)$/;
async function pass(req: NextRequest, to?: string, home?: HomePlace): Promise<NextResponse> {
  const go = (init?: { request: { headers: Headers } }) => (to ? NextResponse.rewrite(new URL(to, req.url), init) : NextResponse.next(init));
  const path = req.nextUrl.pathname;
  const document = !ATTACHMENT_FILE.test(path) && (!path.startsWith('/api/') || (req.headers.get('accept') ?? '').includes('text/html'));
  const headers = new Headers(req.headers);
  headers.delete(HOME_HEADER);
  if (!document) return req.headers.has(HOME_HEADER) ? go({ request: { headers } }) : go();
  for (const name of NONCE_CARRIERS) headers.delete(name);
  if (home) headers.set(HOME_HEADER, home);
  const mode = await cspModeCached();
  headers.set(CSP_MODE_HEADER, mode);
  if (mode === 'off') return go({ request: { headers } });
  const nonce = newNonce();
  const policy = buildCsp({
    nonce,
    mode,
    dev: process.env.NODE_ENV === 'development',
    plaidEnv: process.env.PLAID_ENV,
    clerkPublishableKey: process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ?? '',
  });
  const header = cspHeaderName(mode);
  headers.set('x-nonce', nonce);
  headers.set(header, policy);
  const res = go({ request: { headers } });
  res.headers.set(header, policy);
  return res;
}

// The admin's pages are linked at /admin/... but live at /admin-view/...
// (app/admin-view), and no route answers /admin/... itself. The admin
// (lib/admin-gate.ts) is shown them by a rewrite to where they live; anyone
// else's request goes on untouched, to no route, so the 404 they get is the
// one any missing path gets, header for header: not a rewrite, and none of the
// page's title, description or segments. Asked for where they live, by
// anyone but the admin, they are rewritten to a path no route matches
// (MISSING), as is anyone at the home page it is not on for. The pages and
// their routes check again for themselves.
const ADMIN_PAGES = /^\/admin(\/.*)?$/;
const ADMIN_VIEW = /^\/admin-view(\/|$)/;
const MISSING = '/__nya-no-such-page__';

/** Where an admin page request goes: the page where it lives for the admin,
 *  nowhere for anyone else (see above). */
async function adminPage(req: NextRequest, userId: string): Promise<NextResponse | null> {
  const path = req.nextUrl.pathname;
  const asked = ADMIN_PAGES.exec(path);
  if (asked) return (await isAdminSignIn(userId)) ? await pass(req, `/admin-view${asked[1] ?? ''}${req.nextUrl.search}`) : await pass(req);
  if (ADMIN_VIEW.test(path) && !(await isAdminSignIn(userId))) return await pass(req, MISSING);
  return null;
}

// Sign-in is Clerk's (lib/auth-mode.ts): the request needs a Clerk session
// whose user is on the allowlist. /sign-in and /not-allowed stay reachable, so
// someone can sign in, or see why they were turned away, and so do the public
// pages.
// Built on first use, after the keys are checked, so a deployment missing one
// never starts Clerk's middleware, or the keyless mode it falls back to in
// development.
let clerkProxy: NextMiddleware | null = null;
const makeClerkProxy = (): NextMiddleware => clerkMiddleware(async (auth, req) => {
  const path = req.nextUrl.pathname;
  if (path.startsWith('/sign-in') || path === '/not-allowed' || PUBLIC_PAGES.has(path)) return await pass(req);
  if (path === HOME_PAGE && (await homeOpen(null))) return await pass(req, undefined, 'app');
  const { userId } = await auth();
  if (!userId) {
    if (path.startsWith('/api/')) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    // Back to where they were going once signed in (an invite link, or the
    // Connection health card from a notice email), query and all.
    const signIn = new URL('/sign-in', req.url);
    const back = returnPath(req);
    if (back) signIn.searchParams.set('redirect_url', back);
    return NextResponse.redirect(signIn);
  }
  if (!(await clerkUserAllowed(userId))) {
    if (path.startsWith('/api/')) return NextResponse.json({ error: 'This account is not allowed here yet.' }, { status: 403 });
    return NextResponse.redirect(new URL('/not-allowed', req.url));
  }
  if (path === HOME_PAGE) return (await homeOpen(userId)) ? await pass(req, undefined, 'app') : await pass(req, MISSING);
  return (await adminPage(req, userId)) ?? (await pass(req));
});

// The read-only API's endpoints skip this proxy (the matcher above), so a path
// under /api/v1 that reaches it is no endpoint at all: a typo, or a trailing
// slash. It is answered in the API's own error shape (lib/api-http.ts), a 404,
// whoever asks, so a program never reads it as a token that doesn't work.
const API_V1 = /^\/api\/v1(\/|$)/;

// Without both of Clerk's keys (lib/auth-mode.ts clerkConfigProblem) nobody can
// sign in, so nothing is let through and nobody is sent to sign in: every
// request is answered 503, and the log says which key is missing, once per
// instance. An API call gets JSON, in the shape of this proxy's 401 and 403.
// Anything else gets this short page: no script, no style, nothing to fetch,
// and a policy that allows none, since the app's own pages need the keys.
// Neither names a variable.
const NOT_SET_UP_PAGE =
  '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width, initial-scale=1">' +
  '<meta name="color-scheme" content="light dark">' +
  '<title>Sign-in isn’t set up</title></head><body>' +
  '<p>Nya can’t sign anyone in on this server just now, because its sign-in isn’t set up. If you run this copy of Nya, its log says what is missing.</p>' +
  '</body></html>';

function notSetUp(req: NextRequest): NextResponse {
  if (req.nextUrl.pathname.startsWith('/api/')) {
    return NextResponse.json({ error: 'Sign-in isn’t set up on this server.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  return new NextResponse(NOT_SET_UP_PAGE, {
    status: 503,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'",
    },
  });
}

// A page asked for at the site's address when the app has one of its own
// (lib/app-url.ts movedToApp): sent to the same place there. Before Clerk,
// whose sign-in cookies cover the whole domain: at an address with no session
// of its own, they send each page load to Clerk's host and back first. A 307,
// never a 308, which a browser keeps: the site's address shows a page of its
// own, the home page, at its bare `/` once that is on for everyone
// (lib/home-gate.ts), whatever its query. No Clear-Site-Data with it, though
// the balances the device keeps for the old address stay there until the home
// page clears them (app/welcome/ForgetApp.tsx): the app's own service worker
// carries this redirect, and clearing it away under one leaves the page
// loading for good in Chromium (tried in Edge, December 2026). API calls are answered at both, so
// Plaid's webhooks and API tokens carry on, and so is anything posted to a page.
async function moved(req: NextRequest): Promise<NextResponse | null> {
  const { pathname, search } = req.nextUrl;
  if ((req.method !== 'GET' && req.method !== 'HEAD') || pathname.startsWith('/api/')) return null;
  const to = movedToApp(req.headers.get('host') ?? req.nextUrl.host, `${pathname}${search}`);
  if (!to) return null;
  if (pathname === '/' && (await homeOpen(null))) return await pass(req, HOME_PAGE, 'site');
  return NextResponse.redirect(to, 307);
}

// Next always passes the event; tests need not.
export async function proxy(req: NextRequest, event?: NextFetchEvent) {
  if (API_V1.test(req.nextUrl.pathname)) {
    return NextResponse.json(
      { error: { code: 'not_found', message: 'There is no such endpoint. The endpoints are listed at /developers.' } },
      { status: 404, headers: { 'Cache-Control': 'no-store' } }
    );
  }
  const missing = clerkConfigProblem();
  if (missing) {
    reportClerkConfigProblem(missing);
    return notSetUp(req);
  }
  const elsewhere = await moved(req);
  if (elsewhere) return elsewhere;
  const res = await (clerkProxy ??= makeClerkProxy())(req, event as NextFetchEvent);
  return res ?? NextResponse.next();
}
