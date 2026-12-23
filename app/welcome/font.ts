import { Besley } from 'next/font/google';

// The home page's headings and figures. Kept to this page: the app's own type
// is Red Hat (app/layout.tsx), which the rest of the page reads in.
export const besley = Besley({ subsets: ['latin'], display: 'swap', variable: '--font-besley' });
