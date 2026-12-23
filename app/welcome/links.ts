// The pages the home page links to. A page still to be built (Features,
// Planning, Sharing, About, Terms) joins the footer, and Features the header
// too, when it is there to open.

export type Link = { label: string; href: string; inApp?: boolean };

/** The public demo (docs/authentication.md). */
export const DEMO = 'https://demo.nya.observer';
/** Where "Try it free" goes too, until sign-up opens. */
export const SIGN_IN = '/sign-in';

export const HEADER: Link[] = [{ label: 'Pricing', href: '#price' }];

export const FOOTER: Link[] = [
  { label: 'Pricing', href: '#price' },
  { label: 'Security', href: '/security', inApp: true },
  { label: 'Privacy', href: '/privacy', inApp: true },
  { label: 'Developers', href: '/developers', inApp: true },
];
