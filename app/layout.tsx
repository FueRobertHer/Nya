import type { Metadata, Viewport } from 'next';
import { connection } from 'next/server';
import { cookies } from 'next/headers';
import { ClerkProvider } from '@clerk/nextjs';
import { Red_Hat_Display, Red_Hat_Text } from 'next/font/google';
import './globals.css';
import { CLERK_APPEARANCE, THEME_COOKIE, colorScheme, statusBarStyle, themeChoice, themeColors } from '@/lib/theme';
import { ServiceWorkerRegistration } from '@/components/ServiceWorkerRegistration';

// Nya's type (look and feel, step 3): Red Hat Text for reading, Red Hat
// Display for titles and figures (--font-ui and --font-display in
// app/globals.css). next/font fetches them when the app is built and serves
// them from the app itself, so no page asks Google for anything. Latin is
// preloaded; other scripts load from their own files when a page uses them.
// No italic file: next/font would preload it on every page for the two
// places that slant (an excluded tag, an estimated day), which the browser
// slants itself.
const text = Red_Hat_Text({ subsets: ['latin'], display: 'swap', variable: '--font-red-hat-text' });
const display = Red_Hat_Display({ subsets: ['latin'], display: 'swap', variable: '--font-red-hat-display' });

// Next takes metadata or generateMetadata, not both: this is the part that
// doesn't depend on the theme.
const METADATA: Metadata = {
  title: 'Nya',
  description: 'Combined balance sheet across all your connected accounts',
  manifest: '/manifest.json',
};

// The theme chosen on this device (components/theme.ts keeps it in a cookie),
// or none to follow the system: the page, its chrome color and iOS's status
// bar are sent in it, so nothing flashes and no script runs before paint.
async function chosenTheme() {
  return themeChoice((await cookies()).get(THEME_COOKIE)?.value);
}

export async function generateMetadata(): Promise<Metadata> {
  return {
    ...METADATA,
    appleWebApp: {
      capable: true,
      statusBarStyle: statusBarStyle(await chosenTheme()),
      title: 'Nya',
    },
  };
}

export async function generateViewport(): Promise<Viewport> {
  const choice = await chosenTheme();
  return {
    themeColor: themeColors(choice),
    colorScheme: colorScheme(choice),
    width: 'device-width',
    initialScale: 1,
    viewportFit: 'cover',
  };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Rendered per request, never at build, which is what lets every page carry
  // its own nonce (lib/security-headers.ts).
  await connection();
  const page = (
    <html lang="en" className={`${text.variable} ${display.variable}`} data-theme={(await chosenTheme()) ?? undefined}>
      <body>
        {children}
        <ServiceWorkerRegistration />
      </body>
    </html>
  );
  // Always Clerk, whose provider needs both its keys (lib/auth-mode.ts): the
  // build stops without them, and the proxy answers 503 while one is missing.
  // `dynamic`: Clerk renders its script tags on the server, with the nonce
  // proxy.ts made for this request, as the policy requires. That is Clerk's
  // documented way to work under a nonce-based policy.
  return (
    // Straight to sign-in after the account menu's Sign out, rather than
    // through the home page's redirect.
    <ClerkProvider appearance={CLERK_APPEARANCE} afterSignOutUrl="/sign-in" dynamic>
      {page}
    </ClerkProvider>
  );
}
