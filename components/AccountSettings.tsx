'use client';

// Settings > Account's card (docs/design/information-architecture.md#settings),
// in password mode only (lib/auth-mode.ts): Sign out, and Sign out everywhere,
// which have no other home there (the header has the gear in place of an
// account menu). With Clerk there is no Account section: the account menu
// holds the profile, how you sign in, signing out, and deleting the account
// (components/ClerkAccount.tsx).

export default function AccountSettings({ onSignOut, onSignOutEverywhere }: { onSignOut: () => void; onSignOutEverywhere: () => void }) {
  return (
    <div className="card stack">
      <p className="helper">Sign out everywhere also signs out every other device.</p>
      <div className="btn-row">
        <button className="btn secondary" onClick={onSignOut}>
          Sign out
        </button>
        <button className="btn secondary" onClick={onSignOutEverywhere}>
          Sign out everywhere
        </button>
      </div>
    </div>
  );
}
