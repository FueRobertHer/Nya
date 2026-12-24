// The logo (docs/design/design-system.md, Header): three rising bars, the
// tallest with a cat's ears, and the name drawn in lowercase to match. The
// cat's crown is level with the top of the letters, so only its ears rise
// above them. app/icon.svg and the installed icons are the bars alone.
const MARK =
  'M13.33 644.44A13.33 13.33 0 0 1 0 631.11L0 491.11A13.33 13.33 0 0 1 13.33 477.78L153.33 477.78A13.33 13.33 0 0 1 166.67 491.11L166.67 631.11A13.33 13.33 0 0 1 153.33 644.44ZM235.56 644.44A13.33 13.33 0 0 1 222.22 631.11L222.22 324.44A13.33 13.33 0 0 1 235.56 311.11L375.56 311.11A13.33 13.33 0 0 1 388.89 324.44L388.89 631.11A13.33 13.33 0 0 1 375.56 644.44ZM457.78 644.44A13.33 13.33 0 0 1 444.44 631.11L444.44 33.37A9.44 9.44 0 0 1 461.93 28.42L530.08 139.16A11.11 11.11 0 0 0 539.54 144.44L599.35 144.44A11.11 11.11 0 0 0 608.81 139.16L676.96 28.42A9.44 9.44 0 0 1 694.44 33.37L694.44 631.11A13.33 13.33 0 0 1 681.11 644.44Z';
const LETTERS =
  'M842.44 644.44A12 12 0 0 1 830.44 632.44L830.44 156.44A12 12 0 0 1 842.44 144.44L1075.44 144.44A235 235 0 0 1 1310.44 379.44L1310.44 632.44A12 12 0 0 1 1298.44 644.44L1206.44 644.44A12 12 0 0 1 1194.44 632.44L1194.44 367.44A119 119 0 0 0 1075.44 248.44L1016.44 248.44A70 70 0 0 0 946.44 318.44L946.44 632.44A12 12 0 0 1 934.44 644.44ZM1366.44 156.44A12 12 0 0 1 1378.44 144.44L1470.44 144.44A12 12 0 0 1 1482.44 156.44L1482.44 274.44A70 70 0 0 0 1552.44 344.44L1700.44 344.44A30 30 0 0 0 1730.44 314.44L1730.44 156.44A12 12 0 0 1 1742.44 144.44L1834.44 144.44A12 12 0 0 1 1846.44 156.44L1846.44 429.44A215 215 0 0 1 1631.44 644.44L1378.44 644.44A12 12 0 0 1 1366.44 632.44L1366.44 556.44A12 12 0 0 1 1378.44 544.44L1633.44 544.44A97 97 0 0 0 1730.44 447.44L1730.44 447.44A3 3 0 0 0 1727.44 444.44L1516.44 444.44A150 150 0 0 1 1366.44 294.44ZM2370.44 644.44A12 12 0 0 0 2382.44 632.44L2382.44 379.44A235 235 0 0 0 2147.44 144.44L1914.44 144.44A12 12 0 0 0 1902.44 156.44L1902.44 232.44A12 12 0 0 0 1914.44 244.44L2169.44 244.44A97 97 0 0 1 2266.44 341.44L2266.44 341.44A3 3 0 0 1 2263.44 344.44L2051.44 344.44A149 149 0 0 0 1902.44 493.44L1902.44 495.44A149 149 0 0 0 2051.44 644.44ZM2067.44 544.44A49 49 0 0 1 2018.44 495.44L2018.44 493.44A49 49 0 0 1 2067.44 444.44L2260.44 444.44A6 6 0 0 1 2266.44 450.44L2266.44 538.44A6 6 0 0 1 2260.44 544.44Z';

/** The whole logo as one inline SVG: the bars in --brand-mark (the logo
 *  gold: light draws it on its navy band, .band in app/globals.css) and the
 *  letters in the text color, so it follows a choice in Settings, the system
 *  and print with no script. Hidden from screen readers:
 *  whoever draws it writes the name beside it (`.visually-hidden`). */
export function NyaLogo() {
  return (
    <svg className="brand-logo" viewBox="0 0 2382.4 644.4" aria-hidden="true" focusable="false">
      <path className="brand-mark" fillRule="evenodd" d={MARK} />
      <path className="brand-letters" fillRule="evenodd" d={LETTERS} />
    </svg>
  );
}

// The logo, as in the dashboard header, with the name it draws as text for a
// screen reader: the page's heading, except on the sign-in page, where
// Clerk's form brings its own ("Sign in to Nya") and its placeholder holds
// one until it does (components/SignInFlow.tsx). `band` when it stands alone
// at the page's top (sign-in, an invite), outside a header that is the band.
export function Brand({ heading = true, band = false }: { heading?: boolean; band?: boolean }) {
  return (
    <div className={band ? 'brand band' : 'brand'}>
      <NyaLogo />
      {heading ? <h1 className="visually-hidden">Nya</h1> : <p className="visually-hidden">Nya</p>}
    </div>
  );
}
