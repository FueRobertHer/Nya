'use client';

// The Accounts tab's Investments view (components/InvestmentGrowth.tsx), its
// code loaded when the view is first shown or once Home has its figures
// (components/lazy-part.tsx), not with Home: it carries the allocation's fund
// list and the Plan's drawdown words. If it can't be loaded or stops while it
// runs, the view says so and the rest of the app works as before.

import type { ComponentProps } from 'react';
import { CardSkeleton } from './LoadingSkeletons';
import { PartBoundary, PartUnavailable, lazyPart, useLazyPart } from './lazy-part';

type InvestmentGrowthProps = ComponentProps<typeof import('./InvestmentGrowth').default>;

export const investmentGrowthPart = lazyPart(() => import('./InvestmentGrowth'));

/** What the view shows instead of itself when it can't load or has stopped. */
export function InvestmentsUnavailable({ reason, onRetry }: { reason: 'load' | 'crash'; onRetry: () => void }) {
  return (
    <section className="card">
      <PartUnavailable what="Investments" after="The rest of the app works as before." reason={reason} onRetry={onRetry} />
    </section>
  );
}

export default function InvestmentGrowthLoader(props: InvestmentGrowthProps) {
  const { mod, failed, retry } = useLazyPart(investmentGrowthPart);
  if (mod) {
    const Growth = mod.default;
    return (
      <PartBoundary name="Investments" fallback={(again) => <InvestmentsUnavailable reason="crash" onRetry={again} />}>
        <Growth {...props} />
      </PartBoundary>
    );
  }
  if (failed) return <InvestmentsUnavailable reason="load" onRetry={retry} />;
  // As the tab draws the view while the dashboard loads
  // (components/LoadingSkeletons.tsx AccountsSkeleton).
  return <CardSkeleton label="Loading investment returns" cards={2} />;
}
