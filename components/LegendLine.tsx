/** A chart legend's sample of one line, in its color and its dash, where two
 *  lines would otherwise be told apart by hue alone (gold beside orange or
 *  coral is about 1.2 to 1.3:1), at the width it is drawn (a band's sample
 *  is as tall as the band). Its words name the line; this is decoration. */
export function LegendLine({ color, dash, width = 2 }: { color: string; dash: string; width?: number }) {
  const h = Math.max(4, width);
  return (
    <svg className="chart-legend-line" width={16} height={h} viewBox={`0 0 16 ${h}`} aria-hidden="true" focusable="false">
      <line x1={2} x2={14} y1={h / 2} y2={h / 2} stroke={color} strokeWidth={width} strokeDasharray={dash} strokeLinecap={width > 4 ? 'butt' : 'round'} />
    </svg>
  );
}
