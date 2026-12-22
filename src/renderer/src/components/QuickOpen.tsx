// Go to file (issue 2093, §5.37): type part of a name, press Enter.
//
// The command palette's shape and its keyboard manners, over a session's files.
// What matches is `lib/quick-open-match`, where the names come from is
// `lib/file-lists`, and which folder is `lib/quick-open`: this draws them.
import React from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { getFileList, readFileList, subscribeFileLists } from '../lib/file-lists';
import { useModalLayer } from '../lib/modal-layer';
import { FileSymbol } from './FileSymbol';
import { openDocument } from '../lib/document-open';
import { parseFileQuery, rankFiles, type FileHit } from '../lib/quick-open-match';
import {
  closeQuickOpen,
  quickOpenCameFrom,
  quickOpenTarget,
  subscribeQuickOpen,
  type QuickOpenTarget,
} from '../lib/quick-open';
import { recentUnder } from '../lib/recent-files';
import { formatBinding, type Platform } from '../lib/commands';

/** More rows than anybody reads; typing one more letter is the way to the rest. */
const MAX_ROWS = 100;

/** In the folder's own spelling, so it is the same tab the Explorer would open. */
function absolute(root: string, path: string): string {
  const windows = root.includes('\\') && !root.includes('/');
  const sep = windows ? '\\' : '/';
  return `${root.endsWith(sep) ? root.slice(0, -1) : root}${sep}${windows ? path.replaceAll('/', sep) : path}`;
}

export function QuickOpen(props: { platform: Platform }): React.JSX.Element | null {
  const target = React.useSyncExternalStore(subscribeQuickOpen, quickOpenTarget);
  // keyed, so a different folder starts with an empty box
  return target && <Finder key={target.folder} target={target} platform={props.platform} />;
}

function Finder(props: { target: QuickOpenTarget; platform: Platform }): React.JSX.Element {
  const { t } = useTranslation();
  const { folder, cardId, title } = props.target;
  // only the top modal is modal (#1020, `lib/modal-layer`)
  const { top, lift } = useModalLayer(true);
  const id = React.useId();
  const [text, setText] = React.useState('');
  const [picked, setPicked] = React.useState<string | null>(null);
  const input = React.useRef<HTMLInputElement | null>(null);
  const row = React.useRef<HTMLDivElement | null>(null);
  const returnFocusTo = React.useRef<HTMLElement | null>(null);

  const state = React.useSyncExternalStore(subscribeFileLists, () => getFileList(folder));
  const { list } = state;
  // read again every time it opens; what was read last time is on screen meanwhile
  React.useEffect(() => {
    void readFileList(folder);
  }, [folder]);

  // a LAYOUT effect: focused in the commit that shows it (#1171, `lib/modal-dismiss.ts`)
  React.useLayoutEffect(() => {
    returnFocusTo.current = quickOpenCameFrom() ?? (document.activeElement as HTMLElement | null);
    input.current?.focus();
  }, []);

  const query = React.useMemo(() => parseFileQuery(text, list?.root ?? folder), [text, list, folder]);
  const recent = React.useMemo(() => (list ? recentUnder(list.root, list.files) : []), [list]);
  const { hits, total } = React.useMemo(
    () => (list ? rankFiles(list.files, query.text, recent, MAX_ROWS) : { hits: [], total: 0 }),
    [list, query.text, recent]
  );
  // by PATH, so a fresh list arriving under the cursor does not move the choice
  const at = Math.max(0, picked === null ? 0 : hits.findIndex((h) => h.path === picked));
  React.useEffect(() => {
    row.current?.scrollIntoView({ block: 'nearest' });
  }, [at, hits]);

  const close = (): void => {
    closeQuickOpen();
    const back = returnFocusTo.current;
    requestAnimationFrame(() => back?.focus?.());
  };
  const open = (hit: FileHit | undefined, side: boolean): void => {
    if (!hit || !list) return;
    // The keyboard is not handed back: it goes to the file. Off the page BEFORE
    // the open, because a file already open takes the keyboard during it, and
    // takes it only from nobody.
    flushSync(closeQuickOpen);
    openDocument(absolute(list.root, hit.path), cardId, {
      line: query.line,
      column: query.column,
      side,
      focus: true,
    });
  };
  const move = (by: number): void => {
    if (hits.length > 0) setPicked(hits[(at + by + hits.length) % hits.length].path);
  };

  const onKeyDown = (e: React.KeyboardEvent): void => {
    // the finder owns its keys while open, as the palette does
    e.stopPropagation();
    const mod = props.platform === 'darwin' ? e.metaKey : e.ctrlKey;
    if (e.key === 'Escape' || (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'p')) close();
    else if (e.key === 'ArrowDown') move(1);
    else if (e.key === 'ArrowUp') move(-1);
    else if (e.key === 'Enter' && !e.nativeEvent.isComposing) open(hits[at], mod);
    else return;
    e.preventDefault();
  };

  const notes: string[] = [];
  if (state.refused) notes.push(t(list ? 'quickOpen.stale' : 'quickOpen.unreadable'));
  if (list?.cut === 'count') notes.push(t('quickOpen.cutCount', { n: list.files.length }));
  if (list?.cut === 'time') notes.push(t('quickOpen.cutTime', { n: list.files.length }));
  const counted = !list
    ? state.reading
      ? t('quickOpen.reading')
      : ''
    : total > hits.length
      ? t('quickOpen.best', { shown: hits.length, total })
      : t('quickOpen.found', { total });

  return (
    <div
      onMouseDown={close} // click-away
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 50 + lift,
        background: 'var(--scrim)',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'flex-start',
        paddingBlockStart: '12vh',
      }}
    >
      <div
        role="dialog"
        aria-modal={top ? 'true' : undefined}
        inert={!top}
        aria-label={t('quickOpen.label')}
        data-testid="quick-open"
        data-folder={folder}
        onMouseDown={(e) => {
          e.stopPropagation();
          // the keys hang off this subtree: a click on a row must not blur the box
          if (e.target !== input.current) e.preventDefault();
        }}
        onKeyDown={onKeyDown}
        style={{
          inlineSize: 'min(620px, 90vw)',
          maxBlockSize: '60vh',
          display: 'flex',
          flexDirection: 'column',
          background: 'var(--panel)',
          border: '1px solid var(--border)',
          borderRadius: 10,
          boxShadow: 'var(--tab-lift)',
          overflow: 'hidden',
          fontFamily: 'var(--font-ui)',
        }}
      >
        <input
          ref={input}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setPicked(null); // a new question starts at its best answer
          }}
          placeholder={t('quickOpen.placeholder', { title })}
          aria-label={t('quickOpen.placeholder', { title })}
          role="combobox"
          aria-expanded
          aria-controls={`${id}rows`}
          aria-activedescendant={hits[at] ? `${id}row-${at}` : undefined}
          aria-describedby={`${id}notes`}
          spellCheck={false}
          data-testid="quick-open-input"
          style={{
            background: 'var(--panel2)',
            color: 'var(--text)',
            border: 'none',
            borderBlockEnd: '1px solid var(--border)',
            padding: '11px 14px',
            fontSize: 14,
            fontFamily: 'var(--font-ui)',
            outline: 'none',
          }}
        />
        <div
          id={`${id}rows`}
          role="listbox"
          aria-label={t('quickOpen.label')}
          data-testid="quick-open-rows"
          style={{ overflowY: 'auto' }}
        >
          {list && hits.length === 0 && (
            <div data-testid="quick-open-empty" style={{ padding: 14, color: 'var(--muted)', fontSize: 12 }}>
              {t(list.files.length === 0 ? 'quickOpen.noFiles' : 'quickOpen.empty')}
            </div>
          )}
          {hits.map((h, i) => (
            <div
              key={h.path}
              id={`${id}row-${i}`}
              role="option"
              aria-selected={i === at}
              ref={i === at ? row : undefined}
              data-testid="quick-open-row"
              data-path={h.path}
              title={h.path}
              onMouseMove={() => setPicked(h.path)}
              onClick={(e) => open(h, props.platform === 'darwin' ? e.metaKey : e.ctrlKey)}
              style={{
                display: 'flex',
                alignItems: 'baseline',
                gap: 8,
                padding: '6px 14px',
                cursor: 'pointer',
                background: i === at ? 'var(--chip)' : 'transparent',
                color: 'var(--text)',
                fontSize: 12.5,
                whiteSpace: 'nowrap',
              }}
            >
              {/* the Explorer's symbol for this type of file (§5.37, #2087) */}
              <FileSymbol name={h.name} />
              <span style={{ flex: '0 1 auto', minInlineSize: 60, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                <Marked text={h.name} hits={h.nameHits} />
              </span>
              <span
                style={{
                  // the folder gives way first: the name is what was typed
                  flex: '1 1000 0',
                  minInlineSize: 0,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  fontSize: 11,
                  color: 'var(--muted)',
                }}
              >
                <Marked text={h.dir} hits={h.dirHits} />
              </span>
              {h.recent && (
                <span style={{ flex: '0 0 auto', fontSize: 10, color: 'var(--muted)' }}>{t('quickOpen.recent')}</span>
              )}
            </div>
          ))}
        </div>
        <div
          style={{
            flex: '0 0 auto',
            display: 'flex',
            flexWrap: 'wrap',
            gap: '2px 14px',
            padding: '6px 14px',
            borderBlockStart: '1px solid var(--border)',
            fontSize: 10.5,
            color: 'var(--muted)',
          }}
        >
          <span id={`${id}notes`} role="status" data-testid="quick-open-status" style={{ flex: '1 1 auto' }}>
            {[counted, ...notes].filter(Boolean).join(' ')}
          </span>
          <span>{t('quickOpen.keys', { side: formatBinding('Mod+Enter', props.platform) })}</span>
        </div>
      </div>
    </div>
  );
}

/** The matched letters in bold, in runs: a name is not one element per letter. */
function Marked(props: { text: string; hits: readonly number[] }): React.JSX.Element {
  const { text, hits } = props;
  if (hits.length === 0) return <>{text}</>;
  const on = new Set(hits);
  const runs: Array<{ from: number; marked: boolean }> = [];
  for (let i = 0; i < text.length; i += 1) {
    if (runs.length === 0 || runs[runs.length - 1].marked !== on.has(i)) runs.push({ from: i, marked: on.has(i) });
  }
  return (
    <>
      {runs.map((r, n) => {
        const part = text.slice(r.from, runs[n + 1]?.from);
        return r.marked ? (
          <strong key={r.from} style={{ color: 'var(--text)', fontWeight: 700 }}>
            {part}
          </strong>
        ) : (
          <React.Fragment key={r.from}>{part}</React.Fragment>
        );
      })}
    </>
  );
}
