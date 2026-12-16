'use client';

// Settings' cards (components/settings-cards.ts), each drawn in its place by
// a stand-in of the same name and props that loads their shared code first
// (components/lazy-part.tsx). Settings opens at once, its list and its
// bar with it; a card's rows are still to come for the moment its code takes.
// If the code can't be loaded, or a card stops while it runs, that card says
// so and the rest works as before. A card that often draws nothing (Restore
// on Home's first screen among them) draws nothing until its code is in,
// rather than a card that then goes away; if its code can't be loaded it says
// so like any other, since it may be what a Needs attention row or the
// restore banner sent the person to. The demo account's card and the admin's
// stay away then too: most people never see them, and a card beside each
// offers Try again, which brings them back with it.

import type { ComponentProps, ComponentType } from 'react';
import { CardSkeleton } from './LoadingSkeletons';
import { PartBoundary, PartUnavailable, lazyPart, useLazyPart, type LazyPart } from './lazy-part';

type Cards = typeof import('./settings-cards');

export const settingsCardsPart = lazyPart(() => import('./settings-cards'));

/** A card's place when its code couldn't be loaded or it has stopped. */
export function CardUnavailable({ reason, onRetry }: { reason: 'load' | 'crash'; onRetry: () => void }) {
  return (
    <section className="card">
      <PartUnavailable what="This card" after="The rest of the app works as before." reason={reason} onRetry={onRetry} />
    </section>
  );
}

/** `quiet`: for a card that often draws nothing at all, so nothing while
 *  its code is on its way. `rare`: for one most people never see (a demo
 *  account's), so nothing if its code can't be loaded either,
 *  rather than a failure for a card that wouldn't have been there. `part`:
 *  where the code comes from (a test's own). */
export function settingsCard<K extends keyof Cards>(name: K, { quiet = false, rare = false } = {}, part: LazyPart<Cards> = settingsCardsPart) {
  type Props = ComponentProps<Cards[K]>;
  function Card(props: Props) {
    const { mod, failed, retry } = useLazyPart(part);
    if (mod) {
      // The card of that name takes these props; TypeScript can't follow a
      // name chosen by a type parameter to its card.
      const Real = mod[name] as ComponentType<object>;
      return (
        <PartBoundary name={name} fallback={(again) => <CardUnavailable reason="crash" onRetry={again} />}>
          <Real {...(props as object)} />
        </PartBoundary>
      );
    }
    if (failed) return rare ? null : <CardUnavailable reason="load" onRetry={retry} />;
    const hasEmpty = Boolean((props as { empty?: unknown }).empty);
    return (quiet && !hasEmpty) || rare ? null : <CardSkeleton label="Loading" />;
  }
  Card.displayName = name;
  return Card;
}

export const AccountLinks = settingsCard('AccountLinks', { quiet: true });
export const ApiTokens = settingsCard('ApiTokens');
export const CategoriesCard = settingsCard('CategoriesCard');
export const CurrencyCard = settingsCard('CurrencyCard');
export const DemoDataCard = settingsCard('DemoDataCard', { rare: true });
export const DownloadMyData = settingsCard('DownloadMyData');
export const ReceiptsCard = settingsCard('ReceiptsCard');
export const RestoreCard = settingsCard('RestoreCard', { quiet: true });
export const ReviewSettingsCard = settingsCard('ReviewSettingsCard');
export const RulesCard = settingsCard('RulesCard');
export const SharingSettings = settingsCard('SharingSettings');
export const TagsCard = settingsCard('TagsCard');
export const ThemeCard = settingsCard('ThemeCard');
export const VendorDefaultsCard = settingsCard('VendorDefaultsCard');
export const WeeklySummaryCard = settingsCard('WeeklySummaryCard');
