// The Search view's results: files, and the matching lines under each (issue 2094,
// §5.37). Draws what `lib/file-search.ts` holds and says which row was opened.
//
// ONLY THE ROWS ON SCREEN ARE DRAWN. Five thousand lines are the most there can be,
// and every row is one height, so which ones those are is a division.
//
// ROWS ARRIVE ABOVE THE ONES YOU ARE READING, because files are found in no order
// and shown by path. Once the list has been scrolled, the row at its top stays where
// it is and the new ones go in above it.
//
// ONE TAB STOP. The list has the keyboard and names the row it is on
// (`aria-activedescendant`), so a row that is scrolled away cannot take it along.
//
// Text out of a file is only ever drawn as text.
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { FileSearchHit } from '../../../shared/ipc/file-search';
import { foldFile, goToRow, keepSearchScroll, searchScroll, type SearchRow } from '../lib/file-search';
import { FileSymbol } from './FileSymbol';

export const ROW_HEIGHT = 22;
/** rows drawn past each edge, so a quick scroll does not show a gap */
const SPARE = 8;
/** what a list is taken to be before it has been measured, and in jsdom */
const UNMEASURED = 600;

export function SearchResults(props: {
  rows: readonly SearchRow[];
  /** key of the row the keyboard is on */
  at: string | null;
  folded: ReadonlySet<string>;
  /** more than one session was searched: say whose each file is */
  many: boolean;
  /** keys of files with unsaved text */
  unsaved: ReadonlySet<string>;
  onOpen: (row: SearchRow & { kind: 'hit' }, how: { side: boolean; focus: boolean }) => void;
  /** Escape, and up from the first row */
  onLeave: () => void;
  listRef: React.RefObject<HTMLDivElement | null>;
  mac: boolean;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { rows, listRef } = props;
  const id = React.useId();
  const [top, setTop] = React.useState(searchScroll);
  const [height, setHeight] = React.useState(UNMEASURED);
  const index = props.at === null ? -1 : rows.findIndex((r) => r.key === props.at);

  React.useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = searchScroll();
    const measure = (): void => setHeight(el.clientHeight || UNMEASURED);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [listRef]);

  const before = React.useRef(rows);
  React.useLayoutEffect(() => {
    const was = before.current;
    before.current = rows;
    const el = listRef.current;
    if (!el || was === rows || el.scrollTop === 0) return;
    const first = Math.floor(el.scrollTop / ROW_HEIGHT);
    const key = was[first]?.key;
    const now = key === undefined ? -1 : rows.findIndex((r) => r.key === key);
    if (now === -1 || now === first) return;
    el.scrollTop += (now - first) * ROW_HEIGHT;
    // before it is painted, not a frame later with the event
    setTop(el.scrollTop);
  }, [rows, listRef]);

  const show = (i: number): void => {
    const el = listRef.current;
    if (!el) return;
    const y = i * ROW_HEIGHT;
    if (y < el.scrollTop) el.scrollTop = y;
    else if (y + ROW_HEIGHT > el.scrollTop + el.clientHeight) el.scrollTop = y + ROW_HEIGHT - el.clientHeight;
  };
  const go = (i: number): void => {
    if (rows.length === 0) return;
    const to = Math.max(0, Math.min(rows.length - 1, i));
    goToRow(rows[to].key);
    show(to);
  };

  const onKeyDown = (e: React.KeyboardEvent): void => {
    const row = rows[index];
    const page = Math.max(1, Math.floor((listRef.current?.clientHeight || UNMEASURED) / ROW_HEIGHT) - 1);
    const mod = props.mac ? e.metaKey : e.ctrlKey;
    if (e.key === 'ArrowDown') go(index + 1);
    else if (e.key === 'ArrowUp') {
      if (index <= 0) props.onLeave();
      else go(index - 1);
    } else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(rows.length - 1);
    else if (e.key === 'PageDown') go(index + page);
    else if (e.key === 'PageUp') go(index - page);
    else if (e.key === 'Escape') props.onLeave();
    else if (e.key === 'ArrowLeft' && row) {
      if (row.kind === 'hit') go(rows.findIndex((r) => r.key === row.file.key));
      else foldFile(row.key, true);
    } else if (e.key === 'ArrowRight' && row?.kind === 'file') {
      if (props.folded.has(row.key)) foldFile(row.key, false);
      else go(index + 1);
    } else if ((e.key === 'Enter' || e.key === ' ') && row) {
      if (row.kind === 'file') foldFile(row.key, !props.folded.has(row.key));
      // Enter goes to the file; Space shows it and stays here
      else props.onOpen(row, { side: mod, focus: e.key === 'Enter' });
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  // The list can have become shorter than where it was scrolled to: a file folded
  // from the keyboard. The browser puts that right, but only after this is drawn.
  const from = Math.min(top, Math.max(0, rows.length * ROW_HEIGHT - height));
  const first = Math.max(0, Math.floor(from / ROW_HEIGHT) - SPARE);
  const last = Math.min(rows.length, Math.ceil((from + height) / ROW_HEIGHT) + SPARE);
  const fileCount = rows.reduce((n, r) => n + (r.kind === 'file' ? 1 : 0), 0);
  let fileNo = 0;
  for (let i = 0; i < first; i += 1) if (rows[i].kind === 'file') fileNo += 1;

  return (
    <div
      ref={listRef}
      role="tree"
      tabIndex={0}
      aria-label={t('search.results')}
      aria-activedescendant={index >= first && index < last ? `${id}${index}` : undefined}
      data-testid="search-results"
      className="search-results"
      onKeyDown={onKeyDown}
      onFocus={() => {
        // the first row on show, without a scroll: a press on a row also lands here,
        // and the row must not move from under it
        const at = Math.ceil((listRef.current?.scrollTop ?? 0) / ROW_HEIGHT);
        if (index === -1 && rows.length > 0) goToRow(rows[Math.min(at, rows.length - 1)].key);
      }}
      onScroll={(e) => {
        keepSearchScroll(e.currentTarget.scrollTop);
        setTop(e.currentTarget.scrollTop);
      }}
      style={{ flex: '1 1 auto', minBlockSize: 0, overflow: 'hidden auto' }}
    >
      <div role="none" style={{ position: 'relative', blockSize: rows.length * ROW_HEIGHT }}>
        {rows.slice(first, last).map((row, n) => {
          const i = first + n;
          if (row.kind === 'file') fileNo += 1;
          const isFile = row.kind === 'file';
          return (
            <div
              key={row.key}
              id={`${id}${i}`}
              role="treeitem"
              aria-level={isFile ? 1 : 2}
              aria-expanded={isFile ? !props.folded.has(row.key) : undefined}
              aria-selected={i === index}
              aria-setsize={isFile ? fileCount : row.file.hits.length}
              aria-posinset={isFile ? fileNo : row.nth}
              className="search-row"
              data-testid={isFile ? 'search-file' : 'search-hit'}
              data-path={row.file.path}
              data-line={isFile ? undefined : row.hit.line}
              title={isFile ? row.file.path : `${t('search.hitTitle', { path: row.file.path, line: row.hit.line })}\n${row.hit.text}`}
              onClick={(e) => {
                goToRow(row.key);
                if (row.kind === 'file') foldFile(row.key, !props.folded.has(row.key));
                else props.onOpen(row, { side: props.mac ? e.metaKey : e.ctrlKey, focus: false });
              }}
              style={{ insetBlockStart: i * ROW_HEIGHT, blockSize: ROW_HEIGHT }}
            >
              {row.kind === 'file' ? (
                <FileRow row={row} folded={props.folded.has(row.key)} many={props.many} unsaved={props.unsaved.has(row.key)} />
              ) : (
                <HitRow hit={row.hit} />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const CLOSED = '▸';
const OPEN = '▾';
const ELLIPSIS = '…';

function FileRow(props: {
  row: SearchRow;
  folded: boolean;
  many: boolean;
  unsaved: boolean;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { file } = props.row;
  return (
    <>
      <span aria-hidden className="search-arrow">
        {props.folded ? CLOSED : OPEN}
      </span>
      <FileSymbol name={file.name} />
      <span className="search-name">{file.name}</span>
      {props.unsaved && (
        <span className="search-unsaved" data-testid="search-unsaved" title={t('search.unsavedHint')}>
          {t('search.unsaved')}
        </span>
      )}
      <span className="search-dir">
        {props.many && (
          <>
            <span aria-hidden className="search-session" style={{ background: file.of.accent ?? 'var(--faint)' }} />
            {file.of.title}
            {file.dir && ' / '}
          </>
        )}
        {file.dir}
      </span>
      <span className="search-count" aria-label={t('search.lines', { n: file.hits.length })}>
        {file.hits.length}
      </span>
    </>
  );
}

function HitRow(props: { hit: FileSearchHit }): React.JSX.Element {
  const { hit } = props;
  const parts: React.ReactNode[] = [];
  let done = 0;
  for (const [from, to] of hit.ranges) {
    if (from > done) parts.push(hit.text.slice(done, from));
    parts.push(
      <mark key={from} data-search-match>
        {hit.text.slice(from, to)}
      </mark>
    );
    done = to;
  }
  parts.push(hit.text.slice(done));
  return (
    <>
      <span className="search-line">{hit.line}</span>
      <span className="search-text" data-testid="search-text">
        {hit.cutBefore && ELLIPSIS}
        {parts}
        {hit.cutAfter && ELLIPSIS}
      </span>
    </>
  );
}
