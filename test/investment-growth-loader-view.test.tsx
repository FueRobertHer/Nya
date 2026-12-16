import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import InvestmentGrowthLoader, { InvestmentsUnavailable, investmentGrowthPart } from '@/components/InvestmentGrowthLoader';
import { AccountsSkeleton } from '@/components/LoadingSkeletons';

// Accounts > Investments before its code is in
// (components/InvestmentGrowthLoader.tsx): the view's two cards still to come
// while the code is on its way, as the Accounts tab draws them while the
// dashboard loads, and what it says in its place when the code can't be
// loaded or stops. Drawn on the server, where no effect runs, so the view's
// code is never fetched here: a fetched part stays loaded for every file
// after this one in the same process (test/lazy-parts.test.tsx).

const noop = () => {};
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&apos;/g, "'").replace(/\s+/g, ' ').trim();
type Props = Parameters<typeof InvestmentGrowthLoader>[0];

describe('Investments before its code is in', () => {
  test('draws its two cards still to come, as the tab’s loading view draws them on Investments', () => {
    expect(investmentGrowthPart.loaded()).toBeNull();
    const html = renderToStaticMarkup(<InvestmentGrowthLoader {...({} as Props)} />);
    expect(html.startsWith('<div aria-busy="true">')).toBe(true);
    expect(html.match(/<section class="card stack" aria-hidden="true">/g)).toHaveLength(2);
    expect(text(html)).toBe('Loading investment returns');
    expect(renderToStaticMarkup(<AccountsSkeleton segment="investments" />)).toContain(html);
  });

  test("when its code can't be loaded, or the view stops, it says so in its place, and the rest of the app works as before", () => {
    expect(text(renderToStaticMarkup(<InvestmentsUnavailable reason="load" onRetry={noop} />))).toBe(
      "Investments couldn't be loaded. It needs a connection the first time it opens after an update. The rest of the app works as before. Try again Reload the page"
    );
    expect(text(renderToStaticMarkup(<InvestmentsUnavailable reason="crash" onRetry={noop} />))).toBe(
      'Investments ran into a problem and stopped. The rest of the app works as before. Try again Reload the page'
    );
  });
});
