// How the home page writes its figures. Not lib/format.ts: these are an
// example's, not a person's own, so they are whole dollars and Hide amounts
// has nothing to hide here.

/** "$212,450" */
export const dollars = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;

/** A count: "1,157" */
export const count = (n: number) => n.toLocaleString('en-US');

/** "$1.20 million", kept on one line. */
export const millions = (n: number) => `$${(n / 1e6).toFixed(2)}\u00a0million`;

/** What is enough, rounded to be read: "$1.37 million", "$857,000". */
export const enoughWords = (n: number) => (n >= 1e6 ? millions(n) : dollars(Math.round(n / 1000) * 1000));

const SMALL = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six'];
/** "A year sooner", "Three years later": how far an age is from another. */
export function apart(years: number): string {
  const n = Math.abs(years);
  return `${n === 1 ? 'A year' : `${SMALL[n]} years`} ${years < 0 ? 'sooner' : 'later'}`;
}

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
