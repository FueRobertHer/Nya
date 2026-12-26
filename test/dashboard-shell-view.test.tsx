import { afterAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { mockClerkClient } from './clerk-client-mock';
import { mockForFile } from './scoped-mock';
import type { LazyPart } from '@/components/lazy-part';
import type { SettingsView } from '@/components/Settings';
import type { ClientFlags } from '@/lib/flag-read';

// The dashboard (components/Dashboard.tsx) as the server draws it for someone
// signed in, as app/page.tsx sends it, while its first load is on
// its way: no effect runs on the server, so it is still loading, and no part
// of it loads its code (components/lazy-part.tsx) or asks the network for
// anything. Its header holds what a signed-in account sees there: Hide amounts,
// Refresh (unavailable and turning) and the account menu's place, holding the
// circle until Clerk draws the avatar (components/ClerkAccount.tsx), and no
// Settings button of its own: Settings opens from the account menu. Settings,
// when the address has it open, is its loading view: the list's rows, as many
// as the list will draw (one more for the admin, who has Admin), or a
// section's title.

const OWNER = 'user_owner';

// Clerk's client, signed in as the owner. The menu waits for the server to say
// whose it is (useSignInDetails, an effect), so Clerk's button is never drawn
// here; ClerkAccount imports it all the same.
await mockClerkClient({
  useUser: () => ({ isLoaded: true, isSignedIn: true, user: { id: OWNER, imageUrl: 'https://img.clerk.test/owner.png' } }),
  UserButton: Object.assign(() => null, { MenuItems: () => null, Action: () => null, UserProfilePage: () => null }),
});
// useRouter throws outside the App Router. The rest stays Next's own.
const navigation = { ...(await import('next/navigation')) };
const router = { push: () => {}, replace: () => {}, refresh: () => {}, back: () => {}, forward: () => {}, prefetch: () => {} };
await mockForFile('next/navigation', () => ({ ...navigation, useRouter: () => router }));

// Nothing reaches the network: each request is kept, and never answered.
const asked: string[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = ((input: string | URL | Request) => {
  asked.push(input instanceof Request ? input.url : String(input));
  return new Promise<Response>(() => {});
}) as typeof fetch;
afterAll(() => {
  globalThis.fetch = realFetch;
});

const { default: Dashboard } = await import('@/components/Dashboard');
const { HideAmountsToggle } = await import('@/components/HideAmounts');
const { GEAR } = await import('@/components/ClerkAccount');
const { Icon, REFRESH } = await import('@/components/Icon');
const { HomeSkeleton } = await import('@/components/LoadingSkeletons');
// Every lazyPart (components/lazy-part.tsx): the parts whose code the
// dashboard loads when first needed, or once Home has its figures
// (preloadParts). The Plan tab loads its own way (components/PlanTabLoader.tsx),
// and Home doesn't draw it.
const { deleteAccountPart } = await import('@/components/ClerkAccount');
const { activityTabPart } = await import('@/components/ActivityTabLoader');
const { budgetsTabPart } = await import('@/components/BudgetsTabLoader');
const { investmentGrowthPart } = await import('@/components/InvestmentGrowthLoader');
const { settingsCardsPart } = await import('@/components/SettingsCardsLoader');
const { sharedExpensesPart } = await import('@/components/SharedExpensesLoader');
const { sharedWithMePart } = await import('@/components/SharedWithMeLoader');
const sheets = await import('@/components/LazySheets');

const PARTS: Record<string, LazyPart<unknown>> = {
  activityTabPart,
  budgetsTabPart,
  deleteAccountPart,
  investmentGrowthPart,
  settingsCardsPart,
  sharedExpensesPart,
  sharedWithMePart,
  accountSheetPart: sheets.accountSheetPart,
  debtPayoffPart: sheets.debtPayoffPart,
  disconnectSheetPart: sheets.disconnectSheetPart,
  historyImportSheetPart: sheets.historyImportSheetPart,
  importSheetPart: sheets.importSheetPart,
  manualTxnSheetPart: sheets.manualTxnSheetPart,
  migrationSheetPart: sheets.migrationSheetPart,
  moneyInOutSheetPart: sheets.moneyInOutSheetPart,
  timelineNotesSheetPart: sheets.timelineNotesSheetPart,
};

// Each part's load is counted, and loads nothing, for the file's length.
const loads: string[] = [];
const ownLoads = Object.entries(PARTS).map(([name, part]) => {
  const load = part.load;
  part.load = () => {
    loads.push(name);
    return new Promise<never>(() => {});
  };
  return () => {
    part.load = load;
  };
});
afterAll(() => {
  for (const restore of ownLoads) restore();
});

// What app/page.tsx sends a signed-in account that is not a demo one, every
// feature switch off; for the admin, with the ops routes closed and no tax
// law table due.
const FLAGS: ClientFlags = { restore: false, 'restore-carry-on': false, lunchflow: false, 'brokerage-link': false, 'api-writes': false, 'home-page': false };

/** The dashboard as the server sends it, with what it asked of the network
 *  and of its parts' code while drawing. */
function serverRender(initialSettings: SettingsView | null, admin: boolean) {
  asked.length = 0;
  loads.length = 0;
  const html = renderToStaticMarkup(
    <Dashboard viewer={OWNER} admin={admin} demo={false} flags={FLAGS} initialTab="home" initialSettings={initialSettings} adminOps={null} adminLaw={null} />
  );
  return { html, asked: [...asked], loads: [...loads] };
}

/** The header's buttons, and nothing else in it: the top row closes after them. */
const HEADER_ACTIONS =
  '<div class="top-actions">' +
  renderToStaticMarkup(<HideAmountsToggle />) +
  `<button class="icon-btn" disabled="" aria-label="Refresh" title="Refresh">${renderToStaticMarkup(<Icon shape={REFRESH} className="spin" />)}</button>` +
  '<div class="user-button-slot"><span class="skeleton user-button-skeleton" aria-hidden="true"></span></div>' +
  '</div></div>';

/** The list's rows while it loads. */
const listRows = (html: string) => {
  const start = html.indexOf('<ul class="card list-rows" aria-hidden="true">');
  return start < 0 ? null : (html.slice(start, html.indexOf('</ul>', start)).match(/<li>/g) ?? []).length;
};

const VIEWS: (SettingsView | null)[] = [null, 'list', 'sharing'];

describe('the dashboard as the server draws it, signed in', () => {
  for (const admin of [false, true]) {
    for (const view of VIEWS) {
      const who = admin ? 'the admin' : 'an account';
      const where = view === null ? 'Home' : `Settings (${view})`;

      test(`${who}, ${where}: the header holds Hide amounts, Refresh and the account menu's circle, and no Settings button`, () => {
        const { html } = serverRender(view, admin);
        expect(html.match(/class="top-actions"/g)).toHaveLength(1);
        expect(html).toContain(HEADER_ACTIONS);
        // Settings opens from the account menu: nothing on the page is a
        // Settings button, nor draws its gear.
        expect(html).not.toContain('aria-label="Settings"');
        expect(html).not.toContain(GEAR);
      });

      test(`${who}, ${where}: nothing asked of the network, no part's code loaded`, () => {
        const { asked, loads } = serverRender(view, admin);
        expect(asked).toEqual([]);
        expect(loads).toEqual([]);
      });
    }
  }

  test('Home: its loading view, and no Settings', () => {
    for (const admin of [false, true]) {
      const { html } = serverRender(null, admin);
      expect(html).toContain(renderToStaticMarkup(<HomeSkeleton />));
      expect(html).not.toContain('class="settings"');
    }
  });

  test('Settings’ list: five rows, six for the admin, who has Admin', () => {
    for (const [admin, rows] of [
      [false, 5],
      [true, 6],
    ] as const) {
      const { html } = serverRender('list', admin);
      expect(html).toContain('aria-label="Close Settings"');
      expect(html).toContain('<h2 id="settings-loading-title">Settings</h2>');
      expect(html.match(/<ul class="card list-rows"/g)).toHaveLength(1);
      expect([admin, listRows(html)]).toEqual([admin, rows]);
    }
  });

  test('Settings’ Sharing: its title, a section’s card to come, no list', () => {
    for (const admin of [false, true]) {
      const { html } = serverRender('sharing', admin);
      expect(html).toContain('aria-label="Back to Settings"');
      expect(html).toContain('<h2 id="settings-loading-title">Sharing</h2>');
      expect(html).not.toMatch(/<ul class="card list-rows"/);
      expect(html).toContain('<section class="card stack" aria-hidden="true">');
    }
  });
});
