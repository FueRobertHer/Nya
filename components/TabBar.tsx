// components/TabBar.tsx
//
// The bar of tabs at the foot of the dashboard (components/Dashboard.tsx;
// docs/design/design-system.md "Header and tab bar"). The current tab is told
// by a solid icon where the others are in line, a bar over it and a bold
// label, and to a screen reader by aria-current, never by its color alone.

import { TABS, type Tab } from '@/lib/dashboard-tab';
import { Icon } from './Icon';
import { TAB_ICONS } from './tab-icons';

const TAB_LABELS: Record<Tab, string> = {
  home: 'Home',
  accounts: 'Accounts',
  activity: 'Activity',
  budgets: 'Budgets',
  plan: 'Plan',
};

/** `current` is null while Settings shows in place of the tabs. */
export default function TabBar({ current, onPick }: { current: Tab | null; onPick: (tab: Tab) => void }) {
  return (
    <nav className="tab-bar" aria-label="Sections">
      {TABS.map((t) => (
        <button key={t} className={t === current ? 'active' : ''} aria-current={t === current ? 'page' : undefined} onClick={() => onPick(t)}>
          <Icon shape={TAB_ICONS[t][t === current ? 'solid' : 'line']} />
          {TAB_LABELS[t]}
        </button>
      ))}
    </nav>
  );
}
