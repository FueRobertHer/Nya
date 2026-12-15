// lib/fire/stop.ts
//
// The age a plan stops working at, apart from lib/fire/plan.ts so the Plan's
// bar (components/PlanBar.tsx), which the dashboard's loading view draws,
// reads it without carrying the plan's arithmetic and the engine into the
// dashboard's first load. lib/fire/plan.ts re-exports it.

import type { PlanCore } from './plan';

/** The age the plan stops working at: the one typed, or under "stop when I
 *  reach FI" the search's answer (lib/fire/steady.ts), null when there is
 *  none or it hasn't run. Every read of the stop outside the Household sheet and
 *  the readers goes through this or a view's stopAge
 *  (test/plan-stop-source.test.ts). */
export function stopOf(plan: Pick<PlanCore, 'targetAge' | 'stopAtFi'>, found: number | null = null): number | null {
  return plan.stopAtFi ? found : plan.targetAge;
}
