'use client';

// The Activity tab's code, loaded when the tab first opens or once Home has
// its figures (components/lazy-part.tsx), not with Home: its list, charts,
// cash flow and the transaction, split, group and bulk sheets are the largest
// share of the dashboard's code. If it can't be loaded or stops while it
// runs, the tab says so and the other tabs keep working, as the Budgets tab
// does (components/BudgetsTabLoader.tsx).

import type { ComponentProps } from 'react';
import { ActivitySkeleton } from './LoadingSkeletons';
import { PartBoundary, PartUnavailable, lazyPart, useLazyPart } from './lazy-part';

type ActivityTabProps = ComponentProps<typeof import('./MonthBreakdown').default>;

export const activityTabPart = lazyPart(() => import('./MonthBreakdown'));

/** What the tab shows instead of itself when it can't load or has stopped. */
export function ActivityUnavailable({ reason, onRetry }: { reason: 'load' | 'crash'; onRetry: () => void }) {
  return (
    <div className="card">
      <div className="inst-header">
        <div className="inst-name">Activity</div>
      </div>
      <PartUnavailable what="The Activity tab" after="The other tabs work as before." reason={reason} onRetry={onRetry} />
    </div>
  );
}

export default function ActivityTabLoader(props: ActivityTabProps) {
  const { mod, failed, retry } = useLazyPart(activityTabPart);
  if (mod) {
    const Activity = mod.default;
    return (
      <PartBoundary name="Activity tab" fallback={(again) => <ActivityUnavailable reason="crash" onRetry={again} />}>
        <Activity {...props} />
      </PartBoundary>
    );
  }
  if (failed) return <ActivityUnavailable reason="load" onRetry={retry} />;
  // The tab as it will be while its code is on its way: its bar, unavailable
  // until then, over the segment's skeleton.
  return <ActivitySkeleton segment={props.segment} />;
}
