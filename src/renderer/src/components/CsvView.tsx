// CSV and TSV as a table (issue 2089, DESIGN §5.37).
//
// Drawn from an index of the file's text (`lib/csv-index`): a cell is text and
// nothing else, so nothing in one is worked out, opened or clicked through to.
// Only the rows and columns in view are on the page.
//
// The first row is the header. Nothing in a CSV says whether it has one; the
// number beside every row is its line in the file, so a table without a header
// still reads true.
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { EditorViewContext } from '../extensibility/contributions';
import { cellAt, cellText, indexCsv, type CsvIndex } from '../lib/csv-index';
import { searchCsv, type CellPlace } from '../lib/csv-find';
import { extensionOf } from '../lib/document-kind';
import { runSliced } from '../lib/sliced-work';
import { useDataFind } from '../lib/use-data-find';
import { useViewPane } from '../lib/use-view-pane';
import { DataText } from './DataText';

/** `.csv-row`'s height, which the stylesheet has too; the header is one as well. */
const ROW = 22;
const SPARE = 10;
/** The column of line numbers. */
const GUTTER = 56;
/** The most columns drawn. A row can have two million. */
export const MAX_COLUMNS = 10_000;

const MIN_WIDTH = 32;
const AUTO_WIDTH = { least: 48, most: 320 };
/** Double-clicking a column's edge may go further than it starts with. */
const FIT_WIDTH = { least: MIN_WIDTH, most: 1_200 };
const WIDTH_STEP = 16;
/** One character of the table's type, and the space around a cell's text. */
const CHARACTER = 7.25;
const CELL_SPACE = 18;
/** How many rows a column's width is taken from. */
const AUTO_ROWS = 50;
const FIT_ROWS = 1_000;
/** The most of a cell put in the table: more than its widest column shows. */
const MAX_IN_CELL = 300;
/** The most of a picked cell the strip under the table shows. */
const MAX_DETAIL = 20_000;

interface Memory {
  readonly index: CsvIndex;
  readonly widths: readonly number[];
  readonly active: CellPlace | null;
  readonly top: number;
  readonly left: number;
}

const between = (n: number, least: number, most: number): number => Math.max(least, Math.min(most, n));

function widthOf(index: CsvIndex, column: number, rows: number, limits: { least: number; most: number }): number {
  let longest = 0;
  for (let r = 0; r < Math.min(rows, index.rows); r += 1) {
    const cell = cellAt(index, r, column);
    if (cell >= 0) longest = Math.max(longest, index.end[cell] - index.start[cell]);
  }
  return between(Math.ceil(longest * CHARACTER) + CELL_SPACE, limits.least, limits.most);
}

export function CsvView(props: { ctx: EditorViewContext }): React.JSX.Element {
  const { t } = useTranslation();
  const { ctx } = props;
  const { text, truncated, memory, setStatus } = ctx;
  /** the text stops where the file does not */
  const cut = truncated || ctx.unfinished;
  const id = React.useId();
  const tabs = extensionOf(ctx.path) !== 'csv';

  // --- the table ------------------------------------------------------------
  const kept = memory.value as Memory | undefined;
  const [index, setIndex] = React.useState<CsvIndex | null>(() =>
    kept?.index.text === text && kept.index.cut === cut ? kept.index : null
  );
  /** as chosen, or as first seen: a file written again does not move its columns */
  const [widths, setWidths] = React.useState<readonly number[]>(kept?.widths ?? []);
  const [picked, setPicked] = React.useState<CellPlace | null>(kept?.active ?? null);
  const indexNow = React.useRef(index);
  indexNow.current = index;
  React.useLayoutEffect(() => {
    if (indexNow.current?.text === text && indexNow.current.cut === cut) return;
    return runSliced(indexCsv(text, cut, tabs), (next) => {
      setIndex(next);
      const columns = Math.min(next.columns, MAX_COLUMNS);
      setWidths((was) =>
        was.length >= columns
          ? was
          : [
              ...was,
              ...Array.from({ length: columns - was.length }, (_, i) =>
                widthOf(next, was.length + i, AUTO_ROWS, AUTO_WIDTH)
              ),
            ]
      );
    });
  }, [text, cut, tabs]);

  const rows = index?.rows ?? 0;
  const columns = index ? Math.min(index.columns, MAX_COLUMNS, widths.length) : 0;
  /** where each column starts, and where the last one ends */
  const edges = React.useMemo(() => {
    const out = new Float64Array(columns + 1);
    for (let c = 0; c < columns; c += 1) out[c + 1] = out[c] + widths[c];
    return out;
  }, [columns, widths]);
  // the file may have fewer rows than when it was picked
  const active = picked && picked.row < rows && picked.column < columns ? picked : null;

  // --- the cells in view ----------------------------------------------------
  const shown = rows > 0;
  const box = React.useRef<HTMLDivElement | null>(null);
  const { pane, onScroll } = useViewPane(box, ctx.path, ctx.moved, shown);
  const [at, setAt] = React.useState({ top: kept?.top ?? 0, left: kept?.left ?? 0 });
  const height = pane.height || 600; // not measured yet, or never (jsdom)
  const width = pane.width || 1000;
  // rows under the header, which is row 0
  const first = 1 + Math.max(0, Math.floor(at.top / ROW) - SPARE);
  const last = Math.min(rows, 1 + Math.ceil((at.top + height) / ROW) + SPARE);
  let firstColumn = 0;
  while (firstColumn < columns - 1 && edges[firstColumn + 1] < at.left) firstColumn += 1;
  let lastColumn = firstColumn;
  while (lastColumn < columns && edges[lastColumn] < at.left + width) lastColumn += 1;

  // back from Source, where it was left
  React.useLayoutEffect(() => {
    const was = memory.value as Memory | undefined;
    if (!shown || !box.current || !was) return;
    box.current.scrollTop = was.top;
    box.current.scrollLeft = was.left;
  }, [shown, memory]);
  React.useEffect(() => {
    if (index) memory.value = { index, widths, active: picked, top: at.top, left: at.left } satisfies Memory;
  }, [index, widths, picked, at, memory]);

  const edgesNow = React.useRef(edges);
  edgesNow.current = edges;
  /** Pick a cell and bring it into view. */
  const goTo = React.useCallback((place: CellPlace): void => {
    setPicked(place);
    const el = box.current;
    const now = edgesNow.current;
    if (!el || place.column >= now.length - 1) return;
    if (place.row > 0) {
      const top = (place.row - 1) * ROW;
      if (top < el.scrollTop) el.scrollTop = top;
      else if (top + 2 * ROW > el.scrollTop + el.clientHeight) el.scrollTop = top + 2 * ROW - el.clientHeight;
    }
    const [from, to] = [now[place.column], now[place.column + 1]];
    const room = el.clientWidth - GUTTER;
    if (from < el.scrollLeft || to - from > room) el.scrollLeft = from;
    else if (to > el.scrollLeft + room) el.scrollLeft = to - room;
  }, []);
  const resize = (column: number, to: number): void =>
    setWidths((was) => was.map((w, c) => (c === column ? between(Math.round(to), MIN_WIDTH, FIT_WIDTH.most) : w)));

  // --- find -----------------------------------------------------------------
  const term = useDataFind({
    setFind: ctx.setFind,
    source: shown ? index : null,
    search: searchCsv,
    reveal: goTo,
  });

  // --- what the status bar says ---------------------------------------------
  const separator = index?.separator ?? '';
  const wide = index?.columns ?? 0;
  React.useEffect(() => {
    if (!shown) return;
    const known: Record<string, string> = { ',': 'comma', ';': 'semicolon', '\t': 'tab', '|': 'pipe' };
    const count = rows - 1;
    setStatus([
      { id: 'rows', text: t(truncated ? 'document.table.firstRows' : 'document.table.rows', { count }) },
      { id: 'columns', text: t('document.table.columns', { count: wide }) },
      { id: 'separator', text: t(`document.table.separator.${known[separator] ?? 'other'}`, { separator }) },
    ]);
    return () => setStatus([]);
  }, [shown, rows, wide, separator, truncated, setStatus, t]);

  // --- drawing --------------------------------------------------------------
  if (!index || rows === 0) {
    return (
      <div className="doc-body-message" role="status" data-testid={index ? 'data-empty' : undefined}>
        {t(index ? 'document.table.empty' : 'document.loading')}
      </div>
    );
  }

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.altKey || e.metaKey) return;
    const from = active ?? { row: 0, column: 0 };
    const page = Math.max(1, Math.floor(height / ROW) - 2);
    const move = (row: number, column: number): void =>
      goTo({ row: between(row, 0, rows - 1), column: between(column, 0, columns - 1) });
    if (e.shiftKey) {
      if (!active || e.ctrlKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      resize(active.column, widths[active.column] + (e.key === 'ArrowRight' ? WIDTH_STEP : -WIDTH_STEP));
    } else if (e.ctrlKey) {
      if (e.key === 'Home') move(0, 0);
      else if (e.key === 'End') move(rows - 1, columns - 1);
      else return;
    } else if (!active && e.key.startsWith('Arrow')) move(0, 0);
    else if (e.key === 'ArrowDown') move(from.row + 1, from.column);
    else if (e.key === 'ArrowUp') move(from.row - 1, from.column);
    else if (e.key === 'ArrowRight') move(from.row, from.column + 1);
    else if (e.key === 'ArrowLeft') move(from.row, from.column - 1);
    else if (e.key === 'PageDown') move(from.row + page, from.column);
    else if (e.key === 'PageUp') move(from.row - page, from.column);
    else if (e.key === 'Home') move(from.row, 0);
    else if (e.key === 'End') move(from.row, columns - 1);
    else return;
    e.preventDefault();
  };

  const oneLine = (s: string): string => s.replace(/\r\n|\n|\r/g, t('document.table.icon.lineBreak'));
  const cellId = (row: number, column: number): string => `${id}-${row}-${column}`;
  const drawRow = (row: number): React.JSX.Element => (
    <div
      key={row}
      role="row"
      aria-rowindex={row + 1}
      className={row === 0 ? 'csv-row csv-head' : 'csv-row'}
      data-testid={row === 0 ? 'csv-head' : 'csv-row'}
    >
      <span className="csv-line" aria-hidden style={{ inlineSize: GUTTER }}>
        {index.line[row]}
      </span>
      <span role="none" style={{ flex: 'none', inlineSize: edges[firstColumn] }} />
      {Array.from({ length: lastColumn - firstColumn }, (_, i) => {
        const column = firstColumn + i;
        const cell = cellAt(index, row, column);
        const said = cell < 0 ? '' : oneLine(cellText(index, cell).slice(0, MAX_IN_CELL));
        const isActive = active?.row === row && active.column === column;
        return (
          <span
            key={column}
            id={cellId(row, column)}
            role={row === 0 ? 'columnheader' : 'gridcell'}
            aria-colindex={column + 1}
            aria-selected={isActive}
            aria-label={cell < 0 ? t('document.table.noCell') : undefined}
            className="csv-cell"
            data-missing={cell < 0 || undefined}
            style={{ inlineSize: widths[column] }}
            onClick={() => setPicked({ row, column })}
          >
            <DataText text={said} term={term} />
            {row === 0 ? (
              <ColumnEdge
                title={t('document.table.resize')}
                width={widths[column]}
                onResize={(to) => resize(column, to)}
                onFit={() => resize(column, widthOf(index, column, FIT_ROWS, FIT_WIDTH))}
              />
            ) : null}
          </span>
        );
      })}
    </div>
  );

  const activeDrawn =
    active !== null &&
    (active.row === 0 || (active.row >= first && active.row < last)) &&
    active.column >= firstColumn &&
    active.column < lastColumn;
  const activeCell = active ? cellAt(index, active.row, active.column) : -1;
  const heading = active ? cellAt(index, 0, active.column) : -1;
  const detail = activeCell < 0 ? '' : cellText(index, activeCell);
  return (
    <div className="rich-view" data-testid="csv-view">
      {index.openQuote > 0 ? (
        <div className="data-notice" role="status" data-testid="csv-open-quote">
          <span>{t(`document.table.${index.cut ? 'openQuoteCut' : 'openQuote'}`, { line: index.openQuote })}</span>
        </div>
      ) : null}
      {index.columns > MAX_COLUMNS ? (
        <div className="data-notice" role="status" data-testid="csv-more-columns">
          <span>{t('document.table.moreColumns', { count: MAX_COLUMNS })}</span>
        </div>
      ) : null}
      <div
        ref={box}
        className="data-scroll csv-grid"
        data-testid="csv-grid"
        role="grid"
        aria-readonly
        aria-label={t('document.table.label')}
        aria-rowcount={truncated ? -1 : rows}
        aria-colcount={index.columns}
        aria-activedescendant={activeDrawn ? cellId(active.row, active.column) : undefined}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onScroll={(e) => {
          onScroll();
          const { clientHeight, scrollTop, scrollLeft } = e.currentTarget;
          if (clientHeight > 0) setAt({ top: scrollTop, left: scrollLeft });
        }}
      >
        <div className="data-sheet" role="none" style={{ blockSize: rows * ROW, inlineSize: GUTTER + edges[columns] }}>
          {drawRow(0)}
          <div className="csv-window" role="none" style={{ insetBlockStart: first * ROW }}>
            {Array.from({ length: Math.max(0, last - first) }, (_, i) => drawRow(first + i))}
          </div>
        </div>
      </div>
      {/* always there, so that picking a cell moves nothing */}
      {active ? (
        <div className="csv-detail" data-testid="csv-detail">
          <div className="csv-detail-place">
            {t('document.table.place', {
              column: heading >= 0 ? oneLine(cellText(index, heading).slice(0, 100)) : active.column + 1,
              line: index.line[active.row],
            })}
          </div>
          <div className="csv-detail-text">
            {activeCell < 0 ? (
              t('document.table.noCell')
            ) : (
              <DataText text={detail} term={term} most={MAX_DETAIL} />
            )}
            {detail.length > MAX_DETAIL ? (
              <span className="json-count">{t('document.data.moreCharacters', { count: detail.length - MAX_DETAIL })}</span>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="csv-detail csv-detail-place">{t('document.table.pickHint')}</div>
      )}
    </div>
  );
}

/** A column header's right-hand edge: drag it, or double-click it to fit. */
function ColumnEdge(props: {
  title: string;
  width: number;
  onResize: (to: number) => void;
  onFit: () => void;
}): React.JSX.Element {
  const drag = React.useRef<{ x: number; width: number } | null>(null);
  return (
    <span
      className="csv-edge"
      data-testid="csv-edge"
      // the keyboard has Shift with the arrows, on the table itself
      aria-hidden
      title={props.title}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={props.onFit}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        drag.current = { x: e.clientX, width: props.width };
      }}
      onPointerMove={(e) => {
        if (drag.current) props.onResize(drag.current.width + e.clientX - drag.current.x);
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
    />
  );
}
