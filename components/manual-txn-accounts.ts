// The manual accounts a transaction can be typed on, apart from the quick-add
// form (components/ManualTxnSheet.tsx) so the dashboard knows whether there is
// one without loading the form's code, which comes when it first opens
// (components/LazySheets.tsx). ManualTxnSheet re-exports it.

import type { SheetInstitution } from './ManualTxnSheet';

type Account = SheetInstitution['accounts'][number] & { institution_name: string };

/** The accounts a transaction can be typed on: each manual one that is not
 *  hidden (hidden ones aren't offered), never one SimpleFIN or Lunch Flow
 *  feeds. */
export function visibleManualAccounts(institutions: readonly SheetInstitution[]): Account[] {
  return institutions
    .filter((i) => i.manual && !i.connector)
    .flatMap((i) => i.accounts.filter((a) => !a.hidden).map((a) => ({ ...a, institution_name: i.institution_name })));
}
