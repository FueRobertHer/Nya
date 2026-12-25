// The home page's drawings are made on the server, where nobody knows how wide
// the screen is. So each is a box CSS sizes, with an SVG stretched over it (its
// lines keep their width) and everything that must not stretch, the words and
// the dots, placed over that by percent. Every drawing is in PLOT units: 0 to
// 1000 across, and 0 at the top to 1000 on the ground. A shape goes on below
// the ground, and a line past the edges, and the box cuts them off.

export const PLOT = 1000;
/** Far enough under the ground for any box. */
const BELOW = 3000;

export type Point = [x: number, y: number];

/** Where a value from `from` to `to` lies between the two, as a share. */
export const share = (v: number, from: number, to: number) => (v - from) / (to - from);
/** A share as a percent for CSS. */
export const percent = (s: number) => `${Number((s * 100).toFixed(3))}%`;

const at = (n: number) => String(Number((n * PLOT).toFixed(1)));
/** A line through points given as shares, up from the ground. */
export const line = (points: Point[]) => points.map(([x, y], i) => `${i ? 'L' : 'M'}${at(x)} ${at(1 - y)}`).join('');
/** The shape under a line. */
export const under = (points: Point[]) => `${line(points)}V${BELOW}H${at(points[0][0])}Z`;

/** Where a fade that follows a line starts and ends, in PLOT units, for a
 *  linear gradient: square to the line's run from its first point to its last,
 *  starting where the line dips furthest under that run, so the fill is at its
 *  strongest all along the line, and `reach` long. */
export function fadeFrom(points: Point[], reach: number) {
  const at = points.map(([x, y]) => [x * PLOT, (1 - y) * PLOT]);
  const [[ax, ay], [bx, by]] = [at[0], at[at.length - 1]];
  const run = Math.hypot(bx - ax, by - ay);
  const [nx, ny] = [(ay - by) / run, (bx - ax) / run];
  const dip = Math.max(...at.map(([x, y]) => (x - ax) * nx + (y - ay) * ny));
  const to = (d: number) => [ax + nx * d, ay + ny * d].map((n) => Number(n.toFixed(1)));
  const [[x1, y1], [x2, y2]] = [to(dip), to(dip + reach)];
  return { x1, y1, x2, y2 };
}

/** The height of a line at `x`, straight between its points. */
export function heightAt(points: Point[], x: number): number {
  for (let i = 1; i < points.length; i++) {
    const [[px, py], [qx, qy]] = [points[i - 1], points[i]];
    if (x <= qx) return py + ((qy - py) * (x - px)) / (qx - px);
  }
  return points[points.length - 1][1];
}
