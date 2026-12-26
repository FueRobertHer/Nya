'use client';

// The Activity tab's cash flow (#41): where money came from and where it went
// over a period, drawn as a Sankey diagram. Payers on the left flow into
// everything counted, which flows out to your category groups and on to their
// categories, with what was left over beside the groups, or, in a period that
// spent more than came in, what came from savings or debt beside the payers.
// The complement of the month's income vs spend line (MonthFlowChart): that
// one says when, this one says into what.
//
// THE TOTALS' OWN FIGURES. The flows are lib/cash-flow.ts's, from the rows the
// tab totals, by the rules the month's totals follow: the money in is the tab's
// money in for the same months, and spending by category the Budgets tab's,
// to the cent, in the one currency the tab's totals are in, and every count is
// of transactions, as theirs is (#39): a split one once, however its parts
// are spread, and a group as many as it holds. What it leaves out, and what
// may be missing from the period, is said beside it.
//
// HOUSE STYLE. Dependency-free inline SVG drawn at its own width
// (components/drawn-width.ts), so its labels are the 12px they say, laid out
// by a pure function (lib/sankey.ts), its colors the app's
// own variables: money in and what is left over in the up hue, spending in
// gold (--data), what came from savings or debt in the down hue. Labels sit
// outside their nodes, which are too thin to hold them, cut to fit. Where a
// label goes, on how many lines, and where it can be tapped are worked out
// beside the room the widest amount could take (amountSamples), never the
// amount's own width, so the chart is drawn the same while amounts are
// hidden; the name drawn is cut beside the amount drawn, which while amounts
// are hidden is the mask, so a name's cut never says how long a hidden
// figure is.
//
// FOUR COLUMNS OR THREE. Payers, everything counted, the groups and their
// categories, where a label has room for a name beside the widest amount;
// on a screen too narrow for that (a phone, in most currencies) the groups
// end it, and the table under it has their categories, each a button as a
// tap on the chart is. Which is worked out from the width and the currency,
// never the amounts, so hiding them changes nothing.
//
// NAMES WHOLE ON A NARROW CHART. Drawn under its full width (a phone), a label
// puts its name on as many lines as it needs, with its amount after the last,
// or under it where that has no room, and the chart grows so each node keeps
// that height, at least a finger's (lib/sankey.ts `room`). A category's name
// is never cut there; only a payer's, which can be a bank's whole line of
// text, past three lines. The lines come from the names and the room kept for
// an amount, so they too are the same whatever the amounts.
//
// TAPPING a payer, a group, a category or a fold lists its transactions on
// Activity's Transactions segment (components/MonthBreakdown.tsx), with the
// list's own search and tag filter on top, and tapping it again stops. The chart is an
// image to a screen reader: its text alternative is the table under it, every
// flow with its amount, each row's name a button that does what a tap does.

import { Fragment, useMemo, type Ref } from 'react';
import { amountSamples, compactMoney, formatInstantDay, formatMoney, spoken } from '@/lib/format';
import { Masked } from './HideAmounts';
import { displayName, indexTaxonomy, type Taxonomy } from '@/lib/categories';
import {
  cashFlow,
  cashFlowNotes,
  drawnNodeOf,
  flowGraph,
  inPeriod,
  payerLabel,
  periodCaption,
  periodEnding,
  pickPeriod,
  MIN_SHARE,
  type CashFlow,
  type FlowNode,
  type FlowPick,
  type FlowRow,
  type PeriodKey,
} from '@/lib/cash-flow';
import { fitBeside, fitText, layoutSankey, textWidth, wrapText, SANKEY_DEFAULTS, type SankeyNodeBox } from '@/lib/sankey';
import { FALLBACK_WIDTH, useDrawnWidth } from './drawn-width';
import { localDate } from '@/lib/local-date';
import type { Incomplete, Stopped } from '@/lib/month-coverage';
import { NO_CONNECTIONS_WITHOUT, type NoTransactionsView } from '@/lib/no-transactions';

// Stable empty defaults, as in MonthBreakdown.
const NO_GAPS: Incomplete[] = [];
const NO_STOPPED: Stopped[] = [];
const NO_NOTES: readonly string[] = [];

/** A label's text size: the chart is drawn at its width, so it is in CSS px. */
const LABEL_SIZE = 12;
/** A label's line: two labels' middles are never closer than this. */
const LABEL_LINE = 16;
/** The room a name must have beside the widest amount for the chart to draw
 *  a fourth column, of categories: about seven letters. */
const MIN_NAME = 48;
/** The chart's full width, .sankey-svg's max-width: drawn narrower, its names
 *  wrap instead of being cut. */
const FULL_WIDTH = 560;
/** On a chart whose names wrap: the least height a node keeps to be tapped,
 *  and the lines a payer's name may take. */
const TAP_HEIGHT = 44;
/** And the most height its amounts take for having many groups, which keeps
 *  thin bands from vanishing without the chart growing past use. */
const MAX_FLOW_HEIGHT = 2 * SANKEY_DEFAULTS.minPlotHeight;
const PAYER_LINES = 3;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** An amount as a label shows it, short: cents under ten, whole units under a
 *  thousand, then "$1.2K"; the table and a node's tooltip have every cent. */
function labelMoney(n: number, currency: string | null): string {
  if (n < 10) return formatMoney(n, currency);
  return compactMoney(n < 1000 ? Math.round(n) : n, currency);
}

/** How a node is colored: money in, spending, loan payments, what is left over,
 *  what came from savings or debt, or the middle. */
function toneOf(n: Pick<FlowNode, 'kind'>): string {
  switch (n.kind) {
    case 'payer':
    case 'other-income':
      return 'in';
    case 'deficit':
      return 'deficit';
    case 'left-over':
      return 'left';
    case 'loan-payments':
      return 'loan';
    case 'total':
      return 'total';
    default:
      return 'out';
  }
}

/** A link takes its payer's color into the middle, and its target's out of it. */
function linkTone(source: FlowNode, target: FlowNode): string {
  if (source.kind === 'total') return toneOf(target);
  if (source.kind === 'group') return 'out sub';
  return toneOf(source);
}

/** Chart-level left over and deficit after accounting for non-card loan payments. */
function chartBalance(flow: CashFlow): { leftOver: number; deficit: number } {
  const totalOut = Math.round((flow.money_out + flow.loan_payments.amount) * 100) / 100;
  return {
    leftOver: flow.money_in > totalOut ? Math.round((flow.money_in - totalOut) * 100) / 100 : 0,
    deficit: totalOut > flow.money_in ? Math.round((totalOut - flow.money_in) * 100) / 100 : 0,
  };
}

/** What a node is, in a sentence, for its tooltip: "Food: $640.00, 41
 *  transactions", and what a fold holds. The middle says both sides, since
 *  its transactions are money in and money out alike. */
function nodeTitle(n: FlowNode, flow: CashFlow): string {
  const c = flow.currency;
  if (n.kind === 'total') {
    const loan = flow.loan_payments.amount > 0 ? ` plus ${formatMoney(flow.loan_payments.amount, c)} to loan payments` : '';
    return `${n.label}: ${formatMoney(flow.money_in, c)} in and ${formatMoney(flow.money_out, c)} out${loan}, ${plural(n.transactions, 'transaction')}`;
  }
  const what = `${n.label}: ${formatMoney(n.value, c)}${n.transactions > 0 ? `, ${plural(n.transactions, 'transaction')}` : ''}`;
  return n.members ? `${what} (${n.members.map((m) => m.name).join(', ')})` : what;
}

/** The chart in a sentence, for a screen reader: its figures, and that the
 *  table has every flow. */
function summaryText(flow: CashFlow, caption: string): string {
  const c = flow.currency;
  const { leftOver, deficit: chartDeficit } = chartBalance(flow);
  const into = `${formatMoney(flow.money_in, c)} came in from ${plural(flow.payers.length, 'payer')}`;
  const deficit = chartDeficit > 0 ? ` and ${formatMoney(chartDeficit, c)} came from savings or debt` : '';
  const out = `${formatMoney(flow.money_out, c)} went out to ${plural(flow.groups.length, 'category group')}`;
  const loans = flow.loan_payments.amount > 0 ? `, ${formatMoney(flow.loan_payments.amount, c)} went to loan and debt payments` : '';
  const left = leftOver > 0 ? `, and ${formatMoney(leftOver, c)} was left over` : '';
  return `Cash flow for ${caption}: ${into}${deficit}; ${out}${loans}${left}. The table under the chart lists every flow.`;
}

/** How tall a node must be for its label to take two lines. */
const TWO_LINES = LABEL_LINE * 2 + 2;

/** A label as drawn: its name's lines, the amount after the last of them or on
 *  a line of its own (`below`), and the width kept for it. */
type Label = { name: string[]; amount: string; below: boolean; width: number };
/** The lines a label takes, its amount's own among them. */
const linesOf = (l: Pick<Label, 'name' | 'below'>) => Math.max(1, l.name.length + (l.below ? 1 : 0));

/** How far under a label's middle its first line sits, in ems, for its lines
 *  1.2em apart to be centred there. */
const firstLine = (lines: number) => Math.round(35 - 60 * (lines - 1)) / 100;

/** The room a label keeps for its amount: the widest labelMoney can write in
 *  `currency` here. The same for every node, every amount and whether
 *  amounts are hidden, so the labels are laid out from the names and the
 *  nodes alone. */
function amountRoom(currency: string | null): number {
  return Math.max(...amountSamples(currency).map((s) => textWidth(s, LABEL_SIZE)));
}

/** Whether a chart `width` wide has room for four columns: a label between
 *  two of them (lib/sankey.ts places it a gap from each) fits a name of
 *  MIN_NAME beside `room` for its amount. */
function fitsCategories(width: number, room: number): boolean {
  const { nodeWidth, labelGap } = SANKEY_DEFAULTS;
  const between = (width - nodeWidth) / 3 - nodeWidth - 2 * labelGap;
  return between >= room + textWidth(' ', LABEL_SIZE) + MIN_NAME;
}

/** The layout's options at `width`: today's shape, scaled with the width,
 *  but never less room a label than a phone's. */
function layoutAt(width: number, middleGroups: number) {
  const grow = Math.max(1, width / FALLBACK_WIDTH);
  const dense = middleGroups >= 5;
  return {
    width,
    labelHeight: LABEL_LINE,
    ...(dense ? { gap: Math.round(SANKEY_DEFAULTS.gap * 1.2) } : {}),
    rowHeight: Math.round((dense ? SANKEY_DEFAULTS.rowHeight + 4 : SANKEY_DEFAULTS.rowHeight) * grow),
    minPlotHeight: Math.round(SANKEY_DEFAULTS.minPlotHeight * grow),
  };
}

/** A name whole, on the fewest lines that hold it and `room` for its amount,
 *  the amount under the name when it has no room after it. Null when not even
 *  the room fits. */
function wrapLabel(kind: FlowNode['kind'], name: string, maxWidth: number, room: number): Omit<Label, 'amount'> | null {
  if (room > maxWidth) return null;
  const lines = wrapText(name, maxWidth, LABEL_SIZE, kind === 'payer' ? PAYER_LINES : undefined);
  const widths = lines.map((l) => textWidth(l, LABEL_SIZE));
  const beside = lines.length === 0 ? room : widths[widths.length - 1] + textWidth(' ', LABEL_SIZE) + room;
  const below = beside > maxWidth;
  return { name: lines, below, width: Math.max(...widths, below ? room : beside) };
}

/** A name on one line beside `room` for its amount, taking a node's short
 *  name (a fold's "Other") rather than cutting the long one: whole or cut,
 *  '' for the amount alone, null when not even the room fits. */
function nameBeside(b: SankeyNodeBox, name: string, room: number, short?: string): string | null {
  const one = fitBeside(name, room, b.label!.maxWidth, LABEL_SIZE);
  if (short && one !== name) {
    const brief = fitBeside(short, room, b.label!.maxWidth, LABEL_SIZE);
    if (brief === short) return brief;
  }
  return one;
}

/** A node's label as it is drawn: its name and amount on one line, cut to
 *  fit; or, on a node tall enough whose label sits at its middle, the name on
 *  a line of its own above the amount, when one line would cut it. A node
 *  with a short name (a fold's "Other") takes it rather than be cut. Whether
 *  it is drawn, its lines and its width are worked out beside `room` for the
 *  amount, the same whatever the amount and whether it is hidden; the name
 *  drawn on one line is cut beside the amount drawn. */
function labelOf(b: SankeyNodeBox, name: string, amount: string, room: number, short?: string): Label | null {
  if (!b.label) return null;
  const laid = nameBeside(b, name, room, short);
  const centred = Math.abs(b.label.y - (b.y + b.height / 2)) < 0.5;
  if (centred && b.height >= TWO_LINES && laid !== name && laid !== short) {
    const top = fitText(name, b.label.maxWidth, LABEL_SIZE);
    if (top) return { name: [top], amount, below: true, width: Math.max(textWidth(top, LABEL_SIZE), room) };
  }
  if (laid === null) return null;
  // The amount drawn is never wider than its room, so its name fits beside it.
  const drawn = nameBeside(b, name, Math.min(textWidth(amount, LABEL_SIZE), room), short) ?? laid;
  return { name: drawn ? [drawn] : [], amount, below: false, width: (laid ? textWidth(`${laid} `, LABEL_SIZE) : 0) + room };
}

/** Where a node can be tapped: its bar, widened to a finger, and its label,
 *  each `tall` at least where the chart keeps every node that height. */
function hitBoxes(b: SankeyNodeBox, label: Label | null, tall: number): { x: number; y: number; width: number; height: number }[] {
  const bar = { x: b.x - 6, y: Math.min(b.y, b.y + b.height / 2 - Math.max(tall, 22) / 2), width: b.width + 12, height: Math.max(b.height, tall, 22) };
  if (!b.label || !label) return [bar];
  const x = b.label.anchor === 'start' ? b.label.x - 2 : b.label.x - label.width - 2;
  const height = Math.max(tall, linesOf(label) * LABEL_LINE, 20);
  return [bar, { x, y: b.label.y - height / 2, width: label.width + 4, height }];
}

/** Says, above the Activity list, which node's transactions it is showing,
 *  and puts the month back. Focusable (`focusRef`), so a pick made from the
 *  table by keyboard can move focus here, where the list now is. A node with
 *  no rows now is one no longer in the cash flow (a fold that changed shape, a
 *  category whose transactions all moved): said so, never that a payer's or a
 *  category's transactions are gone. */
export function FlowShown({ pick, count, onClear, focusRef }: { pick: FlowPick; count: number; onClear: () => void; focusRef?: Ref<HTMLDivElement> }) {
  const today = localDate();
  const caption = periodCaption(pickPeriod(pick, today), today);
  return (
    <div className="flow-shown" role="status" ref={focusRef} tabIndex={-1}>
      <span>
        {count === 0
          ? `${pick.label}, ${caption}, is no longer in the cash flow, so nothing is listed.`
          : `${pick.label}, ${caption}, from the cash flow: ${plural(count, 'transaction')}.`}
      </span>
      <button className="secondary" onClick={onClear}>
        Back to the month
      </button>
    </div>
  );
}

export default function CashFlowSankey({
  txns,
  taxonomy,
  currency,
  incomplete = NO_GAPS,
  stopped = NO_STOPPED,
  withoutTransactions = NO_CONNECTIONS_WITHOUT,
  notes = NO_NOTES,
  pick = null,
  onPick,
  period: periodKey = 'this-month',
  month: shownMonth,
}: {
  /** Every row the Activity tab has loaded (lib/activity.ts). */
  txns: readonly FlowRow[];
  taxonomy: Taxonomy;
  /** The currency of the tab's totals (lib/spending.ts totalsCurrency). */
  currency: string | null;
  /** What may leave a month short, as the tab's months say it
   *  (lib/month-coverage.ts), and the connections without transactions. */
  incomplete?: Incomplete[];
  stopped?: Stopped[];
  withoutTransactions?: NoTransactionsView;
  /** What the load couldn't read, as the Activity list says it (a manual
   *  account's rows, SimpleFIN's accounts, the rules, the categories): said
   *  beside the chart first, since each can leave its figures short. */
  notes?: readonly string[];
  /** The node whose transactions the list shows, and how to show another's
   *  (null puts the list back). Without onPick, nothing can be tapped. */
  pick?: FlowPick | null;
  onPick?: (pick: FlowPick | null) => void;
  /** The period shown: its length, and the month it ends with (today's when
   *  left out). The Activity tab's Spending chooses them for every card
   *  there: the bar's month, and the length under it. */
  period?: PeriodKey;
  month?: string;
}) {
  const today = localDate();
  const month = shownMonth ?? today.slice(0, 7);
  const period = useMemo(() => periodEnding(periodKey, month), [periodKey, month]);
  const caption = periodCaption(period, today);
  const ix = useMemo(() => indexTaxonomy(taxonomy), [taxonomy]);
  const flow = useMemo(() => cashFlow(txns, inPeriod(period), currency, ix), [txns, period, currency, ix]);
  const [drawnRef, width] = useDrawnWidth<SVGSVGElement>();
  const room = amountRoom(flow.currency);
  const categories = fitsCategories(width, room);
  const graph = useMemo(() => flowGraph(flow, { categories }), [flow, categories]);
  const middleGroups = useMemo(() => graph.nodes.filter((n) => n.column === 2).length, [graph]);
  const { layout, wrapped } = useMemo(() => {
    const plain = layoutSankey(graph.nodes, graph.links, layoutAt(width, middleGroups));
    // A zoomed out page can measure its 560px as a hair under.
    if (width >= FULL_WIDTH - 1) return { layout: plain, wrapped: null };
    // A label's width comes from the columns alone, so its lines can be worked
    // out first, and the chart laid out again with the height each needs.
    const maxWidth = new Map(plain.nodes.map((b) => [b.id, b.label?.maxWidth ?? 0]));
    const wrapped = new Map(graph.nodes.map((n) => [n.id, wrapLabel(n.kind, n.label, maxWidth.get(n.id) ?? 0, room)]));
    const nodes = graph.nodes.map((n) => {
      const label = n.side === 'none' ? null : wrapped.get(n.id);
      return { ...n, room: label ? Math.max(TAP_HEIGHT, linesOf(label) * LABEL_LINE + 4) : 0 };
    });
    // The bands are no thinner than names on one line would leave them.
    const plainFlow = plain.scale * Math.max(0, ...plain.nodes.map((n) => n.value));
    const flowHeight = Math.min(MAX_FLOW_HEIGHT, Math.max(SANKEY_DEFAULTS.minPlotHeight, plainFlow));
    return { layout: layoutSankey(nodes, graph.links, { width, labelHeight: LABEL_LINE, flowHeight }), wrapped };
  }, [graph, width, middleGroups, room]);
  const said = useMemo(
    () => cashFlowNotes({ flow, period, rows: txns, read: notes, incomplete, stopped, view: withoutTransactions, today, day: (at) => formatInstantDay(at, { sentence: true }) ?? at.slice(0, 10) }),
    [flow, period, txns, notes, incomplete, stopped, withoutTransactions, today]
  );
  const byId = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph]);
  const picked = pick && pick.period === periodKey && (pick.month ?? today.slice(0, 7)) === month ? pick.node : null;
  // What the chart marks for it: the node itself, or, for one from the table
  // the chart folds or leaves to its group, the node that holds it.
  const marked = picked ? drawnNodeOf(flow, graph, picked) : null;

  const choose = (node: string, label: string) => {
    if (!onPick) return;
    onPick(picked === node ? null : { period: periodKey, month, node, label });
  };
  const empty = graph.nodes.length === 0;
  const c = flow.currency;

  return (
    <div className="card">
      <div className="inst-header">
        <div className="inst-name">Cash flow</div>
        <div className="inst-total">{caption}</div>
      </div>
      {empty ? (
        <p className="empty-note">Nothing came in or went out in {caption}, of what the totals count.</p>
      ) : (
        <>
          {/* No In / Out / Net of its own: the strip over the panel says the
              period's (components/MonthFigures.tsx), and the chart's text
              and its table say what came in and went out. */}
          <svg
            ref={drawnRef}
            className={`sankey-svg${marked ? ' sankey-picking' : ''}`}
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            role="img"
            aria-label={spoken(summaryText(flow, caption))}
          >
            {layout.links.map((l) => {
              const lit = marked !== null && (marked === 'total' || l.source === marked || l.target === marked);
              return <path key={`${l.source}>${l.target}`} className={`sankey-link ${linkTone(byId.get(l.source)!, byId.get(l.target)!)}${lit ? ' lit' : ''}`} d={l.path} />;
            })}
            {layout.nodes.map((b) => {
              const n = byId.get(b.id)!;
              const amount = labelMoney(n.value, c);
              const lines = wrapped?.get(b.id);
              const label = wrapped ? (lines ? { ...lines, amount } : null) : labelOf(b, n.label, amount, room, n.short);
              const tappable = !!onPick && n.ids !== null;
              return (
                <g
                  key={b.id}
                  className={`sankey-node ${toneOf(n)}${tappable ? ' tappable' : ''}${marked === b.id ? ' picked' : ''}`}
                  onClick={tappable ? () => choose(n.id, n.label) : undefined}
                >
                  <title>{nodeTitle(n, flow)}</title>
                  {/* At least a pixel, so the thinnest node still shows. */}
                  <rect className="sankey-bar" x={b.x} y={b.y} width={b.width} height={Math.max(b.height, 1)} rx={1} />
                  {b.label && label && (
                    <text className="sankey-label" x={b.label.x} y={b.label.y} dy={linesOf(label) === 1 ? '0.35em' : undefined} textAnchor={b.label.anchor}>
                      {linesOf(label) === 1 ? (
                        <>
                          {label.name.length > 0 && <tspan className="sankey-name">{label.name[0]} </tspan>}
                          <tspan className="sankey-amount">{label.amount}</tspan>
                        </>
                      ) : (
                        <>
                          {/* Its lines 1.2em apart, centred on the node. */}
                          {label.name.map((line, i) => (
                            <tspan key={i} className="sankey-name" x={b.label!.x} dy={i === 0 ? `${firstLine(linesOf(label))}em` : '1.2em'}>
                              {line}
                              {!label.below && i === label.name.length - 1 ? ' ' : ''}
                            </tspan>
                          ))}
                          <tspan className="sankey-amount" x={label.below ? b.label.x : undefined} dy={label.below ? '1.2em' : undefined}>
                            {label.amount}
                          </tspan>
                        </>
                      )}
                    </text>
                  )}
                  {tappable && hitBoxes(b, label, wrapped ? TAP_HEIGHT : 0).map((h, i) => <rect key={i} className="sankey-hit" {...h} />)}
                </g>
              );
            })}
          </svg>

          {(() => {
            const { leftOver, deficit } = chartBalance(flow);
            return (
              <div className="chart-legend">
                <span className="chart-legend-item">
                  <span className="chart-legend-dot" style={{ background: 'var(--up)' }} />
                  In{leftOver > 0 ? ', left over' : ''}
                </span>
                <span className="chart-legend-item">
                  <span className="chart-legend-dot" style={{ background: 'var(--data)' }} />
                  Spending
                </span>
                {flow.loan_payments.amount > 0 && (
                  <span className="chart-legend-item">
                    <span className="chart-legend-dot" style={{ background: 'var(--tag-blue)' }} />
                    Loan &amp; debt payments
                  </span>
                )}
                {deficit > 0 && (
                  <span className="chart-legend-item">
                    <span className="chart-legend-dot" style={{ background: 'var(--down)' }} />
                    From savings or debt
                  </span>
                )}
              </div>
            );
          })()}
          {onPick && (
            <p className="chart-note">
              {categories ? 'Tap a payer, a group or a category to list its transactions.' : "Tap a payer or a group to list its transactions, or a category in the table."}
            </p>
          )}
        </>
      )}

      {said.counted.length > 0 && <div className="chart-note">{said.counted.join(' ')}</div>}
      {said.gaps.map((n) => (
        <div className="stale-note" key={n}>
          {n}
        </div>
      ))}

      {!empty && <FlowTable flow={flow} caption={caption} categories={categories} onShow={onPick ? choose : undefined} />}
    </div>
  );
}

/** The chart's text alternative: every flow, with its amount and how many
 *  transactions it sums, folds and all spelled out, and the categories of a
 *  chart drawn without them (`categories` false). */
function FlowTable({ flow, caption, categories, onShow }: { flow: CashFlow; caption: string; categories: boolean; onShow?: (node: string, label: string) => void }) {
  const c = flow.currency;
  const { leftOver, deficit } = chartBalance(flow);
  /** A flow's name: a button that lists its transactions, where it can. */
  const name = (node: string, label: string) =>
    onShow ? (
      <button type="button" className="cash-flow-show" onClick={() => onShow(node, label)}>
        {label}
        <span className="visually-hidden">: list its transactions</span>
      </button>
    ) : (
      label
    );
  return (
    <details className="cash-flow-table">
      <summary>Show as a table</summary>
      <table>
        <caption className="visually-hidden">Cash flow for {caption}</caption>
        <thead>
          <tr>
            <th scope="col">Flow</th>
            <th scope="col" className="num">
              Amount
            </th>
            <th scope="col" className="num">
              Transactions
            </th>
          </tr>
        </thead>
        <tbody>
          <tr className="cash-flow-section">
            <th scope="rowgroup" colSpan={3}>
              Money in, by who paid it
            </th>
          </tr>
          {flow.payers.map((p) => (
            <tr key={p.key}>
              <td>
                {name(`payer:${p.key}`, payerLabel(p))}
                {p.refund && <span className="cash-flow-tag"> refund</span>}
              </td>
              <td className="num"><Masked>{formatMoney(p.amount, c)}</Masked></td>
              <td className="num">{p.transactions}</td>
            </tr>
          ))}
          <tr className="cash-flow-total">
            <td>Money in</td>
            <td className="num"><Masked>{formatMoney(flow.money_in, c)}</Masked></td>
            <td className="num">{flow.money_in_transactions}</td>
          </tr>
          {deficit > 0 && (
            <tr>
              <td>From savings or debt, beyond what came in</td>
              <td className="num"><Masked>{formatMoney(deficit, c)}</Masked></td>
              <td className="num" />
            </tr>
          )}
        </tbody>
        <tbody>
          <tr className="cash-flow-section">
            <th scope="rowgroup" colSpan={3}>
              Money out, by group and category
            </th>
          </tr>
          {flow.groups.map((g) => (
            <Fragment key={g.id}>
              <tr>
                <td>{name(`group:${g.id}`, g.name)}</td>
                <td className="num"><Masked>{formatMoney(g.amount, c)}</Masked></td>
                <td className="num">{g.transactions}</td>
              </tr>
              {g.categories.map((cat) => {
                const label = displayName(cat.name);
                return (
                  <tr key={cat.id} className="cash-flow-child">
                    <td>{name(`category:${cat.id}`, label)}</td>
                    <td className="num"><Masked>{formatMoney(cat.amount, c)}</Masked></td>
                    <td className="num">{cat.transactions}</td>
                  </tr>
                );
              })}
            </Fragment>
          ))}
          <tr className="cash-flow-total">
            <td>Money out</td>
            <td className="num"><Masked>{formatMoney(flow.money_out, c)}</Masked></td>
            <td className="num">{flow.money_out_transactions}</td>
          </tr>
          {flow.loan_payments.amount > 0 && (
            <tr>
              <td>{name('loan-payments', 'Loan & debt payments')}</td>
              <td className="num"><Masked>{formatMoney(flow.loan_payments.amount, c)}</Masked></td>
              <td className="num">{flow.loan_payments.transactions}</td>
            </tr>
          )}
          {leftOver > 0 && (
            <tr>
              <td>Left over, of what came in</td>
              <td className="num"><Masked>{formatMoney(leftOver, c)}</Masked></td>
              <td className="num" />
            </tr>
          )}
        </tbody>
      </table>
      <p className="chart-note">
        {categories ? (
          <>
            The chart draws payers and categories under {Math.round(MIN_SHARE * 100)}% of the flow together, as Other income and Other in their group, and
            a group under it without its categories; this table lists each one.
          </>
        ) : (
          <>
            The chart draws payers under {Math.round(MIN_SHARE * 100)}% of the flow together, as Other income, and, on a screen this narrow, the groups
            without their categories; this table lists each one.
          </>
        )}
      </p>
    </details>
  );
}
