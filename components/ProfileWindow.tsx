'use client';

// Nya's "Data & privacy" page in Clerk's account window (deleting the
// account, components/DeleteAccount.tsx): its name, address and icon. The
// account menu's Manage account opens the window, and UserButton.UserProfilePage
// adds the page to it (components/ClerkAccount.tsx). (Clerk's profile inline
// in a Nya sheet was tried in look and feel step 2c: Clerk lays it out by the
// window's width, so on a wide screen it doesn't fit one.)

/** The page Nya adds to Clerk's account window. */
export const DATA_PAGE = { label: 'Data & privacy', url: 'data' } as const;

const SHIELD = 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z';
export const dataPageIcon = (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={SHIELD} />
  </svg>
);
