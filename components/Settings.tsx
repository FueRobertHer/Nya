'use client';

// The Settings screen (docs/design/information-architecture.md#settings),
// opened from the account menu. A list of sections, each opening its own view
// with a back button. It took over what the Accounts tab's Manage mode used to
// append below the accounts.
//
// An in-app view rather than a route, so every card keeps the dashboard's
// loaded data: the dashboard builds each section's cards as they were and
// passes them in. Each new level moves focus to its heading.

import { useEffect, useRef, type ReactNode } from 'react';
import type { SettingsSectionId, SettingsView } from '@/lib/dashboard-tab';
import EmptyState from './EmptyState';
import { BANK } from './Icon';
import type { RowBadge } from './settings-rows';

// The ids and what the address holds are in lib/dashboard-tab.ts, which the
// server reads too.
export type { SettingsSectionId, SettingsView } from '@/lib/dashboard-tab';

/** Each section's title: in its row, on its screen, and on the loading view
 *  a reload there shows first (components/LoadingSkeletons.tsx). */
export const SETTINGS_TITLES: Record<SettingsSectionId, string> = {
  preferences: 'Preferences',
  transactions: 'Transactions',
  connections: 'Connections',
  sharing: 'Sharing',
  data: 'Your data and privacy',
  admin: 'Admin',
};

export type SettingsSection = {
  id: SettingsSectionId;
  title: string;
  /** One line under the title in the list: what is inside. */
  sub: string;
  /** In the sub line's place, when the section needs the person
   *  (components/settings-rows.ts). */
  badge?: RowBadge;
  content: ReactNode;
};

const chevron = (d: string) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const LEFT = 'm15 18-6-6 6-6';
const RIGHT = 'm9 18 6-6-6-6';
/** The bar's arrow back (to the list, or out of Settings). */
export const BACK_ARROW = chevron(LEFT);

/** Settings > Connections when it has no card to list
 *  (components/settings-rows.ts connectionsShown). 'on-accounts': every
 *  connection has its card on the Accounts tab, which it goes to. 'none': no
 *  connection at all, so it offers the first, in the Add account sheet,
 *  opened over Settings. */
export function ConnectionsEmpty({ kind, onGoToAccounts, onAdd }: { kind: 'on-accounts' | 'none'; onGoToAccounts: () => void; onAdd: () => void }) {
  if (kind === 'none')
    return (
      <section className="card" aria-labelledby="connections-empty-title">
        <EmptyState
          heading="h2"
          id="connections-empty-title"
          icon={BANK}
          title="No bank connections yet"
          line="Start with the bank you use most. Its balances and transactions then update on their own."
          action={{ label: 'Add an account', onSelect: onAdd, opens: true }}
        />
      </section>
    );
  return (
    <section className="card stack" aria-labelledby="connections-on-accounts-title">
      <div className="card-header">
        <h2 id="connections-on-accounts-title">Bank connections</h2>
      </div>
      <p className="helper">All your bank connections are on the Accounts tab.</p>
      <div className="btn-row">
        <button type="button" className="btn secondary" onClick={onGoToAccounts}>
          Go to Accounts
        </button>
      </div>
    </section>
  );
}

export function SettingsScreen({
  view,
  sections,
  onView,
  onClose,
}: {
  view: SettingsView;
  sections: SettingsSection[];
  onView: (view: SettingsView) => void;
  onClose: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [view]);

  // A section the dashboard doesn't offer here (Admin, for anyone but the
  // admin) shows the list instead.
  const section = view === 'list' ? null : (sections.find((s) => s.id === view) ?? null);
  const go = (next: SettingsView) => {
    window.scrollTo(0, 0);
    onView(next);
  };

  return (
    <section className="settings" aria-labelledby="settings-title">
      <div className="settings-bar">
        <button
          className="icon-btn"
          onClick={() => (section ? go('list') : onClose())}
          aria-label={section ? 'Back to Settings' : 'Close Settings'}
        >
          {BACK_ARROW}
        </button>
        <h2 id="settings-title" ref={heading} tabIndex={-1}>
          {section ? section.title : 'Settings'}
        </h2>
      </div>
      {section ? (
        <div className="settings-section">{section.content}</div>
      ) : (
        <ul className="card list-rows">
          {sections.map((s) => (
            <li key={s.id}>
              <button className="list-row" onClick={() => go(s.id)}>
                <span className="list-row-text">
                  <span className="list-row-title">{s.title}</span>
                  <span className="list-row-sub">{s.badge ? <span className={s.badge.tone ? `badge ${s.badge.tone}` : 'badge'}>{s.badge.text}</span> : s.sub}</span>
                </span>
                {chevron(RIGHT)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
