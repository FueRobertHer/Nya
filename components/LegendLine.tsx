/** A chart legend's sample of one line, in its color, its dash and its width:
 *  every line chart's, so two lines are never told apart by hue alone (gold
 *  beside orange or coral is about 1.2 to 1.3:1). Its words name the line;
 *  this is decoration. The same sample keys a line's figure in the readout
 *  over the chart (.chart-readout-keyed). */
export function LegendLine({ color, dash = 'none', width = 2 }: { color: string; dash?: string; width?: number }) {
  return (
    <svg className="chart-legend-line" width={16} height={4} viewBox="0 0 16 4" aria-hidden="true" focusable="false">
      <line x1={2} x2={14} y1={2} y2={2} stroke={color} strokeWidth={width} strokeDasharray={dash} strokeLinecap="round" />
    </svg>
  );
}
