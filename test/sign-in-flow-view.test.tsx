import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { SignInFlow, SignInPlaceholder } from '@/components/SignInFlow';
import { demoStart, demoStep, type DemoState } from '@/components/sign-in-view';

// The sign-in page's frame (components/SignInFlow.tsx): the page, or, while
// a demo sign-in is on its way, the app loading with the page hidden under it
// and Clerk's form still mounted; and where a demo sign-in is
// (components/sign-in-view.ts).

const page = <p className="page-body">Clerk&apos;s form</p>;

describe('the sign-in page as the server draws it', () => {
  test('the page itself', () => {
    const html = renderToStaticMarkup(<SignInFlow demoTicket={false}>{page}</SignInFlow>);
    expect(html).toBe('<main class="auth-wrap"><p class="page-body">Clerk&#x27;s form</p></main>');
  });

  test('with a demo button’s ticket: the app loading, the page hidden but there', () => {
    const html = renderToStaticMarkup(<SignInFlow demoTicket>{page}</SignInFlow>);
    expect(html).toContain('<main class="auth-wrap" hidden=""><p class="page-body">Clerk&#x27;s form</p></main>');
    expect(html.indexOf('<main class="wrap app-page">')).toBeGreaterThan(html.indexOf('<main class="auth-wrap" hidden="">'));
    expect(html).toContain('<main class="wrap app-page"><div class="app-page-body"><div class="top-row band"><div class="brand">');
    expect(html).toContain('aria-busy="true"');
  });

  test('Clerk’s form’s place: its heading, hidden, then its placeholder, said to be loading, and no notice yet', () => {
    const html = renderToStaticMarkup(<SignInPlaceholder />);
    expect(html).toStartWith(
      '<h1 class="visually-hidden">Sign in to Nya</h1><div class="signin-skeleton" role="status"><span class="visually-hidden">Loading the sign-in form</span>'
    );
    expect(html).not.toContain('notice');
  });

  // Clerk's form is headed by an h1 of its own ("Sign in to Nya", which
  // Clerk's UI draws as an h1), so the name above it is not one: one h1 on
  // the page, the placeholder's until the form replaces it.
  test('the page’s name is not a heading, so Clerk’s title is its one h1', () => {
    const source = readFileSync(new URL('../app/sign-in/[[...sign-in]]/page.tsx', import.meta.url), 'utf8');
    expect(source).toContain('<Brand heading={false} band />');
    expect(source).not.toMatch(/<Brand (band )?\/>/);
    expect(source).not.toContain('<h1');
  });
});

describe('a demo sign-in', () => {
  const press = (s: DemoState) => demoStep(s, { type: 'press' });
  const waited = (s: DemoState, attempt: number) => demoStep(s, { type: 'waited', attempt });

  test('on its way from the start only on a demo ticket’s page', () => {
    expect(demoStart(true)).toEqual({ pending: true, attempt: 0, late: false });
    expect(demoStart(false)).toEqual({ pending: false, attempt: 0, late: false });
  });

  test('on its way from a press, until its wait is over', () => {
    const s = press(demoStart(false));
    expect(s).toEqual({ pending: true, attempt: 1, late: false });
    expect(waited(s, 1)).toEqual({ pending: false, attempt: 1, late: true });
  });

  test('a ticket that never signs in: the page again after its wait, said to be late', () => {
    expect(waited(demoStart(true), 0)).toEqual({ pending: false, attempt: 0, late: true });
  });

  test('a press after the page came back waits again, and an earlier wait ends nothing', () => {
    const back = waited(press(demoStart(true)), 1);
    expect(back.pending).toBe(false);
    const again = press(back);
    expect(again).toEqual({ pending: true, attempt: 2, late: false });
    // The first press's wait, or the ticket's, landing late.
    expect(waited(again, 1)).toEqual(again);
    expect(waited(again, 0)).toEqual(again);
    expect(waited(again, 2).pending).toBe(false);
  });

  test('a sign-in that failed, or back from the browser’s cache: the page, not late (the card says why it failed)', () => {
    expect(demoStep(press(demoStart(false)), { type: 'failed' })).toEqual({ pending: false, attempt: 1, late: false });
    expect(demoStep(press(demoStart(false)), { type: 'back' })).toEqual({ pending: false, attempt: 1, late: false });
  });

  test('late until the next press, and only a wait that ran out on its own press is late', () => {
    const late = waited(press(demoStart(false)), 1);
    expect(late.late).toBe(true);
    expect(press(late)).toEqual({ pending: true, attempt: 2, late: false });
    // A wait that lands after its sign-in failed (the page is already back) says nothing.
    const failed = demoStep(press(demoStart(false)), { type: 'failed' });
    expect(waited(failed, 1)).toEqual(failed);
  });
});
