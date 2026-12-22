// The Monaco diff body, as a component of its own (E24 Git v2 item 5, §5.7).
//
// ⚠️ **THIS IS A MOVE, NOT A REWRITE, AND THAT IS THE POINT.** Design record §3
// says a diff becomes a dock panel, and lists what must NOT change on the way:
// *"`DiffPane`'s Monaco wiring, the find-surface publication (§5.31),
// `diff-places` scroll memory, the theme handling or the narrow-pane verdict. All
// of it moves into the panel body intact."* Every effect below came out of
// `DiffPane` unchanged, comments and all, because each of those comments records
// a bug that was paid for once already — the editor rebuilt on a theme change and
// blanked the pane, the hidden tab measuring 0×0 and flipping the narrow verdict,
// the stamp that filed the old file's line under the new file's name. A
// re-implementation would have had to rediscover them.
//
// Two surfaces host this now: the Changes tab's in-place preview (`DiffPane`) and
// the `gitdiff-` dock panel (`GitDiffView`). Neither knows what Monaco is.
//
// #191 — the monaco entry point is `edcore.main`, the core editor with NO
// languages, and the tokenizers are put back one by one by `monaco-languages`.
// The bare `monaco-editor` entry would also register the rich TS/JSON/CSS/HTML
// language services, which demand their own web workers and throw uncaught
// against the single plain worker below. The full reasoning, and the numbers,
// are in `lib/monaco-languages.ts` — read that before changing this import.
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import * as monaco from 'monaco-editor/esm/vs/editor/edcore.main';
import '../lib/monaco-languages';
// The single worker, assigned on import. See `lib/monaco-worker.ts` for why it is
// a side effect and not an `install()` anyone could forget to call.
import '../lib/monaco-worker';
import '../lib/monaco-selection';
import { answered } from '../../../shared/ipc/refusal';
import { languageForPath } from '../lib/diff-language';
import {
  effectiveDiffLayout,
  getDiffLayout,
  isTooNarrowForColumns,
  subscribeDiffLayout,
  type DiffLayout,
} from '../lib/diff-layout';
import { defineDiffThemes, DIFF_THEME } from '../lib/monaco-theme';
import {
  findSurfaceChanged,
  findSurfaceKey,
  publishFindSurface,
  type MonacoFindSurface,
} from '../lib/find-surfaces';
import { openMonacoFind } from '../lib/monaco-find';
import { rememberDiffPlace, readDiffPlace } from '../lib/diff-places';
import { diffNavState, sameDiffNavState, type DiffNavState } from '../lib/diff-nav';
import { monacoDiffViewOptions, type DiffViewOptions } from '../lib/diff-view-prefs';
import { joinFolderPath } from '../lib/document-open';
import type { DiffSkip } from '../../../shared/file-versions';
import { DiffSkipNotice, skipCanRetry, skipHasFileToOpen } from './DiffSkipNotice';
import {
  planCommentFolds,
  splitModelLines,
  type CommentFold,
  type CommentFoldState,
} from '../lib/comment-only';
import {
  findCommentOnlyHunks,
  wholeFileCommentOnly,
  type CommentOnlyAnswer,
} from '../lib/comment-only-monaco';
import type { CommentFoldPlan } from '../lib/comment-only';
import type { DiffLineMatch } from '../lib/allchanges-find';

/** Where a find match is in this diff — what the all-changes panel hands an editor (issue 1656). */
export type DiffFindMark = Pick<DiffLineMatch, 'side' | 'line' | 'anchor' | 'column' | 'length'>;

/**
 * `setHiddenAreas` is on every code editor but not in monaco's public typings —
 * it is what the diff editor's own "Collapse unchanged" calls. Optional here so
 * a monaco that ever drops it costs the fold, not the diff (fail-open).
 */
interface HidesLines {
  setHiddenAreas?: (ranges: monaco.IRange[], source?: unknown, forceUpdate?: boolean) => void;
}

/**
 * The SOURCE our hidden areas are filed under. Monaco merges hidden areas per
 * source, so with a key of our own the folds sit beside "Collapse unchanged"
 * instead of replacing its regions (or being replaced by them).
 */
const COMMENT_FOLD_SOURCE = { id: 'switchboard.commentFolds' };

/** One file's two sides, as last loaded — what the folds are computed from. */
interface LoadedSides {
  path: string;
  original: string;
  modified: string;
  language: string;
}

/**
 * Where the two sides come from.
 *
 * ⚠️ **ONE SHAPE TODAY, AND IT IS THE ONLY ONE ANYTHING MAY ASK FOR.** Design §3
 * names three kinds of diff panel — working tree vs index/HEAD, all changes
 * stacked, one file at a commit — and only the first has a loader
 * (`git:fileVersions`). This type is the joint: a second variant becomes a second
 * branch in the load effect below rather than a second copy of this file. The
 * others arrive with items 4, 9 and 10.
 *
 * It is a DISCRIMINATED union, and that is what made adding the second member a
 * type error at every caller rather than a wrong answer on screen. The first
 * draft of item 5 hardcoded `kind: 'working-tree'` whatever its target said, so a
 * commit target would have shown the working-tree diff under a tab labelled
 * `file @ abc1234` (review). The `commit` member arrived with item 4, and the
 * all-changes range is item 9's.
 */
export type DiffSource =
  | {
      kind: 'working-tree';
      folder: string;
      /** git's forward-slash relative path; `null` means nothing is selected yet */
      path: string | null;
    }
  | {
      /** one file at two revisions (E24 Git v2 item 4) */
      kind: 'commit';
      folder: string;
      path: string | null;
      /** the "before" revision — already the empty tree for a root commit */
      left: string;
      /** the "after" revision */
      right: string;
    };

/**
 * What a host with a toolbar can ask of the editor (#1384), filled in through
 * `controlRef` while the editor exists and set back to `null` when it is gone.
 * Imperative on purpose: "go to the next change" is an act, not a state.
 */
export interface MonacoDiffControl {
  /** Monaco's own `goToDiff` — it wraps at both ends and centres the change */
  go(direction: 'next' | 'previous'): void;
  /**
   * The line the reader is looking at, on the MODIFIED side: the cursor's line
   * when the cursor is on screen (they clicked there, or ↑/↓ put it there), else
   * the first line in view. `null` before a file is loaded.
   */
  lineInView(): number | null;
}

/** What the host needs to know to label its own toggle. */
export interface DiffLayoutState {
  /** what is actually drawn */
  layout: DiffLayout;
  /**
   * The preference is side-by-side and the pane cannot carry it.
   *
   * The toggle has to SAY so, or it reads as a button that does nothing (#532).
   */
  narrowed: boolean;
}

export function MonacoDiff(props: {
  source: DiffSource;
  /** Monaco has exactly two skins, so this takes the RESOLVED answer rather than
   *  a theme id it would have to guess a light/dark verdict from. */
  colorScheme: 'light' | 'dark';
  /**
   * The card this editor belongs to, for `Ctrl+F` (P2-E17-02, §5.31).
   *
   * Absent on a surface with no durable card id: no registration, and the find
   * bar greys with a reason rather than handing off into nothing.
   */
  cardId?: string;
  /**
   * Which find slot to publish under — `'diff'` for the Changes tab, something
   * else for a dock panel, so two diffs of one card do not overwrite each other.
   *
   * The panel's slot (`'gitdiff'`) is read by `find-gitdiff` since #1054; until
   * then it was published and inert, because `Ctrl+F`'s route only knew
   * `session-` and `doc-` panels. The slot separation is the part that mattered
   * all along: two diffs of one card sharing a key would mean the second to
   * mount silently overwrites the first, and `Ctrl+F` would reach whichever
   * editor registered last rather than the one on screen.
   */
  findSlot?: string;
  /**
   * The key the scroll position is remembered under (#562), or `undefined` not to
   * remember at all.
   *
   * Separate from `cardId` because the two answer different questions: a dock
   * panel has a place to remember and no card to find within.
   */
  placeKey?: string;
  /** told whenever the drawn layout or the narrow verdict changes */
  onLayout?: (state: DiffLayoutState) => void;
  /**
   * The view toggles (#1384). ABSENT means Monaco's defaults — which is what a
   * surface that does not draw the toggles must show, so a preference set in
   * the diff panel never changes a diff whose toolbar cannot say so.
   */
  viewOptions?: DiffViewOptions;
  /** told whenever the change count or the change under the cursor changes */
  onNav?: (state: DiffNavState) => void;
  /** the host's handle on navigation (see `MonacoDiffControl`) */
  controlRef?: React.MutableRefObject<MonacoDiffControl | null>;
  /**
   * Told when the file was NOT loaded — too large or not text — and the notice
   * is showing instead of the editor, or `null` when a real diff is (#1655). The
   * all-changes panel uses it to shrink a 140 px editor box to one line.
   *
   * `path` is the file that answered (#1757), from the load itself, so a host
   * does not have to trust that its own idea of the selection is the same one.
   */
  onSkipped?: (skip: DiffSkip | null, path: string) => void;
  /**
   * Bump to load the SAME file again (#1757). A counter, for the reason
   * `DiffPane`'s `refreshes` is one: two asks in a row must both land.
   *
   * The host decides when. `DiffPane` bumps it only while a notice is showing —
   * "could not be read" outlives the lock that caused it otherwise — because a
   * reload of a drawn diff swaps both models and drops the reader at the top.
   * The notice's own Try again (issue 1780) reloads without asking the host;
   * see `retries`.
   */
  reload?: number;
  /**
   * Fold hunks that change only comments (issue 1652). Its own prop rather than
   * a fourth field of `viewOptions`, because the all-changes stack draws THIS
   * toggle and not the other three — and absent still means off.
   */
  hideCommentOnly?: boolean;
  /** told how many hunks are folded, and whether the whole file is comments */
  onCommentFolds?: (state: CommentFoldState) => void;
  /**
   * The panel's find matches in THIS file (issue 1656), drawn as Monaco's own
   * find marks. Absent (or empty) draws none. A host searching across several
   * editors owns the search; this only paints its answer.
   */
  findMatches?: readonly DiffFindMark[];
  /** the match the host's bar is ON, if it is in this file — marked strongly and scrolled to */
  findCurrent?: DiffFindMark | null;
  /** bumped on every step, so stepping back onto the same match scrolls to it again */
  findNonce?: number;
  /**
   * Ctrl+F inside this editor goes to the HOST instead of Monaco's own find
   * (issue 1656). The all-changes panel has one find bar for every file; a
   * second, per-editor widget over one of them would be two finds with two
   * counts. Absent leaves Monaco's find alone, which is right for a host with
   * one editor.
   */
  onFindKey?: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<monaco.editor.IStandaloneDiffEditor | null>(null);
  // Workspace-wide, not per-card (#532): "how I read a diff" is a habit, not a
  // property of one session, and the palette command has no card in hand.
  const layoutPref = useSyncExternalStore(subscribeDiffLayout, getDiffLayout);
  // The VERDICT, not the pixel count: a splitter drag then re-renders only when
  // the answer flips, rather than on every frame. See `isTooNarrowForColumns`.
  const [tooNarrow, setTooNarrow] = useState(false);
  const layout = effectiveDiffLayout(layoutPref, tooNarrow);
  const narrowed = layoutPref === 'side-by-side' && layout === 'inline';
  const selected = props.source.path;
  const folder = props.source.folder;
  const placeKey = props.placeKey;
  const source = props.source;
  // The two revisions, as primitives, so the load effect's deps are values rather
  // than an object identity that changes on every parent render.
  const left = source.kind === 'commit' ? source.left : null;
  const right = source.kind === 'commit' ? source.right : null;
  const reload = props.reload ?? 0;
  /**
   * The notice's own "Try again" (issue 1780), counted here rather than asked
   * of the host: the all-changes panel and the diff panel have no row to click
   * again, and every host gets the same button this way. A counter for the
   * reason `reload` is one.
   */
  const [retries, setRetries] = useState(0);
  /**
   * Why the selected file is not drawn, or `null` when it is (#1655).
   *
   * State and not a ref: the notice is what is ON SCREEN in place of the editor.
   * Cleared only when the next answer arrives — until then the editor (or the
   * notice) keeps showing the previous file, as it always has between a click and
   * its load.
   */
  //
  // ⚠️ **THE PATH IS KEPT WITH IT** (found in review): between a click and its
  // load, `selected` is already the NEW file while this is still the OLD one's
  // answer, and a notice reading the current selection would pair one file's
  // size with another's name — and aim its button at the wrong file.
  const [skipped, setSkipped] = useState<{ path: string; skip: DiffSkip } | null>(null);
  const onSkipped = useRef(props.onSkipped);
  onSkipped.current = props.onSkipped;
  /** the same fact for the nav report, which lives in an effect's closure */
  const skippedNow = useRef(false);
  /**
   * The selected file's two sides as LOADED (issue 1652), or `null` with none
   * (or a skipped one) on screen. State, because the comment folds below are
   * recomputed from it; the real text, because the original MODEL may be
   * carrying the folded version.
   */
  const [loaded, setLoaded] = useState<LoadedSides | null>(null);
  /** what the original model holds right now, so a fold rewrites it only on a change */
  const originalShown = useRef<string | null>(null);
  /** the comment folds as last drawn, or `null` with none — read by the find marks */
  const foldPlan = useRef<CommentFoldPlan | null>(null);

  /**
   * The LINE to put back once the model is in (#562).
   *
   * A ref, and consumed once: the restore has to happen AFTER `setModel` — which
   * is inside an async `then` — and it must not fire again on every later
   * selection, or picking a fresh file would drop the reader somewhere in the
   * middle of it instead of at the top.
   */
  const pendingLine = useRef<number | null>(readDiffPlace(placeKey)?.line ?? null);
  /**
   * ⚠️ **AND THE RECORD IS RE-READ, BECAUSE A `useRef` INITIALISER RUNS ONCE AND
   * THE RECORD CAN GO AWAY AFTER IT (found in review).** `DiffPane` clears a
   * remembered file that is no longer a change — committed, discarded, deleted —
   * with `forgetDiffPlace`, and before the extraction it cleared
   * `pendingLine.current` in the same breath. The ref now lives in here, where
   * that call cannot reach it, and the race is live:
   *
   *  1. mount with a stale remembered file seeds `pendingLine = 120`;
   *  2. `git.status` lands, the file is gone, `setSelected(null)` — and the load
   *     effect's cleanup sets `cancelled`, so the `.then` returns WITHOUT
   *     consuming the ref;
   *  3. the user picks a different file, and line 120 of that one is restored.
   *
   * Which is precisely what the docblock above says must not happen. Child
   * effects run before parent effects, so the ordering also flipped in a way that
   * makes step 2 likelier than it was. So: the ref is forgotten the moment the
   * record it came from is.
   */
  useEffect(() => {
    if (placeKey && !readDiffPlace(placeKey)) pendingLine.current = null;
  }, [placeKey, selected]);
  /** pending restore frames, cancelled on unmount so nothing touches a disposed
   *  editor (the sibling effect in `DocumentViewer` does the same) */
  const rafs = useRef<number[]>([]);
  useEffect(() => {
    return () => {
      rafs.current.forEach((id) => cancelAnimationFrame(id));
      rafs.current = [];
    };
  }, []);

  // Tell the host, so its toggle can label itself. An effect rather than a call
  // during render: `onLayout` is a parent's setState, and calling it in render is
  // the "cannot update a component while rendering a different component" warning.
  const onLayout = props.onLayout;
  useEffect(() => {
    onLayout?.({ layout, narrowed });
  }, [layout, narrowed, onLayout]);

  // Built ONCE per pane. `colorScheme` used to be in these deps, which meant a
  // theme switch disposed the editor AND both models and built an empty one —
  // and nothing put the models back, because the effect below only re-runs
  // when the SELECTION changes. Switching theme with a file open therefore
  // blanked the diff until you clicked another file. Monaco's standalone theme
  // is global and swappable in place (`setTheme`, next effect), so there was
  // never a reason to rebuild the editor for it.
  useEffect(() => {
    if (!hostRef.current) return;
    // `vs` / `vs-dark` with the handful of below-AA token colours corrected —
    // see lib/monaco-theme.ts for the measurements. Here and not at module
    // load: `defineTheme` builds monaco's theme service, which reaches for
    // `CSS.escape`, and jsdom has no `CSS` — so a module-load call takes down
    // every unit test that merely IMPORTS the panel registry. Idempotent, and
    // a theme has to exist before `createDiffEditor` names it, so immediately
    // before is also the only place it has to be.
    defineDiffThemes(monaco.editor);
    const editor = monaco.editor.createDiffEditor(hostRef.current, {
      readOnly: true,
      renderSideBySide: layout === 'side-by-side',
      // WE own the narrow-pane rule, not Monaco (#532). Left on — its default —
      // this quietly forces the inline view under 900px, which is where an
      // ordinary Changes tab in a 1280px window lives, so the pane had asked
      // for side-by-side since P1-E5-02 and never once got it. The full
      // reckoning is in lib/diff-layout's header; the short version is that a
      // rule the user cannot see is worse than one drawn a little narrow.
      useInlineViewWhenSpaceIsLimited: false,
      automaticLayout: true,
      minimap: { enabled: false },
      theme: DIFF_THEME[props.colorScheme],
      // read for the first paint only; the effect below owns every change
      ...(props.viewOptions ? monacoDiffViewOptions(props.viewOptions) : {}),
    });
    editorRef.current = editor;
    return () => {
      editor.getModel()?.original.dispose();
      editor.getModel()?.modified.dispose();
      editor.dispose();
      editorRef.current = null;
    };
    // deliberately empty: `colorScheme` and `layout` are READ here for the
    // initial paint but are not dependencies — the effects below own every
    // change to them, and rebuilding this editor would drop both models.
    // (No `eslint-disable` for `react-hooks/exhaustive-deps`: that plugin is not
    // installed in this repo, so the comment would itself be a lint error — see
    // `SessionGrid`'s "deps kept accurate by hand" notes.)
  }, []);

  // Live, in place — `updateOptions` is how a diff editor changes shape without
  // being rebuilt, and rebuilding would blank the pane (see the note above).
  useEffect(() => {
    editorRef.current?.updateOptions({ renderSideBySide: layout === 'side-by-side' });
  }, [layout]);

  // The view toggles, live and in place for the same reason (#1384). As three
  // primitives, so a host that builds the object inline does not re-apply them
  // on every render. Changing `ignoreTrimWhitespace` makes Monaco recompute the
  // diff, and `onDidUpdateDiff` below then moves the counter.
  const viewOn = props.viewOptions !== undefined;
  const ignoreWs = props.viewOptions?.ignoreWhitespace;
  const collapse = props.viewOptions?.collapseUnchanged;
  const wrap = props.viewOptions?.wordWrap;
  useEffect(() => {
    if (!viewOn) return;
    editorRef.current?.updateOptions(
      monacoDiffViewOptions({
        ignoreWhitespace: !!ignoreWs,
        collapseUnchanged: !!collapse,
        wordWrap: !!wrap,
      })
    );
  }, [viewOn, ignoreWs, collapse, wrap]);

  // --- Hide comment-only changes (issue 1652) --------------------------------
  // The rules, and why a fold rewrites the ORIGINAL side's text instead of only
  // hiding lines, are in `lib/comment-only.ts`. Two steps: classify (async —
  // the grammar may still be loading), then draw (sync, from that answer and
  // the reader's own reveals).
  const hideComments = !!props.hideCommentOnly;
  // The whitespace rule the editor is drawing with — the hunks must be ITS
  // hunks. A surface without the toggles draws with Monaco's default, ON.
  const foldIgnoresWs = props.viewOptions?.ignoreWhitespace ?? true;
  const [answer, setAnswer] = useState<{
    sides: LoadedSides;
    ignoreWs: boolean;
    result: CommentOnlyAnswer | null;
  } | null>(null);
  /** the folds the reader has opened, by `CommentFold.key` */
  const [revealed, setRevealed] = useState<ReadonlySet<number>>(() => new Set());
  const onCommentFolds = useRef(props.onCommentFolds);
  onCommentFolds.current = props.onCommentFolds;
  /** the last state reported, so an unchanged answer re-renders no host */
  const lastFolds = useRef<CommentFoldState | null>(null);
  const reportFolds = (next: CommentFoldState): void => {
    const last = lastFolds.current;
    if (last && last.hidden === next.hidden && last.wholeFile === next.wholeFile) return;
    lastFolds.current = next;
    onCommentFolds.current?.(next);
  };

  useEffect(() => {
    // a new file, a new whitespace rule or the toggle itself: the hunks are new,
    // and a reveal keyed on the old ones would open the wrong one
    setRevealed((prev) => (prev.size === 0 ? prev : new Set()));
    // OFF costs nothing: no diff, no tokenizing
    if (!hideComments || !loaded) {
      setAnswer(null);
      return;
    }
    let cancelled = false;
    const done = (result: CommentOnlyAnswer | null): void => {
      if (!cancelled) setAnswer({ sides: loaded, ignoreWs: foldIgnoresWs, result });
    };
    findCommentOnlyHunks(loaded.original, loaded.modified, loaded.language, foldIgnoresWs).then(done, () =>
      done(null)
    );
    return () => {
      cancelled = true;
    };
  }, [loaded, hideComments, foldIgnoresWs]);

  useEffect(() => {
    const ed = editorRef.current;
    const model = ed?.getModel();
    if (!ed || !model || !loaded) {
      if (!loaded) reportFolds({ hidden: 0, wholeFile: false });
      return;
    }
    const answered =
      hideComments && !!answer && answer.sides === loaded && answer.ignoreWs === foldIgnoresWs;
    const live = answered ? answer.result : null;
    const origEd = ed.getOriginalEditor() as monaco.editor.ICodeEditor & HidesLines;
    const modEd = ed.getModifiedEditor() as monaco.editor.ICodeEditor & HidesLines;
    // no `setHiddenAreas`, no folds: a marker over lines that still show would
    // be a label that lies
    const canHide = typeof origEd.setHiddenAreas === 'function' && typeof modEd.setHiddenAreas === 'function';
    const plan =
      live && canHide
        ? planCommentFolds(
            splitModelLines(loaded.original),
            splitModelLines(loaded.modified),
            live.hunks,
            live.commentOnly,
            revealed
          )
        : null;
    const folds: readonly CommentFold[] = plan?.folds ?? [];
    // the find marks below need the drawn original's line numbers (issue 1656)
    foldPlan.current = plan && folds.length > 0 ? plan : null;
    const wholeFile = wholeFileCommentOnly(live);
    // How many folds the CURRENT answer drew, on the host — absent while the
    // toggle is off or the answer is still coming. What lets a test tell "checked,
    // and nothing to fold" from "not checked yet" without waiting on a clock.
    const host = hostRef.current;
    if (host) {
      if (answered) host.dataset.commentFolds = String(folds.length);
      else delete host.dataset.commentFolds;
    }

    const lines = (from: number, toExclusive: number): monaco.IRange[] =>
      toExclusive > from ? [new monaco.Range(from, 1, toExclusive - 1, 1)] : [];
    const origAreas = folds.flatMap((f) => lines(f.displayStart, f.displayEnd));
    const modAreas = folds.flatMap((f) => lines(f.modifiedStart, f.modifiedEnd));

    // The text first: `setValue` is a FLUSH, and a flush drops every hidden
    // area on that side — Collapse unchanged's included, which is why the
    // areas are re-applied with `forceUpdate` right after it.
    const want = plan && folds.length > 0 ? plan.displayOriginal.join('\n') : loaded.original;
    const rewrote = originalShown.current !== want;
    if (rewrote) {
      model.original.setValue(want);
      originalShown.current = want;
    }
    if (canHide) {
      origEd.setHiddenAreas?.(origAreas, COMMENT_FOLD_SOURCE, rewrote);
      modEd.setHiddenAreas?.(modAreas, COMMENT_FOLD_SOURCE);
    }
    reportFolds({ hidden: folds.length, wholeFile });
    if (folds.length === 0 || !plan) return;

    // The original side's line numbers are the REAL ones, not the drawn text's
    origEd.updateOptions({
      lineNumbers: (n: number) => {
        const real = plan.originalLineAt(n);
        return real === null ? '' : String(real);
      },
    });
    // One marker per fold, on BOTH sides and the same height, so the
    // side-by-side alignment pairs them like any two unchanged lines.
    //
    // ⚠️ **AN EMPTY VIEW ZONE HOLDS THE ROOM; AN OVERLAY WIDGET IS THE MARKER.**
    // A view zone's own DOM sits UNDER Monaco's `.view-lines` layer, which takes
    // every press (found by the e2e: "view-lines intercepts pointer events"), so
    // a marker drawn there could never be clicked. Overlay widgets sit on top, and
    // the zone reports where it is drawn (`onDomNodeTop`, already scrolled) — the
    // same pair Monaco's own Collapse unchanged bars are built from. Built in the
    // editor's own document: a popped-out panel is a second one.
    const doc = hostRef.current?.ownerDocument ?? document;
    const marker = (f: CommentFold): HTMLButtonElement => {
      const node = doc.createElement('button');
      node.type = 'button';
      node.className = 'diff-comment-fold';
      node.dataset.testid = 'diff-comment-fold';
      node.dataset.foldKey = String(f.key);
      node.title = t('diff.commentFoldHint');
      node.textContent = t('diff.commentFold', { count: f.removed + f.added });
      node.addEventListener('click', (e) => {
        e.stopPropagation();
        setRevealed((prev) => new Set(prev).add(f.key));
      });
      return node;
    };
    const undo: Array<() => void> = [];
    const place = (editor: monaco.editor.ICodeEditor, after: (f: CommentFold) => number): void => {
      const scrollbar = editor.getLayoutInfo().verticalScrollbarWidth;
      const ids: string[] = [];
      editor.changeViewZones((acc) => {
        for (const f of folds) {
          const node = marker(f);
          // until the zone says where it is drawn, it is nowhere
          node.style.top = '-100000px';
          node.style.insetInlineEnd = `${scrollbar}px`;
          // one per fold per editor, so the key is unique where it has to be
          const widget: monaco.editor.IOverlayWidget = {
            getId: () => `switchboard.commentFold.${f.key}`,
            getDomNode: () => node,
            getPosition: () => null,
          };
          editor.addOverlayWidget(widget);
          undo.push(() => editor.removeOverlayWidget(widget));
          ids.push(
            acc.addZone({
              afterLineNumber: after(f),
              heightInLines: 1,
              domNode: doc.createElement('div'),
              // the zone shows even when Collapse unchanged has folded the line
              // it hangs off: a hidden fold must never lose its label
              showInHiddenAreas: true,
              onDomNodeTop: (top) => {
                node.style.top = `${top}px`;
              },
              onComputedHeight: (height) => {
                node.style.blockSize = `${height}px`;
              },
            })
          );
        }
      });
      undo.push(() => editor.changeViewZones((acc) => ids.forEach((id) => acc.removeZone(id))));
    };
    place(modEd, (f) => f.modifiedStart - 1);
    place(origEd, (f) => f.displayStart - 1);
    return () => {
      // at unmount the editor's own cleanup (declared first) has already
      // disposed it, and there is nothing left to put back
      if (!editorRef.current) return;
      undo.forEach((fn) => fn());
      modEd.setHiddenAreas?.([], COMMENT_FOLD_SOURCE);
      origEd.setHiddenAreas?.([], COMMENT_FOLD_SOURCE);
      origEd.updateOptions({ lineNumbers: 'on' });
    };
  }, [loaded, answer, revealed, hideComments, foldIgnoresWs, t]);

  // --- The host's find marks (issue 1656) -------------------------------------
  // AFTER the comment folds, deliberately: that effect may rewrite the original
  // side and moves its line numbers, and it runs first in the same commit, so
  // `foldPlan` here is the one on screen.
  const findMatches = props.findMatches;
  const findCurrent = props.findCurrent ?? null;
  const findNonce = props.findNonce ?? 0;
  /** the step last scrolled to, so a re-render does not scroll the reader back */
  const revealedNonce = useRef(0);
  useEffect(() => {
    const ed = editorRef.current;
    if (!ed || !loaded) return;
    if ((!findMatches || findMatches.length === 0) && !findCurrent) return;
    const origEd = ed.getOriginalEditor();
    const modEd = ed.getModifiedEditor();
    const plan = foldPlan.current;
    // The ORIGINAL model may carry the folded text, whose line numbers are not
    // the file's: map a real line to the line drawn, or null inside a fold.
    let drawnAt: ((real: number) => number | null) | null = null;
    if (plan) {
      const inverse = new Map<number, number>();
      for (let d = 1; d <= plan.displayOriginal.length; d += 1) {
        const real = plan.originalLineAt(d);
        if (real !== null) inverse.set(real, d);
      }
      drawnAt = (real) => inverse.get(real) ?? null;
    }
    const lineOf = (m: DiffFindMark): number | null => {
      if (m.side === 'original' && drawnAt) return drawnAt(m.line);
      if (m.side === 'modified' && plan) {
        // a modified line under a fold is hidden: there is nothing to mark
        const under = plan.folds.some((f) => m.line >= f.modifiedStart && m.line < f.modifiedEnd);
        if (under) return null;
      }
      return m.line;
    };
    const same = (a: DiffFindMark, b: DiffFindMark | null): boolean =>
      !!b && a.side === b.side && a.line === b.line && a.column === b.column;
    const origMarks: monaco.editor.IModelDeltaDecoration[] = [];
    const modMarks: monaco.editor.IModelDeltaDecoration[] = [];
    const add = (m: DiffFindMark, current: boolean): void => {
      const line = lineOf(m);
      if (line === null) return;
      // Monaco's OWN find classes, so the marks look like its find in every
      // theme — and like the single-file panel's, which delegates to it
      (m.side === 'original' ? origMarks : modMarks).push({
        range: new monaco.Range(line, m.column, line, m.column + m.length),
        options: {
          className: current ? 'currentFindMatch' : 'findMatch',
          stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
          zIndex: current ? 13 : 10,
        },
      });
    };
    for (const m of findMatches ?? []) if (!same(m, findCurrent)) add(m, false);
    if (findCurrent) add(findCurrent, true);
    const origSet = origEd.createDecorationsCollection(origMarks);
    const modSet = modEd.createDecorationsCollection(modMarks);

    let once: monaco.IDisposable | null = null;
    if (findCurrent && revealedNonce.current !== findNonce) {
      const cur = findCurrent;
      const line = lineOf(cur);
      if (line === null && plan) {
        // Inside a comment fold: open THAT fold, and come back here once it
        // is drawn — this nonce is not consumed until the match is on screen.
        const fold = plan.folds.find((f) =>
          cur.side === 'modified'
            ? cur.line >= f.modifiedStart && cur.line < f.modifiedEnd
            : cur.line >= f.originalStart && cur.line < f.originalStart + f.removed
        );
        if (fold) setRevealed((prev) => new Set(prev).add(fold.key));
      } else {
        revealedNonce.current = findNonce;
        const go = (): void => {
          if (editorRef.current !== ed) return;
          const immediate = monaco.editor.ScrollType.Immediate;
          if (cur.side === 'modified' && line !== null) {
            modEd.revealRangeInCenterIfOutsideViewport(
              new monaco.Range(line, cur.column, line, cur.column + cur.length),
              immediate
            );
          } else if (layout === 'side-by-side' && line !== null) {
            origEd.revealRangeInCenterIfOutsideViewport(
              new monaco.Range(line, cur.column, line, cur.column + cur.length),
              immediate
            );
          } else {
            // inline: the removed line is drawn inside the modified editor,
            // above the line it was removed from
            modEd.revealLineInCenterIfOutsideViewport(cur.anchor, immediate);
          }
        };
        // a frame for the layout, and again when the diff lands: its alignment
        // zones move every line below them
        const id = requestAnimationFrame(go);
        rafs.current.push(id);
        once = ed.onDidUpdateDiff(() => {
          once?.dispose();
          once = null;
          go();
        });
      }
    }
    return () => {
      once?.dispose();
      // at unmount the editor (and its decorations) are already gone
      if (!editorRef.current) return;
      origSet.clear();
      modSet.clear();
    };
  }, [loaded, answer, revealed, findMatches, findCurrent, findNonce, layout]);

  // Ctrl+F goes to the host's bar (issue 1656). CAPTURE, on the host: Monaco's
  // keybinding service listens on the editor's container below it, so this
  // runs first and Monaco's own find widget never opens.
  const onFindKey = useRef(props.onFindKey);
  onFindKey.current = props.onFindKey;
  const routesFind = !!props.onFindKey;
  useEffect(() => {
    const host = hostRef.current;
    if (!host || !routesFind) return;
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      // the KEY's position as well as its letter, so a non-Latin layout's
      // Ctrl+F is caught too
      if (e.code !== 'KeyF' && e.key !== 'f' && e.key !== 'F') return;
      e.preventDefault();
      e.stopPropagation();
      onFindKey.current?.();
    };
    host.addEventListener('keydown', onKey, true);
    return () => host.removeEventListener('keydown', onKey, true);
  }, [routesFind]);

  // ↑ / ↓ and the counter (#1384). The callback through a ref, so a host that
  // passes an inline arrow does not re-subscribe on every render.
  const onNav = useRef(props.onNav);
  onNav.current = props.onNav;
  const controlRef = props.controlRef;
  useEffect(() => {
    const ed = editorRef.current;
    if (!ed) return;
    let last: DiffNavState | null = null;
    const report = (): void => {
      const me = ed.getModifiedEditor();
      const model = me.getModel();
      const next: DiffNavState = model
        ? diffNavState(ed.getLineChanges(), me.getPosition()?.lineNumber ?? 1, model.getLineCount())
        : skippedNow.current
          ? { kind: 'skipped' }
          : { kind: 'pending' };
      if (last && sameDiffNavState(last, next)) return;
      last = next;
      onNav.current?.(next);
    };
    const subs = [
      ed.onDidUpdateDiff(report),
      ed.onDidChangeModel(report),
      ed.getModifiedEditor().onDidChangeCursorPosition(report),
    ];
    report();
    if (controlRef) {
      controlRef.current = {
        go: (direction) => ed.goToDiff(direction),
        lineInView: () => {
          const me = ed.getModifiedEditor();
          if (!me.getModel()) return null;
          const ranges = me.getVisibleRanges();
          const at = me.getPosition()?.lineNumber;
          if (at && ranges.some((r) => at >= r.startLineNumber && at <= r.endLineNumber)) return at;
          return ranges[0]?.startLineNumber ?? 1;
        },
      };
    }
    return () => {
      subs.forEach((d) => d.dispose());
      if (controlRef) controlRef.current = null;
    };
  }, [controlRef]);

  // How wide the DIFF is, which is not how wide the card is — a file list or a
  // toolbar takes its width off the front first. Measured rather than derived,
  // because the same body renders in a full-width card, a half-width one, a dock
  // panel and a popped-out window.
  useEffect(() => {
    const host = hostRef.current;
    // jsdom and older embedders have no ResizeObserver; without it the verdict
    // stays `false` and the preference is simply honoured — a degrade, not a
    // break (fail-open)
    if (!host || typeof ResizeObserver === 'undefined') return;
    const measure = (widthPx: number): void => {
      // A HIDDEN dockview tab observes 0×0 (`content.js` sets `display: none`
      // on the inactive panel). Treating that as a measurement would clear the
      // narrow verdict while the tab is away and paint one frame of two
      // columns on the way back — so a non-measurement leaves the last real
      // answer standing.
      if (widthPx > 0) setTooNarrow(isTooNarrowForColumns(Math.round(widthPx)));
    };
    const ro = new ResizeObserver((entries) => {
      measure(entries[0]?.contentRect.width ?? host.clientWidth);
    });
    ro.observe(host);
    measure(host.clientWidth);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    // global by design: monaco's standalone theme is per-page, and every diff
    // pane in a window is showing the same app theme anyway
    monaco.editor.setTheme(DIFF_THEME[props.colorScheme]);
  }, [props.colorScheme]);

  // Session find, delegated (P2-E17-02, §5.31). Monaco HAS a find — a good one,
  // with regex, whole-word, replace and match marks down the scrollbar — and
  // §5.31 names it as a thing not to reimplement. So Ctrl+F opens Monaco's widget
  // and our bar stays out of the way entirely.
  const findSlot = props.findSlot ?? 'diff';
  useEffect(() => {
    if (!props.cardId) return;
    // The editor is built on mount but no file is selected until the user
    // picks one, and a find over a model-less editor opens a widget that can
    // never match anything. `ready()` is what lets the provider grey the bar
    // with a reason instead of handing off into nothing.
    const modified = (): monaco.editor.ICodeEditor | null =>
      editorRef.current?.getModifiedEditor() ?? null;
    const surface: MonacoFindSurface = {
      kind: 'monaco',
      ready: (): boolean => !!modified()?.getModel(),
      // `lib/monaco-find`, shared with the document viewer's source body since
      // #533: two surfaces in this app are Monaco editors and both delegate
      // find to it, so the hand-off is written once.
      openFind: (term: string): boolean => openMonacoFind(modified(), term),
    };
    return publishFindSurface(findSurfaceKey(props.cardId, findSlot), surface);
  }, [props.cardId, findSlot]);

  useEffect(() => {
    if (!selected || !editorRef.current) return;
    let cancelled = false; // stale selections / editor disposed mid-load
    // ⚠️ TWO LOADERS, ONE EFFECT. `fileVersions` answers HEAD-vs-disk and nothing
    // else, so a commit comparison needs `fileVersionsAt` — and a missing side
    // comes back as an empty string, which is exactly what Monaco needs to render
    // an addition or a deletion (see `fileVersionsAt`'s own note).
    const load =
      left !== null && right !== null
        ? window.switchboard.git.fileVersionsAt(folder, selected, left, right)
        : window.switchboard.git.fileVersions(folder, selected);
    void load.then((answer) => {
      // #650: `v.original` off a refusal is `undefined`, and
      // `monaco.editor.createModel(undefined, ...)` is a throw inside a `.then`
      // nobody catches. Leaving the editor on its previous model is the inert
      // choice, and it matches what `cancelled` does one line down.
      const v = answered(answer);
      const ed = editorRef.current;
      if (cancelled || !ed || !v) return;
      const old = ed.getModel();
      // #1655: a file too large to load, or not text, is SAID rather than drawn.
      // The editor is emptied — not left on the previous file, which would sit
      // under a notice naming this one, and which `Ctrl+F` would still search —
      // and the restore line is consumed, because there is no line to go back to.
      //
      // ⚠️ **AND IT IS STILL STAMPED AS THE PLACE** (found in review): the stamp
      // below and the scroll handler both need a model, so without this a
      // remount — a dock move, a pop-out — reopens on the file BEFORE this one.
      if (v.skipped) {
        skippedNow.current = true;
        ed.setModel(null);
        old?.original.dispose();
        old?.modified.dispose();
        pendingLine.current = null;
        rememberDiffPlace(placeKey, { selected, line: 1 });
        setLoaded(null);
        setSkipped({ path: selected, skip: v.skipped });
        onSkipped.current?.(v.skipped, selected);
        findSurfaceChanged();
        return;
      }
      skippedNow.current = false;
      setSkipped(null);
      onSkipped.current?.(null, selected);
      // Same language on both sides — they are two versions of one file, and a
      // mismatch would colour the "before" pane differently from the "after".
      // Unknown extensions come back `plaintext`, which is what the pane did
      // for EVERY file before #191.
      const language = languageForPath(selected);
      ed.setModel({
        original: monaco.editor.createModel(v.original, language),
        modified: monaco.editor.createModel(v.modified, language),
      });
      old?.original.dispose();
      old?.modified.dispose();
      // what the comment folds are computed from (issue 1652) — the REAL text,
      // kept here because the original model may be carrying the folded one
      originalShown.current = v.original;
      setLoaded({ path: selected, original: v.original, modified: v.modified, language });
      // The find surface just became `ready()` (#1054): a bar that was opened
      // while this was loading is greyed, and nothing else would tell it.
      findSurfaceChanged();
      // Put the reader back where they were (#562). AFTER the model, because an
      // editor with no content clamps any offset to 0, and ONCE — the ref is
      // consumed, so a later re-selection of the same file opens at the top like
      // the fresh choice it is.
      //
      // By LINE, not by pixels: side-by-side inserts alignment view zones for
      // deleted lines after the async diff computation, and the layout mode is
      // workspace-wide (#532), so the same pixel offset is a different place in
      // either case. `getTopForLineNumber` asks the editor where that line is
      // NOW.
      const line = pendingLine.current;
      pendingLine.current = null;
      // one frame later: the editor has the model but has not laid it out yet
      const id = requestAnimationFrame(() => {
        const me = ed.getModifiedEditor();
        if (line && line > 1) me.setScrollTop(me.getTopForLineNumber(line));
        // ...and NOW stamp, with a model in and a real viewport to read. A file
        // picked and never scrolled is still a place — the common one — and this
        // is the first moment the answer is trustworthy.
        const top = me.getVisibleRanges()[0]?.startLineNumber;
        if (top) rememberDiffPlace(placeKey, { selected, line: top });
      });
      rafs.current.push(id);
    });
    return () => {
      cancelled = true;
    };
    // `reload` and `retries` are read nowhere in the body: they are here so that
    // a bump runs the load again for the same file (#1757, issue 1780)
  }, [selected, folder, placeKey, left, right, reload, retries]);

  /**
   * Record where the reader is, for the next mount (#562).
   *
   * On the MODIFIED editor: it is the side a reader follows, and in side-by-side
   * the two are scroll-synchronised anyway. Re-subscribed per selection because
   * the handler CLOSES OVER `selected` — the emitter itself survives a
   * `setModel` (it lives on the widget, not the view model), so this is about
   * the closure and not about the editor's lifetime.
   *
   * NOTHING IS STAMPED HERE ON ARRIVAL, and that is the review's finding: this
   * effect runs the moment `selected` changes, which is BEFORE the async
   * `fileVersions` round trip swaps the model. At that instant the editor is
   * still showing the PREVIOUS file — so stamping would file the old file's line
   * under the new file's name, and on a fresh mount it would stamp Monaco's
   * "no model" answer over the very place the mount is about to restore. The
   * load effect above stamps instead, once the model is in.
   */
  useEffect(() => {
    const ed = editorRef.current;
    if (!ed || !selected || !placeKey) return;
    const d = ed.getModifiedEditor().onDidScrollChange(() => {
      const top = ed.getModifiedEditor().getVisibleRanges()[0]?.startLineNumber;
      if (top) rememberDiffPlace(placeKey, { selected, line: top });
    });
    return () => d.dispose();
  }, [selected, placeKey]);

  // The editor's host stays MOUNTED under a notice and is only hidden: the editor
  // is built once per pane (see the first effect), and unmounting the host would
  // leave it rendering into a detached node. A hidden host measures 0×0, which
  // the narrow-pane observer already ignores.
  const notice = skipped !== null && !!selected;
  const openable = notice && source.kind === 'working-tree' && skipHasFileToOpen(skipped.skip);
  return (
    <>
      {notice && (
        <DiffSkipNotice
          skip={skipped.skip}
          file={skipped.path}
          onOpen={
            openable
              ? () => void window.switchboard.files.openFromReply(joinFolderPath(folder, skipped.path))
              : undefined
          }
          onRetry={
            // not between a click and its load: the notice still names the OLD
            // file then, and the button would read again the new one
            skipCanRetry(skipped.skip) && skipped.path === selected
              ? () => setRetries((n) => n + 1)
              : undefined
          }
        />
      )}
      <div
        ref={hostRef}
        className="monaco-diff"
        style={{ flex: 1, minInlineSize: 0, display: notice ? 'none' : undefined }}
      />
    </>
  );
}
