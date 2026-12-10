'use client';

// The sign-in page's frame (app/sign-in), and its hand-over to the app while
// a demo sign-in is on its way: from a demo button's press
// (components/DemoSignIn.tsx), and on the page a demo form's post comes back
// to with Clerk's ticket, the app loading shows in the page's place
// (components/LoadingSkeletons.tsx AppLoading). Clerk's form stays mounted
// underneath, hidden, for that ticket: it signs in with it and moves to Home,
// whose page streams the same view while it reads the session (app/page.tsx),
// and then the dashboard draws it again while it loads. Any other sign-in
// shows Clerk's form until Clerk moves to Home: Clerk sets the session only
// once it has moved, so there is nothing here to hand over on.

import { createContext, useContext, useEffect, useMemo, useReducer, useState, type ReactNode } from 'react';
import { AppLoading, SignInSkeleton } from './LoadingSkeletons';
import { DEMO_WAIT_MS, FORM_WAIT_MS, demoStart, demoStep } from './sign-in-view';

/** For the demo buttons (components/DemoSignIn.tsx): start shows the app
 *  loading from a press; stop shows the page again when the sign-in failed;
 *  late is true when the page is back because the app didn't open in
 *  DEMO_WAIT_MS, which the demo card says; pending while the page is
 *  hidden under the app loading. */
type DemoHold = { start: () => void; stop: () => void; late: boolean; pending: boolean };
const DemoHoldContext = createContext<DemoHold>({ start: () => {}, stop: () => {}, late: false, pending: false });
export const useDemoHold = () => useContext(DemoHoldContext);

export function SignInFlow({ demoTicket, children }: { demoTicket: boolean; children: ReactNode }) {
  const [demo, dispatch] = useReducer(demoStep, demoTicket, demoStart);
  const hold = useMemo<DemoHold>(
    () => ({
      start: () => dispatch({ type: 'press' }),
      stop: () => dispatch({ type: 'failed' }),
      late: demo.late,
      pending: demo.pending,
    }),
    [demo.late, demo.pending]
  );

  useEffect(() => {
    if (!demo.pending) return;
    const attempt = demo.attempt;
    const timer = setTimeout(() => dispatch({ type: 'waited', attempt }), DEMO_WAIT_MS);
    return () => clearTimeout(timer);
  }, [demo.pending, demo.attempt]);

  // Back to this page from the browser's cache (the demo's post answered
  // with an error page, say): the page again, not the placeholder.
  useEffect(() => {
    const shown = (e: PageTransitionEvent) => {
      if (e.persisted) dispatch({ type: 'back' });
    };
    window.addEventListener('pageshow', shown);
    return () => window.removeEventListener('pageshow', shown);
  }, []);

  return (
    <DemoHoldContext.Provider value={hold}>
      <main className="auth-wrap" hidden={demo.pending}>
        {children}
      </main>
      {demo.pending && <AppLoading account="clerk" />}
    </DemoHoldContext.Provider>
  );
}

const FORM_LATE = 'The sign-in form hasn’t loaded. Check your connection, or anything that blocks scripts on this page, then reload it.';

/** Clerk's form's place while its script loads (the sign-in page's <SignIn
 *  fallback>). Should it not come, the page says so after FORM_WAIT_MS, and
 *  what may be in its way, rather than a placeholder that never ends. A
 *  screen reader hears it from the placeholder's status, so the notice
 *  itself is hidden from one. Clerk's form is headed by the page's one h1
 *  (the name above it is not one: components/Brand.tsx), so until it comes
 *  the placeholder holds that heading, hidden, in Clerk's words. */
export function SignInPlaceholder() {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), FORM_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <>
      <h1 className="visually-hidden">Sign in to Nya</h1>
      <SignInSkeleton status={late ? FORM_LATE : 'Loading the sign-in form'} />
      {late && (
        <div className="notice caution auth-notice" aria-hidden="true">
          {CAUTION}
          <div>{FORM_LATE}</div>
        </div>
      )}
    </>
  );
}

// As components/ConnectionStatus.tsx's CAUTION, which brings too much with it
// for this page.
const CAUTION = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z" />
  </svg>
);
