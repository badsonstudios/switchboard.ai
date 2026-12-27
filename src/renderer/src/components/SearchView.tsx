// The Search view (issue 2094, §5.37): find text in the files of the focused
// session's folder, or of every open session's.
//
// What is looked for and what was found is `lib/file-search.ts`, which outlives this
// component; the list is `SearchResults.tsx`. Here: which folders, when to ask, and
// the boxes.
//
// ASKED A MOMENT AFTER THE LAST LETTER, or at once on Enter. The question is the
// text, the switches, the globs AND the folders, so moving focus to another session
// asks again there, a little later: stepping through sessions must not start a
// search in each.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_GLOB_TEXT, MAX_SEARCH_TEXT } from '../../../shared/ipc/file-search';
import { openDocument, joinFolderPath } from '../lib/document-open';
import { documentKey } from '../lib/document-panels';
import { subscribeBuffers, unsavedFiles, unsavedTextOf } from '../lib/edit-buffer';
import { explorerTarget, livePick } from '../lib/explorer-target';
import {
  clearSearch,
  fileSearchState,
  isAnswered,
  questionOf,
  rowsOf,
  setSearchQuery,
  setSearchScope,
  startSearch,
  subscribeFileSearch,
  suspendSearch,
  takeSummons,
  type FileSearchState,
  type SearchFolder,
  type SearchRow,
} from '../lib/file-search';
import { workFolderOf } from '../lib/list-order';
import { placeOf } from '../lib/hit-place';
import type { RailSession } from '../model/types';
import { RefreshIcon } from './activity-icons';
import { RailGroupMenu } from './RailGroupMenu';
import { SearchResults } from './SearchResults';

/** after the last letter */
const TYPING_MS = 250;
const CHEVRON = '▾';
const EVERY = 'every-open-session';

const folderOf = (s: RailSession): SearchFolder[] => {
  const folder = workFolderOf(s);
  return folder ? [{ folder, cardId: s.id, title: s.title, ...(s.accent ? { accent: s.accent } : {}) }] : [];
};

const unsavedSnapshot = (): string => unsavedFiles().map(documentKey).sort().join('\n');

/** `Aa`, `ab`, `.*`: pictures of what they do, named in words for whoever cannot see them. */
const SWITCHES: ReadonlyArray<{ readonly key: 'matchCase' | 'wholeWord' | 'regex'; readonly face: string }> = [
  { key: 'matchCase', face: 'Aa' },
  { key: 'wholeWord', face: 'ab' },
  { key: 'regex', face: '.*' },
];

export const SearchView = React.memo(function SearchView(props: {
  sessions: readonly RailSession[];
  focusedCardId: string | null;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { sessions, focusedCardId } = props;
  const state = React.useSyncExternalStore(subscribeFileSearch, fileSearchState);
  const { query, everywhere } = state;
  const id = React.useId();
  const mac = (globalThis as { switchboard?: { platform?: string } }).switchboard?.platform === 'darwin';

  // --- which folders ---------------------------------------------------------
  const pick = livePick(state.pick, focusedCardId);
  // the pick is over for good once focus has moved, as in the Explorer
  React.useEffect(() => {
    if (state.pick !== pick) setSearchScope({ pick });
  }, [state.pick, pick]);
  const target = explorerTarget(sessions, focusedCardId, pick);
  const folders = everywhere ? sessions.flatMap(folderOf) : target ? folderOf(target) : [];
  const question = questionOf(query, folders);

  // --- when to ask -----------------------------------------------------------
  const latest = React.useRef(folders);
  latest.current = folders;
  const answered = isAnswered(question);
  React.useEffect(() => {
    if (answered) return;
    if (query.text === '') {
      clearSearch();
      return;
    }
    const timer = setTimeout(() => startSearch(latest.current), TYPING_MS);
    return () => clearTimeout(timer);
  }, [question, answered, query.text]);
  React.useEffect(() => {
    return () => suspendSearch();
  }, []);

  // --- the keyboard ----------------------------------------------------------
  const box = React.useRef<HTMLInputElement | null>(null);
  const list = React.useRef<HTMLDivElement | null>(null);
  const cameFrom = React.useRef<HTMLElement | null>(null);
  // after every render: it is asked for before this is built, and while it is up
  React.useLayoutEffect(() => {
    const summons = takeSummons();
    if (!summons) return;
    // asked for again from its own box: still the place it was first asked from
    if (!box.current?.closest('[data-search-view]')?.contains(summons.from)) cameFrom.current = summons.from;
    box.current?.focus();
    box.current?.select();
  });
  const toBox = (): void => {
    box.current?.focus();
    box.current?.select();
  };

  const onBoxKey = (e: React.KeyboardEvent): void => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) startSearch(folders);
    else if (e.key === 'ArrowDown' && state.files.length > 0) list.current?.focus();
    else if (e.key === 'Escape') {
      const back = cameFrom.current;
      if (!back?.isConnected) return;
      back.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  // --- the results -----------------------------------------------------------
  const rows = React.useMemo(() => rowsOf(state.files, state.folded), [state.files, state.folded]);
  const unsavedList = React.useSyncExternalStore(subscribeBuffers, unsavedSnapshot);
  const roots = folders.map((f) => `${documentKey(f.folder)}/`).join('\n');
  const unsaved = React.useMemo(() => {
    const open = new Set(unsavedList === '' ? [] : unsavedList.split('\n'));
    const found = state.files.filter((f) => open.has(documentKey(joinFolderPath(f.root, f.path))));
    for (const f of found) open.delete(documentKey(joinFolderPath(f.root, f.path)));
    // the words can be in one of these and in nothing that was found, which is when
    // it matters most to say that they were not searched
    const others = [...open].filter((p) => roots.split('\n').some((r) => r !== '/' && r !== '' && p.startsWith(r)));
    return { rows: new Set(found.map((f) => f.key)), files: found.length + others.length };
  }, [unsavedList, state.files, roots]);
  const open = (row: SearchRow & { kind: 'hit' }, how: { side: boolean; focus: boolean }): void => {
    const file = joinFolderPath(row.file.root, row.file.path);
    // the viewer takes the keyboard only from nobody (`takeDocumentFocus`)
    if (how.focus) list.current?.blur();
    openDocument(file, row.file.of.cardId, { ...placeOf(row.hit, unsavedTextOf(file)), ...how });
  };

  // --- drawn -----------------------------------------------------------------
  const picker = React.useRef<HTMLButtonElement | null>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const closeMenu = React.useCallback((restoreFocus: boolean): void => {
    setMenu(null);
    if (restoreFocus) picker.current?.focus();
  }, []);
  const choose = (scope: Parameters<typeof setSearchScope>[0]): void => {
    setSearchScope(scope);
    picker.current?.focus();
  };
  const where = everywhere ? t('search.everySession') : (target?.title ?? t('explorer.pickHint'));
  const { problem } = state;
  const wrong = (...kinds: string[]): boolean => state.phase === 'done' && !!problem && kinds.includes(problem.kind);
  const globBox = (key: 'include' | 'exclude'): React.JSX.Element => (
    <input
      type="text"
      className="search-box"
      value={query[key]}
      maxLength={MAX_GLOB_TEXT}
      spellCheck={false}
      placeholder={t(`search.${key}`)}
      aria-label={t(`search.${key}`)}
      title={t(`search.${key}Hint`)}
      aria-invalid={wrong(key) || undefined}
      aria-describedby={wrong(key) ? `${id}problem` : undefined}
      data-testid={`search-${key}`}
      onChange={(e) => setSearchQuery({ [key]: e.target.value })}
      onKeyDown={onBoxKey}
    />
  );

  return (
    <div data-search-view style={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', minBlockSize: 0 }}>
      <div className="search-head">
        <span className="search-title">{t('activity.search')}</span>
        <button
          type="button"
          className="activity-btn search-icon-btn"
          aria-label={t('search.again')}
          title={t('search.againHint')}
          data-testid="search-again"
          onClick={() => startSearch(folders)}
        >
          <RefreshIcon />
        </button>
      </div>

      <button
        ref={picker}
        type="button"
        className="activity-btn search-where"
        data-testid="search-where"
        data-scope={everywhere ? 'every' : target?.id}
        aria-haspopup="menu"
        aria-expanded={menu !== null}
        aria-label={t('search.whereLabel', { where })}
        title={everywhere ? t('search.everySessionHint') : ((target && workFolderOf(target)) ?? t('explorer.pickHint'))}
        disabled={sessions.length === 0}
        onClick={(e) => {
          const at = e.currentTarget.getBoundingClientRect();
          setMenu(menu ? null : { x: at.left, y: at.bottom });
        }}
        // an open menu closes on any pointerdown, and the click would open it again
        onPointerDown={(e) => {
          if (menu) e.stopPropagation();
        }}
      >
        {!everywhere && (
          <span aria-hidden className="search-session" style={{ background: target?.accent ?? 'var(--faint)' }} />
        )}
        <span className="search-where-name" data-testid="search-where-name">
          {where}
        </span>
        <span aria-hidden style={{ marginInlineStart: 'auto', color: 'var(--muted)' }}>
          {CHEVRON}
        </span>
      </button>
      {menu && (
        <RailGroupMenu
          x={menu.x}
          y={menu.y}
          label={t('search.whereMenu')}
          testId="search-where-menu"
          items={[
            {
              id: EVERY,
              label: t('search.everySession'),
              can: true,
              checked: everywhere,
              title: t('search.everySessionHint'),
              run: () => choose({ everywhere: true, pick: null }),
            },
            ...sessions.map((s, i) => ({
              id: s.id,
              label: s.title,
              can: true,
              checked: !everywhere && s.id === target?.id,
              divider: i === 0,
              ...(s.id === focusedCardId ? { hint: t('explorer.focused') } : {}),
              title: workFolderOf(s) ?? t('explorer.noFolder'),
              run: () =>
                choose({ everywhere: false, pick: s.id === focusedCardId ? null : { cardId: s.id, under: focusedCardId } }),
            })),
          ]}
          onClose={closeMenu}
        />
      )}

      <div role="search" aria-label={t('search.label')} className="search-boxes">
        <div className="search-query" data-wrong={wrong('pattern', 'line-break') || undefined}>
          <input
            ref={box}
            type="text"
            className="search-box"
            value={query.text}
            maxLength={MAX_SEARCH_TEXT}
            spellCheck={false}
            placeholder={t('search.placeholder')}
            aria-label={t('search.placeholder')}
            aria-invalid={wrong('pattern', 'line-break') || undefined}
            aria-describedby={wrong('pattern', 'line-break') ? `${id}problem` : undefined}
            data-testid="search-input"
            onChange={(e) => setSearchQuery({ text: e.target.value })}
            onKeyDown={onBoxKey}
          />
          {SWITCHES.map(({ key, face }) => (
            <button
              key={key}
              type="button"
              className="activity-btn search-switch"
              aria-pressed={query[key]}
              aria-label={t(`search.${key}`)}
              title={t(`search.${key}`)}
              data-testid={`search-${key}`}
              onClick={() => setSearchQuery({ [key]: !query[key] })}
            >
              {face}
            </button>
          ))}
        </div>
        {wrong('pattern', 'line-break', 'include', 'exclude') && problem && (
          <p id={`${id}problem`} role="alert" className="search-problem" data-testid="search-problem">
            {problem.kind === 'pattern'
              ? t('search.badPattern', { detail: problem.detail })
              : t(
                  problem.kind === 'line-break'
                    ? 'search.lineBreak'
                    : problem.kind === 'include'
                      ? 'search.badInclude'
                      : 'search.badExclude'
                )}
          </p>
        )}
        {globBox('include')}
        {globBox('exclude')}
      </div>

      <p role="status" className="search-status" data-testid="search-status" data-phase={state.phase}>
        {statusOf(t, state, answered, unsaved.files)}
      </p>

      {rows.length > 0 && (
        <SearchResults
          rows={rows}
          at={state.at}
          folded={state.folded}
          many={everywhere}
          unsaved={unsaved.rows}
          onOpen={open}
          onLeave={toBox}
          listRef={list}
          mac={mac}
        />
      )}
    </div>
  );
});

/** What the line under the boxes says. */
function statusOf(
  t: ReturnType<typeof useTranslation>['t'],
  s: FileSearchState,
  answered: boolean,
  unsaved: number
): string {
  if (s.query.text === '') return t('search.idle');
  const { problem } = s;
  if (answered && s.phase === 'done') {
    if (problem?.kind === 'no-folder') return t('search.noFolder');
    if (problem?.kind === 'gone') return t('search.gone');
    if (problem?.kind === 'unavailable') return t('search.unavailable');
    if (problem?.kind === 'failed') return t('search.failed');
    if (problem) return ''; // said beside the box it is about
  }
  const said: string[] = [];
  const done = answered && s.phase === 'done';
  if (!done) said.push(t('search.searching'));
  if (s.lines > 0) {
    const counts = { lines: s.lines, files: s.files.length };
    said.push(t(done && s.cut === 'count' ? 'search.cutCount' : 'search.found', counts));
  } else if (done && s.cut !== 'time') said.push(t('search.none'));
  if (done && s.cut === 'time') said.push(t('search.cutTime'));
  if (done && s.tooLong > 0) said.push(t('search.tooLong', { n: s.tooLong }));
  if (done && s.incomplete) said.push(t('search.incomplete'));
  if (unsaved > 0) said.push(t('search.unsavedNote', { n: unsaved }));
  return said.join(' ');
}
