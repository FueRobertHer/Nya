import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import ActivityTabLoader, { ActivityUnavailable, activityTabPart } from '@/components/ActivityTabLoader';
import { ActivitySkeleton } from '@/components/LoadingSkeletons';

// The Activity tab before its code is in (components/ActivityTabLoader.tsx):
// the tab as it loads while its code is on its way, and what it says in its
// place when the code can't be loaded or stops. Drawn on the server, where no
// effect runs, so the tab's code is never fetched here: a fetched part stays
// loaded for every file after this one in the same process
// (test/lazy-parts.test.tsx).

const noop = () => {};
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&apos;/g, "'").replace(/\s+/g, ' ').trim();
type Props = Parameters<typeof ActivityTabLoader>[0];

describe('the Activity tab before its code is in', () => {
  test('draws the tab as it loads: its bar, unavailable until then, over the segment’s skeleton', () => {
    expect(activityTabPart.loaded()).toBeNull();
    for (const segment of ['transactions', 'spending', 'shared'] as const) {
      const html = renderToStaticMarkup(<ActivityTabLoader {...({ segment } as Props)} />);
      expect(html).toBe(renderToStaticMarkup(<ActivitySkeleton segment={segment} />));
      expect(html).toContain('<div inert="">');
      expect(html).toContain('aria-busy="true"');
    }
  });

  test("when its code can't be loaded, or the tab stops, it says so in its place, and the other tabs work as before", () => {
    expect(text(renderToStaticMarkup(<ActivityUnavailable reason="load" onRetry={noop} />))).toBe(
      "Activity The Activity tab couldn't be loaded. It needs a connection the first time it opens after an update. The other tabs work as before. Try again Reload the page"
    );
    expect(text(renderToStaticMarkup(<ActivityUnavailable reason="crash" onRetry={noop} />))).toBe(
      'Activity The Activity tab ran into a problem and stopped. The other tabs work as before. Try again Reload the page'
    );
  });
});

describe('the dashboard opened on Activity', () => {
  // Dashboard isn't mounted in a test: its source says what it does.
  const dashboard = readFileSync(join(import.meta.dir, '..', 'components/Dashboard.tsx'), 'utf8');

  test('asks for the tab’s code at once, alongside the dashboard’s first load, not once Home has its figures', () => {
    expect(dashboard).toContain("if (tab === 'activity') activityTabPart.load().catch(() => {});");
  });
});
