import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { movedToApp } from '@/lib/app-url';
import { homePlace } from '@/lib/home-page';
import { ForgetApp } from './ForgetApp';

export const metadata: Metadata = {
  title: 'Nya',
  description: 'Nya adds up everything you own, watches what you really spend, and shows you how close you are to never needing a paycheck again.',
  robots: { index: false, follow: false },
};

// The page that introduces Nya: at the site's address once its switch is on
// for everyone, and here before that, for whoever it is on for
// (lib/home-gate.ts, which proxy.ts asks). The proxy lets nobody else here,
// and a request that comes without its mark gets a 404.
// Reads no stored data and has no server action.
//
// The root layout draws it without Clerk, so its links into the app are plain
// `<a>`s, never next/link: the browser has to load a whole page there, for the
// layout to be drawn again with it (test/client-imports.test.ts).
//
// A placeholder for now: the words the page opens with, and the way in.
export default async function HomePage() {
  const asked = await headers();
  const place = homePlace(asked);
  if (!place) notFound();
  return (
    <main className="auth-wrap">
      {place === 'site' && <ForgetApp />}
      <h1>How much is enough?</h1>
      <p className="auth-tagline">Nya adds up everything you own, watches what you really spend, and shows you how close you are to never needing a paycheck again.</p>
      <a className="btn" href={movedToApp(asked.get('host'), '/sign-in') ?? '/sign-in'}>
        Sign in
      </a>
    </main>
  );
}
