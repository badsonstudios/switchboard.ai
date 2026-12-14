// Every change in one scroll (E24 Git v2 item 9, §5.7) — screen 5.
//
// ⚠️ **THE SURFACE WE HAD NO EQUIVALENT OF**, and the design record says why it
// matters: *"this is the surface for reviewing what an agent just did — you read
// top to bottom instead of clicking seventeen files."* VS Code calls it
// `git.viewChanges`; §2.3 of the design record lists it as the one multi-file
// reading surface the field has and we did not.
//
// ⚠️ **AND IT IS THE ONE PANEL IN THIS EPIC THAT CAN COST SOMETHING IF IT IS
// WRONG.** Every expanded file is a real Monaco diff editor — the same object the
// Changes tab mounts exactly one of. Seventeen of them is seventeen models and
// seventeen tokenizers built in one frame, which is seconds of held main thread on
// a change set the size of this repository's own. So `lib/multi-file-diff.ts`
// decides, before anything mounts, which files start open; this component only
// draws that decision. The policy is pure and tested as a rule, for the reason
// every `lib/` module in this epic is.
//
// WHAT IS DELIBERATELY NOT HERE: the **＋ Stage all** and per-file **＋** that
// screen 5 draws. Both need the `git.write` capability, which is item 12 — and
// the owner's rule is that a control which does nothing is worse than no control.
// The slot they will occupy is built; they are absent rather than drawn dead.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { setDiffLayout, type DiffLayout } from '../lib/diff-layout';
import { WORKING_TREE_LEFT, WORKING_TREE_RIGHT } from '../lib/diff-panels';
import { openDiff } from '../lib/diff-open';
import { buildGroups, letterKey, type ScmRow } from '../lib/scm-groups';
import {
  applyToggles,
  planStack,
  stackTotals,
  type StackedFile,
  type StackPlan,
} from '../lib/multi-file-diff';
import { getGitStatus, refreshGitStatus, subscribeGitStatus } from '../lib/git-status-store';
import { gitPaneState } from '../lib/git-status';
import { getDiffViewToggle, subscribeDiffViewPrefs, toggleDiffViewToggle } from '../lib/diff-view-prefs';
import type { CommentFoldState } from '../lib/comment-only';
import { foldKind, parseGeneratedPaths } from '../lib/fold-classify';
import { getChangesFoldGenerated, subscribeChangesFoldGenerated } from '../lib/changes-fold-pref';
import { foldedGroups, toolbarNeed } from '../lib/diff-toolbar-fit';
import { MonacoDiff, type DiffFindMark, type DiffLayoutState } from './MonacoDiff';
import { RailGroupMenu, type RailGroupMenuItem } from './RailGroupMenu';
import { LETTER_INKS } from './ScmSidebar';
import { answered } from '../../../shared/ipc/refusal';
import {
  findSurfaceChanged,
  findSurfaceKey,
  publishFindSurface,
  type AllChangesFindSurface,
} from '../lib/find-surfaces';
import { openFindBar } from '../lib/find-bar-state';
import {
  hitsByFile,
  searchChanges,
  type AllChangesHit,
  type SearchableFile,
} from '../lib/allchanges-find';

/**
 * How tall one file's editor is.
 *
 * ⚠️ **A FIXED BOX PER FILE, BECAUSE A VERTICAL STACK CANNOT ASK MONACO TO SIZE
 * ITSELF.** Monaco's diff editor fills its container; in a scrolling column there
 * is no container height to fill, so without a number every editor collapses to
 * nothing. Auto-sizing to the content would mean measuring N editors after mount
 * and reflowing the whole column, which is the layout thrash this panel is budgeted
 * to avoid in the first place.
 *
 * So: a box scaled to the change, clamped at both ends. Small changes do not leave
 * a screen of blank; a large one gets its own inner scroll rather than a page of
 * column. The numbers are judgement, not measurement, and are named here so they
 * are one edit rather than a search.
 */
const ROW_PX = 19;
const MIN_EDITOR_PX = 140;
const MAX_EDITOR_PX = 460;
export function editorHeightPx(lines: number | null): number {
  // No count (untracked, binary) gets the minimum: there is nothing to scale by,
  // and guessing large would spend the most space on the least information.
  if (lines === null) return MIN_EDITOR_PX;
  // `+6` for the diff's own chrome and a little air, so a one-line change is not
  // a one-line box.
  return Math.min(MAX_EDITOR_PX, Math.max(MIN_EDITOR_PX, (lines + 6) * ROW_PX));
}

/**
 * The least the scope line ("working tree vs HEAD on main") is squeezed to
 * before a toolbar group folds into "…" instead (issue 1958) — the diff
 * panel's path floor, for the same reason: below it the words say nothing.
 */
const SCOPE_MIN_PX = 60;
/** "…" before it has ever been on screen to measure (one glyph and padding). */
const MORE_FALLBACK_PX = 26;

export function AllChangesView(props: {
  folder: string;
  colorScheme: 'light' | 'dark';
  poppedOut: boolean;
  onPopoutToggle: () => void;
  panelId: string;
  layoutPref: DiffLayout;
  /** the card this panel was opened from, for §5.24 attribution on a popped file */
  cardId?: string;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [body, setBody] = React.useState<DiffLayoutState>({
    layout: 'side-by-side',
    narrowed: false,
  });
  /**
   * The user's own folds, by file key.
   *
   * ⚠️ **A SET OF TOGGLES RATHER THAN A SET OF STATES, so the plan stays the
   * authority.** The plan is recomputed whenever the status refreshes; holding
   * absolute open/closed flags would mean a refresh either discarding the user's
   * folds or overriding its own budget. `applyToggles` flips the plan's answer,
   * which is the only arrangement where both keep meaning something.
   */
  const [toggled, setToggled] = React.useState<Set<string>>(() => new Set());
  /**
   * Hide comment-only changes (issue 1652) — the ONE view toggle this panel
   * draws, so the one that applies here (see `lib/diff-view-prefs`). The same
   * workspace preference as the diff panel's button: one habit, two surfaces.
   */
  const hideCommentOnly = React.useSyncExternalStore(subscribeDiffViewPrefs, () =>
    getDiffViewToggle('hideCommentOnly')
  );

  // ⚠️ **THE SHARED STATUS, WHICH IS ITEM 11'S WHOLE POINT.** This is the FOURTH
  // reader of `git:status`, and a fourth independent fetch would make "do these
  // surfaces agree?" a question of timing. `stats: true` because every row here
  // draws `+/−` AND because the collapse budget is computed from those numbers —
  // without them every file would have an unknown size and the panel would open
  // ten editors on a guess.
  const status = React.useSyncExternalStore(subscribeGitStatus, () => getGitStatus(props.folder));
  React.useEffect(() => {
    refreshGitStatus(props.folder, { stats: true });
  }, [props.folder]);

  const paneState = gitPaneState(status);
  const rows = React.useMemo((): ScmRow[] => {
    // ⚠️ **GROUP ORDER, NOT STATUS ORDER**, so the stack reads in the same order
    // as the sidebar beside it: conflicts, then staged, then unstaged, then
    // untracked. A panel whose reading order disagreed with the list it was opened
    // from would be two answers about one change set.
    return buildGroups(status).flatMap((g) => g.rows);
  }, [status]);

  // ── LOCKFILES AND GENERATED FILES START FOLDED (issue 1827) ─────────────
  //
  // The setting (on by default), and main's answer about which changed paths
  // `.gitattributes` marks generated. Lockfiles need no answer: they are known
  // by name, so they fold even when git could not say (fail-open).
  const foldOn = React.useSyncExternalStore(subscribeChangesFoldGenerated, getChangesFoldGenerated);
  // one string, so a status refresh that changed nothing asks nothing
  const pathsKey = React.useMemo(() => [...new Set(rows.map((r) => r.path))].sort().join('\0'), [rows]);
  const attrs = useGeneratedPaths(props.folder, pathsKey, foldOn);
  const kindOf = React.useMemo(
    () => (foldOn ? (row: ScmRow) => foldKind(row.path, attrs.generated) : undefined),
    [foldOn, attrs.generated]
  );
  /** the plan before the user's own folds — also what ⊟ / ⊞ computes against */
  const basePlan: StackPlan = React.useMemo(
    () => planStack(rows, undefined, undefined, kindOf),
    [rows, kindOf]
  );
  const plan: StackPlan = React.useMemo(() => applyToggles(basePlan, toggled), [basePlan, toggled]);
  const totals = React.useMemo(() => stackTotals(plan.files), [plan.files]);

  // ⚠️ THE SETTING CHANGED UNDER AN OPEN PANEL: every lockfile's and generated
  // file's PLANNED state just flipped, and a toggle flips the plan — so a file
  // the user had opened by hand would close. Their toggles on exactly those
  // files are dropped, which leaves each where the user put it as far as the
  // new plan allows; every other fold of theirs stands.
  const lastFoldOn = React.useRef(foldOn);
  React.useEffect(() => {
    if (lastFoldOn.current === foldOn) return;
    lastFoldOn.current = foldOn;
    setToggled((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set(prev);
      for (const row of rows) {
        if (foldKind(row.path, attrs.generated) !== null) next.delete(`${row.group}:${row.path}`);
      }
      return next;
    });
  }, [foldOn, rows, attrs.generated]);

  const toggle = (key: string): void =>
    setToggled((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  /**
   * Fold or unfold everything.
   *
   * ⚠️ **COMPUTED FROM THE PLAN AS IT IS, NOT TOGGLED.** "Collapse all" has to end
   * with everything closed whatever each file's current state — flipping every
   * toggle would open exactly the files that were shut.
   */
  const setAll = (collapse: boolean): void => {
    const next = new Set<string>();
    // a toggle is needed only where the PLAN's answer differs from the target —
    // the same classified plan the panel draws (issue 1827), so ⊞ opens a
    // folded lockfile like any other file
    for (const planned of basePlan.files) {
      if (planned.collapsed !== collapse) next.add(planned.key);
    }
    setToggled(next);
  };

  // ── FIND ACROSS EVERY FILE (issue 1656) ─────────────────────────────────
  //
  // ONE bar for the whole stack. The editors publish NO find surface of their
  // own (see the note on `MonacoDiff` below): this panel publishes one for all
  // of them, searches every file's TEXT — folded files included, which have no
  // editor — and hands each editor only the marks for its own file.
  //
  // Everything the surface reads, it reads through a ref: it is published once
  // per panel, and a provider holding a stale plan would open the wrong file.
  const planRef = React.useRef(plan);
  planRef.current = plan;
  const basePlanRef = React.useRef(basePlan);
  basePlanRef.current = basePlan;
  const statusRef = React.useRef(status);
  statusRef.current = status;
  const searchable = paneState?.kind === 'files' && attrs.ready && plan.files.length > 0;
  const searchableRef = React.useRef(searchable);
  searchableRef.current = searchable;
  const bodyRef = React.useRef<HTMLDivElement | null>(null);
  const [marks, setMarks] = React.useState<FindMarks | null>(null);
  /** which file to bring into view, after the render that may have opened it */
  const [scrollTo, setScrollTo] = React.useState<{ key: string; nonce: number } | null>(null);
  const searchRound = React.useRef(0);
  const stepNonce = React.useRef(0);
  /**
   * What the stack's changes look like — every file and its counts. When it
   * changes under an open bar the agent has edited something, the hits name
   * lines that have moved, and `generation` tells the bar to search again.
   */
  const changeKey = React.useMemo(
    () =>
      plan.files
        .map((f) => [f.key, f.row.stat?.insertions ?? '', f.row.stat?.deletions ?? ''].join(SEP))
        .join(SEP + SEP),
    [plan.files]
  );
  const generation = React.useRef(0);
  const lastChangeKey = React.useRef(changeKey);
  React.useEffect(() => {
    if (lastChangeKey.current === changeKey) return;
    lastChangeKey.current = changeKey;
    generation.current += 1;
    findSurfaceChanged();
  }, [changeKey]);
  /**
   * Each file's two sides, read once per STATUS: typing a word is several
   * searches, and none of them should re-read forty files. A new status (the
   * agent changed something) starts the cache over.
   */
  const texts = React.useRef<{ status: unknown; byPath: Map<string, Promise<LoadedSides>> }>({
    status: null,
    byPath: new Map(),
  });
  const folder = props.folder;

  React.useEffect(() => {
    const surface: AllChangesFindSurface = {
      kind: 'allchanges',
      ready: () => searchableRef.current,
      search: async (query) => {
        const mine = ++searchRound.current;
        const files = planRef.current.files;
        if (texts.current.status !== statusRef.current) {
          texts.current = { status: statusRef.current, byPath: new Map() };
        }
        const cache = texts.current.byPath;
        const read = (path: string): Promise<LoadedSides> => {
          let p = cache.get(path);
          if (!p) {
            p = loadSides(folder, path);
            cache.set(path, p);
          }
          return p;
        };
        const loaded = await mapLimited(files, READS_AT_ONCE, (f) => read(f.row.path));
        // a newer search (or a close) has taken over; its answer is the one
        if (mine !== searchRound.current) return null;
        // nothing could be read at all is "could not look", not "no matches"
        if (files.length > 0 && loaded.every((l) => l === 'failed')) return null;
        const input: SearchableFile[] = files.map((f, i) => {
          const l = loaded[i];
          return { key: f.key, path: f.row.path, sides: typeof l === 'string' ? null : l };
        });
        const res = searchChanges(input, query);
        setMarks({ byFile: hitsByFile(res.hits), current: null, nonce: 0 });
        return res;
      },
      reveal: (hit: AllChangesHit) => {
        const shown = planRef.current.files.find((f) => f.key === hit.fileKey);
        if (!shown) return false; // the file left the stack since the search
        if (shown.collapsed) {
          // OPEN it, idempotently against the plan: two quick steps into one
          // folded file must not toggle it open and then shut again
          setToggled((prev) => {
            const planned = basePlanRef.current.files.find((f) => f.key === hit.fileKey);
            if (!planned) return prev;
            const needsToggle = planned.collapsed;
            if (prev.has(hit.fileKey) === needsToggle) return prev;
            const next = new Set(prev);
            if (needsToggle) next.add(hit.fileKey);
            else next.delete(hit.fileKey);
            return next;
          });
        }
        stepNonce.current += 1;
        const nonce = stepNonce.current;
        setMarks((prev) => ({ byFile: prev?.byFile ?? new Map<string, AllChangesHit[]>(), current: hit, nonce }));
        setScrollTo({ key: hit.fileKey, nonce });
        return true;
      },
      clear: () => {
        searchRound.current += 1;
        setMarks(null);
        setScrollTo(null);
      },
      generation: () => generation.current,
    };
    return publishFindSurface(findSurfaceKey(props.panelId, 'allchanges'), surface);
  }, [props.panelId, folder]);

  // `ready()` is a plain read nobody subscribes to — a bar opened while the
  // status was loading would stay greyed (#1054's lesson). This is the nudge.
  React.useEffect(() => {
    findSurfaceChanged();
  }, [searchable]);

  // Bring the file's STICKY HEADING into view, after the render that opened it.
  // Only when it is not already wholly on screen, so stepping between matches
  // in one file leaves the stack where it is and the editor does the moving.
  React.useEffect(() => {
    const body = bodyRef.current;
    if (!scrollTo || !body) return;
    // by data attribute rather than a selector built from the key: a path can
    // hold any character a selector would need escaped
    const block = [...body.querySelectorAll<HTMLElement>('.all-changes-file')].find(
      (el) => el.dataset.key === scrollTo.key
    );
    if (!block) return;
    const view = body.getBoundingClientRect();
    const at = block.getBoundingClientRect();
    // the NEAREST move: a block starting above the view is brought to its top;
    // one running off the bottom is raised just enough, never past its own
    // heading — so stepping inside one tall file leaves the stack still
    if (at.top < view.top) body.scrollTop += at.top - view.top;
    else if (at.bottom > view.bottom) body.scrollTop += Math.min(at.top - view.top, at.bottom - view.bottom);
  }, [scrollTo]);

  // Ctrl+F inside one of the editors opens THIS bar, not Monaco's per-file one
  const panelId = props.panelId;
  const onFindKey = React.useCallback(() => openFindBar(panelId), [panelId]);

  // ── FOLDING INTO "…" IN A NARROW PANEL (issue 1958) ─────────────────────
  //
  // The single-file diff toolbar's rule (`lib/diff-toolbar-fit`, #1384), so the
  // two diff surfaces behave alike. Before this the row had no fit at all: it
  // is end-aligned and does not wrap, so in a narrow panel it overflowed off
  // its START edge and the title and totals were drawn under the neighbouring
  // panel (or outside a popped-out window).
  //
  // FOLD, NOT WRAP, for a second reason too: the find bar (issue 1656) is
  // placed at a fixed offset under a one-row toolbar.
  //
  // Groups, in fold order: the comment-only toggle, then the layout pair.
  // Never folded: the title, the totals, ⊟ / ⊞ and pop-out. The scope line is
  // the part that truncates, as the path does in the diff panel. When even
  // everything folded does not fit, `tight` lets the title and the totals give
  // way too — the document header's last resort (#1408) — so nothing is ever
  // pushed out of the panel.
  //
  // The component only MEASURES; each group's width is remembered from the last
  // time it was on screen, because a folded group cannot be measured.
  const barRef = React.useRef<HTMLDivElement | null>(null);
  const titleRef = React.useRef<HTMLSpanElement | null>(null);
  const totalsRef = React.useRef<HTMLSpanElement | null>(null);
  const toggleGroupRef = React.useRef<HTMLSpanElement | null>(null);
  const layoutGroupRef = React.useRef<HTMLSpanElement | null>(null);
  const foldAllRef = React.useRef<HTMLButtonElement | null>(null);
  const popRef = React.useRef<HTMLButtonElement | null>(null);
  const moreRef = React.useRef<HTMLButtonElement | null>(null);
  // The layout pair's width is remembered PER STATE OF ITS NOTE (review): the
  // too-narrow note comes and goes with the files' width, so one number
  // measured with the note would keep the pair folded after the note has gone.
  // Never measured in a state = 0, which unfolds it so this same layout pass
  // can measure it, and a wrong guess folds back before paint.
  const groupWidths = React.useRef({ toggle: 0, layout: { note: 0, plain: 0 }, more: 0 });
  const narrowedRef = React.useRef(body.narrowed);
  narrowedRef.current = body.narrowed;
  const [folded, setFolded] = React.useState(0);
  const [tight, setTight] = React.useState(false);
  const measureBar = React.useCallback((): void => {
    const bar = barRef.current;
    const view = bar?.ownerDocument.defaultView;
    if (!bar || !view) return;
    // A hidden dockview tab observes 0×0: not a measurement, and remembering
    // its zeros would tell the rule a folded group costs nothing to unfold.
    if (!(bar.clientWidth > 0)) return;
    const cs = view.getComputedStyle(bar);
    const px = (v: string): number => Number.parseFloat(v) || 0;
    const w = (el: HTMLElement | null): number => (el ? el.getBoundingClientRect().width : 0);
    // The WANTED width of a part that `tight` lets truncate, not its box: once
    // it shrinks its box is whatever was left, and deciding from that would
    // un-tighten, overflow, and tighten again on every frame.
    const wanted = (el: HTMLElement | null): number => (el ? Math.max(w(el), el.scrollWidth) : 0);
    const widths = groupWidths.current;
    if (toggleGroupRef.current) widths.toggle = w(toggleGroupRef.current);
    const noteState = narrowedRef.current ? 'note' : 'plain';
    if (layoutGroupRef.current) widths.layout[noteState] = w(layoutGroupRef.current);
    if (moreRef.current) widths.more = w(moreRef.current);
    const present = [titleRef.current, totalsRef.current, foldAllRef.current, popRef.current].filter(
      (el): el is HTMLElement => el !== null
    );
    const input = {
      room: bar.clientWidth - px(cs.paddingInlineStart) - px(cs.paddingInlineEnd),
      fixed: present.reduce((n, el) => n + wanted(el), 0),
      fixedCount: present.length,
      groups: [widths.toggle, widths.layout[noteState]],
      more: widths.more || MORE_FALLBACK_PX,
      gap: px(cs.columnGap),
      pathMin: SCOPE_MIN_PX,
    };
    const next = foldedGroups(input);
    if (next === null) return;
    setFolded(next);
    // Everything folded and the scope already at its floor still too wide: the
    // scope empties, then the title, then the totals, before a button moves.
    setTight(next === input.groups.length && toolbarNeed(input, next) > input.room);
  }, []);
  // Every render: the totals, the narrow note and a pressed toggle going bold
  // all change widths without changing the toolbar's box, so a ResizeObserver
  // alone would miss them. Cheap, and the setters bail on an equal value.
  React.useLayoutEffect(() => {
    measureBar();
  });
  React.useEffect(() => {
    const bar = barRef.current;
    if (!bar || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measureBar());
    ro.observe(bar);
    return () => ro.disconnect();
  }, [measureBar]);

  const [menuAt, setMenuAt] = React.useState<{ x: number; y: number } | null>(null);
  const closeMenu = React.useCallback((restoreFocus: boolean): void => {
    setMenuAt(null);
    if (restoreFocus) moreRef.current?.focus();
  }, []);
  // Unfolding while the menu is open would leave it listing the wrong things.
  React.useEffect(() => {
    if (folded === 0) setMenuAt(null);
  }, [folded]);

  // The menu hands focus placement to its caller: back to "…", or a keyboard
  // user who pressed Enter on an item is left on <body> (#1384's review). If
  // the choice unfolded the row and "…" is gone, the toolbar's first button.
  const refocus = (): void => {
    (moreRef.current ?? barRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)'))?.focus();
  };
  const menuItems: RailGroupMenuItem[] = [];
  if (folded >= 1) {
    menuItems.push({
      id: 'hideCommentOnly',
      label: t('diff.hideCommentOnly'),
      title: t('diff.hideCommentOnlyHint'),
      can: true,
      checked: hideCommentOnly,
      toggle: true,
      run: () => {
        toggleDiffViewToggle('hideCommentOnly');
        refocus();
      },
    });
  }
  if (folded >= 2) {
    (['side-by-side', 'inline'] as const).forEach((mode: DiffLayout, i) => {
      menuItems.push({
        id: `layout-${mode}`,
        label: t(mode === 'side-by-side' ? 'diff.sideBySide' : 'diff.inline'),
        can: true,
        checked: props.layoutPref === mode,
        // the too-narrow note travels with the pair it explains
        ...(i === 0 && body.narrowed ? { heading: t('diff.tooNarrowNote') } : {}),
        ...(i === 0 && !body.narrowed ? { divider: true } : {}),
        run: () => {
          setDiffLayout(mode);
          refocus();
        },
      });
    });
  }

  return (
    <div
      className="all-changes-view"
      style={{
        blockSize: '100%',
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--card-bg)',
        minInlineSize: 0,
      }}
    >
      <div
        ref={barRef}
        className="diff-toolbar all-changes-toolbar"
        role="group"
        aria-label={t('diff.layoutLabel')}
        data-tight={tight ? 'true' : undefined}
      >
        {/* Layout (what shrinks, and when) is in `tokens.css`, not inline: the
            `tight` state below has to be able to override it (issue 1958). */}
        <span ref={titleRef} className="all-changes-title">
          {t('allChanges.title')}
        </span>
        {/* What is being compared, said in words. A panel called "All changes"
            that did not say WHICH changes would be the same ambiguity the History
            tab's empty states were corrected for. */}
        <span className="all-changes-scope">
          {status?.branch
            ? t('allChanges.scopeBranch', { branch: status.branch })
            : t('allChanges.scope')}
        </span>
        {paneState?.kind === 'files' && (
          <span ref={totalsRef} className="all-changes-totals">
            {/* ⚠️ ABSENT IS NOT ZERO, the standing rule: with nothing countable the
                bar draws the FILE count and no line numbers, rather than `+0 −0`
                over a stack full of binaries. */}
            {totals.insertions > 0 || totals.deletions > 0
              ? t('allChanges.totals', {
                  plus: totals.insertions,
                  minus: totals.deletions,
                  count: totals.files,
                })
              : // `scm.filesAtLeast` already exists and already hedges — the
                // sidebar's totals bar says exactly this when nothing could be
                // counted, and a second wording for one fact would be a second
                // thing to keep true.
                t(totals.partial ? 'scm.filesAtLeast' : 'scm.files', { count: totals.files })}
          </span>
        )}
        {/* The layout pair and its too-narrow note: folds SECOND. */}
        {folded < 2 && (
          <span ref={layoutGroupRef} className="diff-group">
            {body.narrowed && <span className="diff-narrow-note">{t('diff.tooNarrowNote')}</span>}
            {(['side-by-side', 'inline'] as const).map((mode: DiffLayout) => {
              const reason = mode === 'side-by-side' && body.narrowed ? t('diff.tooNarrow') : undefined;
              return (
                <button
                  key={mode}
                  type="button"
                  className="diff-btn"
                  data-testid={`all-changes-layout-${mode}`}
                  aria-pressed={props.layoutPref === mode}
                  aria-label={reason}
                  title={reason}
                  onClick={() => setDiffLayout(mode)}
                >
                  {t(mode === 'side-by-side' ? 'diff.sideBySide' : 'diff.inline')}
                </button>
              );
            })}
          </span>
        )}
        {/* The view toggle: folds FIRST, as the diff panel's toggles do. */}
        {folded < 1 && (
          <span ref={toggleGroupRef} className="diff-group">
            <button
              type="button"
              className="diff-btn"
              data-testid="all-changes-toggle-hideCommentOnly"
              aria-pressed={hideCommentOnly}
              title={t('diff.hideCommentOnlyHint')}
              onClick={() => toggleDiffViewToggle('hideCommentOnly')}
            >
              {t('diff.hideCommentOnly')}
            </button>
          </span>
        )}
        {folded > 0 && (
          <button
            ref={moreRef}
            type="button"
            className="diff-btn"
            data-testid="all-changes-more"
            title={t('diff.more')}
            aria-label={t('diff.more')}
            aria-haspopup="menu"
            aria-expanded={menuAt !== null}
            // the menu closes itself on any pointerdown in its window; without
            // this the press that opened it would be the press that shut it
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              if (menuAt) return closeMenu(false);
              const r = e.currentTarget.getBoundingClientRect();
              setMenuAt({ x: r.left, y: r.bottom });
            }}
          >
            {t('diff.moreIcon')}
          </button>
        )}
        {/* ⊟ / ⊞ — one control, two directions, like the pop-out below it. Absent
            with nothing to fold, because a control that does nothing is the thing
            this epic keeps refusing to draw. */}
        {plan.files.length > 0 && (
          <button
            ref={foldAllRef}
            type="button"
            className="diff-btn"
            data-testid="all-changes-fold"
            title={plan.allCollapsed ? t('allChanges.expandAll') : t('allChanges.collapseAll')}
            aria-label={plan.allCollapsed ? t('allChanges.expandAll') : t('allChanges.collapseAll')}
            onClick={() => setAll(!plan.allCollapsed)}
          >
            {plan.allCollapsed ? t('allChanges.expandAllIcon') : t('allChanges.collapseAllIcon')}
          </button>
        )}
        <button
          ref={popRef}
          type="button"
          className="diff-btn"
          data-testid="all-changes-popout"
          title={props.poppedOut ? t('diff.dockBack') : t('diff.popOut')}
          aria-label={props.poppedOut ? t('diff.dockBack') : t('diff.popOut')}
          onClick={props.onPopoutToggle}
        >
          {props.poppedOut ? t('document.icon.dockBack') : t('document.icon.popOut')}
        </button>
      </div>
      {menuAt && menuItems.length > 0 && (
        <RailGroupMenu
          x={menuAt.x}
          y={menuAt.y}
          label={t('diff.more')}
          items={menuItems}
          onClose={closeMenu}
          testId="all-changes-menu"
        />
      )}

      <div
        ref={bodyRef}
        className="all-changes-body"
        style={{ flex: 1, minBlockSize: 0, overflowY: 'auto', overflowX: 'hidden' }}
      >
        {/* The same four states the sidebar and the History tab draw, in the same
            order and from the same one decision in `lib/git-status` — an unreadable
            repository must never read as a clean one. */}
        {/* Also while the FIRST answer about generated files is out (issue
            1827): drawing the stack before it would mount an editor for a
            generated file and then fold it. Later refreshes keep the last
            answer instead, so this is once per panel, and short. */}
        {(paneState === null || (paneState.kind === 'files' && !attrs.ready)) && (
          <div style={{ padding: 10, color: 'var(--muted)', fontSize: 11 }}>{t('diff.loading')}</div>
        )}
        {paneState?.kind === 'unreadable' && (
          <div style={{ padding: 10, color: 'var(--status-crashed-ink)', fontSize: 11 }}>
            {t('diff.unreadable', { reason: paneState.reason })}
          </div>
        )}
        {paneState?.kind === 'not-repo' && (
          <div style={{ padding: 10, color: 'var(--muted)', fontSize: 11 }}>{t('diff.notRepo')}</div>
        )}
        {paneState?.kind === 'clean' && (
          <div style={{ padding: 10, color: 'var(--muted)', fontSize: 11 }}>{t('diff.clean')}</div>
        )}
        {/* ⚠️ A STACK OF NOTHING BUT CLOSED HEADERS LOOKS BROKEN, so it says why
            once, at the top. Reachable with a single file bigger than the whole
            budget, which is an ordinary generated-file commit. */}
        {paneState?.kind === 'files' && attrs.ready && plan.allCollapsed && (
          <div
            className="all-changes-all-folded"
            style={{ padding: '6px 8px', color: 'var(--muted)', fontSize: 10.5 }}
          >
            {t('allChanges.allFolded', { count: plan.files.length })}
          </div>
        )}
        {paneState?.kind === 'files' &&
          attrs.ready &&
          plan.files.map((f) => (
            <FileBlock
              key={f.key}
              file={f}
              folder={props.folder}
              cardId={props.cardId}
              colorScheme={props.colorScheme}
              onToggle={() => toggle(f.key)}
              onLayout={setBody}
              hideCommentOnly={hideCommentOnly}
              findMatches={marks?.byFile.get(f.key)}
              findCurrent={marks?.current?.fileKey === f.key ? marks.current : null}
              findNonce={marks?.current?.fileKey === f.key ? marks.nonce : 0}
              onFindKey={onFindKey}
            />
          ))}
      </div>
    </div>
  );
}

/** The panel's find answer, as the editors are handed it (issue 1656). */
interface FindMarks {
  byFile: Map<string, AllChangesHit[]>;
  /** the match the bar is on, or null before the first step */
  current: AllChangesHit | null;
  /** bumped per step, so the editor scrolls to a match it is already on */
  nonce: number;
}

/** One file's two sides, or why there are none: too large / not text, or no answer at all. */
type LoadedSides = { original: string; modified: string } | 'skipped' | 'failed';

/** NUL: the one character a path cannot hold, so no two stacks share a key */
const SEP = String.fromCharCode(0);

/** How many files are read at once — enough to be quick, few enough not to flood main. */
const READS_AT_ONCE = 4;

/**
 * Read one file's two sides through the same call its editor uses, so what is
 * searched is what is drawn. Fail-open: no bridge, a refusal or a throw is
 * `failed`, and the search counts the file instead of throwing.
 */
async function loadSides(folder: string, path: string): Promise<LoadedSides> {
  const git = (
    globalThis as {
      switchboard?: { git?: { fileVersions?: (folder: string, path: string) => Promise<unknown> } };
    }
  ).switchboard?.git;
  if (typeof git?.fileVersions !== 'function') return 'failed';
  try {
    const v = answered(await git.fileVersions(folder, path)) as
      | { original?: unknown; modified?: unknown; skipped?: unknown }
      | undefined;
    if (!v || typeof v !== 'object') return 'failed';
    if (v.skipped) return 'skipped';
    if (typeof v.original !== 'string' || typeof v.modified !== 'string') return 'failed';
    return { original: v.original, modified: v.modified };
  } catch {
    return 'failed';
  }
}

/** `items.map(fn)` with at most `limit` in flight, answers in input order. */
async function mapLimited<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next;
      next += 1;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** What the panel knows about generated files in this change set (issue 1827). */
interface GeneratedAnswer {
  /** the paths `.gitattributes` marks generated, as of the last answer */
  generated: ReadonlySet<string>;
  /** the first answer is in (or there is nothing to ask), so the stack may draw */
  ready: boolean;
}

const NONE: ReadonlySet<string> = new Set();

/**
 * Ask main which changed paths are marked generated — once per change set,
 * and only while the setting is on.
 *
 * FAIL-OPEN at every step: no bridge, a refusal, a rejection or a `null` (git
 * could not say) all leave an empty set, so lockfiles still fold by name and
 * nothing else changes. A superseded answer is dropped, not written over a
 * fresher one. The LAST answer stands while a new one is out, so a status
 * refresh never puts the stack back behind "Loading".
 */
function useGeneratedPaths(
  folder: string,
  /** the changed paths, NUL-joined (NUL is the one byte a path cannot hold) */
  pathsKey: string,
  on: boolean
): GeneratedAnswer {
  const [state, setState] = React.useState<{ folder: string; generated: ReadonlySet<string>; answered: boolean }>(
    () => ({ folder, generated: NONE, answered: false })
  );
  const round = React.useRef(0);
  React.useEffect(() => {
    const mine = ++round.current;
    const settle = (generated: ReadonlySet<string> | null): void => {
      if (round.current !== mine) return;
      setState((prev) => ({
        folder,
        // `null` = learned nothing: keep what this folder already knew
        generated: generated ?? (prev.folder === folder ? prev.generated : NONE),
        answered: true,
      }));
    };
    const bridge = (
      globalThis as {
        switchboard?: { git?: { generatedPaths?: (folder: string, paths: readonly string[]) => Promise<unknown> } };
      }
    ).switchboard?.git;
    const paths = pathsKey === '' ? [] : pathsKey.split('\0');
    if (!on || paths.length === 0 || typeof bridge?.generatedPaths !== 'function') {
      settle(null);
      return;
    }
    void bridge
      .generatedPaths(folder, paths)
      .then((raw) => settle(Array.isArray(raw) ? parseGeneratedPaths(raw) : null))
      .catch(() => settle(null));
  }, [folder, pathsKey, on]);
  const mineNow = state.folder === folder;
  return {
    generated: mineNow ? state.generated : NONE,
    ready: !on || (mineNow && state.answered),
  };
}

/** One file in the stack: a sticky header, and its diff if it is open. */
function FileBlock(props: {
  file: StackedFile;
  folder: string;
  cardId?: string;
  colorScheme: 'light' | 'dark';
  onToggle: () => void;
  onLayout: (s: DiffLayoutState) => void;
  hideCommentOnly: boolean;
  /** this file's find matches, the one the bar is on, and its step (issue 1656) */
  findMatches?: readonly DiffFindMark[];
  findCurrent?: DiffFindMark | null;
  findNonce?: number;
  onFindKey: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const f = props.file;
  /** what the editor reported about comment-only hunks (issue 1652) */
  const [folds, setFolds] = React.useState<CommentFoldState>({ hidden: 0, wholeFile: false });
  const row = f.row;
  const statusWord = t(`scm.letter.${letterKey(row.letter)}`);
  /**
   * The file was too large or not text, and its diff is a one-line notice
   * (#1655) — one more reason in the same style as the folded lines below, so
   * its box shrinks to fit the line rather than holding 140 px of nothing.
   */
  const [skipped, setSkipped] = React.useState(false);
  const onSkipped = React.useCallback((skip: unknown) => setSkipped(skip !== null), []);
  return (
    <div className="all-changes-file" data-path={row.path} data-group={row.group} data-key={f.key}>
      {/* STICKY, which is screen 5's own word for it: scrolling through a long
          diff must never leave you unable to see which file you are in. */}
      <div
        className="all-changes-head"
        style={{
          position: 'sticky',
          insetBlockStart: 0,
          zIndex: 1,
          display: 'flex',
          gap: 5,
          alignItems: 'center',
          background: 'var(--card-bg)',
          borderBlockEnd: '1px solid var(--border)',
          padding: '3px 6px',
          minInlineSize: 0,
        }}
      >
        <button
          type="button"
          className="all-changes-toggle"
          aria-expanded={!f.collapsed}
          aria-label={t('allChanges.fileLabel', { name: row.name, status: statusWord })}
          onClick={props.onToggle}
          style={{
            flex: 1,
            minInlineSize: 0,
            display: 'flex',
            gap: 5,
            alignItems: 'baseline',
            background: 'transparent',
            border: 'none',
            color: 'var(--text)',
            cursor: 'pointer',
            padding: 0,
            fontSize: 11,
            textAlign: 'left',
          }}
        >
          <span aria-hidden="true" style={{ flexShrink: 0, color: 'var(--muted)' }}>
            {f.collapsed ? t('scm.caretClosed') : t('scm.caretOpen')}
          </span>
          <span
            className={`scm-letter scm-letter-${letterKey(row.letter)}`}
            aria-hidden="true"
            style={{
              flexShrink: 0,
              inlineSize: 10,
              textAlign: 'center',
              color: LETTER_INKS[row.letter] ?? LETTER_INKS.M,
              fontFamily: 'var(--font-mono)',
              fontWeight: 600,
              fontSize: 10,
            }}
          >
            {row.letter}
          </span>
          {/* Name first, directory after and dimmed — design §1.2 cause 2, the
              same rule the sidebar row follows and for the same reason. */}
          <span className="all-changes-name" style={{ flexShrink: 0, fontWeight: 600 }}>
            {row.name}
          </span>
          {row.dir !== '' && (
            <span
              className="all-changes-dir"
              style={{
                flex: 1,
                minInlineSize: 0,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                direction: 'rtl',
                textAlign: 'left',
                color: 'var(--muted)',
                fontSize: 10,
              }}
            >
              {t('diff.pathIsolated', { path: row.dir })}
            </span>
          )}
        </button>
        <span
          className="all-changes-stat"
          style={{ flexShrink: 0, fontFamily: 'var(--font-mono)', fontSize: 9.5 }}
        >
          {/* Absent is not zero, once more: an untracked or binary file draws its
              word, never a pair of noughts. */}
          {row.stat?.binary ? (
            <span style={{ color: 'var(--muted)' }}>{t('scm.binary')}</span>
          ) : row.stat ? (
            <>
              {/* `n`, not `count` — `scm.plus` is a plain `+{n}` and not a
                  plural, so a `count` placeholder leaves the template on screen
                  verbatim. Exactly how a test caught this. */}
              <span style={{ color: 'var(--diff-added)' }}>
                {t('scm.plus', { n: row.stat.insertions })}
              </span>{' '}
              <span style={{ color: 'var(--diff-removed)' }}>
                {t('scm.minus', { n: row.stat.deletions })}
              </span>
            </>
          ) : null}
        </span>
        {/* "comments only" (issue 1652): every hunk of this file is comments, so
            it can be read last. Only while the toggle is on and the file is
            open — the classification is the editor's, and a folded file has
            no editor. */}
        {props.hideCommentOnly && !f.collapsed && folds.wholeFile && (
          <span
            className="diff-comments-only-tag"
            data-testid="all-changes-comments-only"
            title={t('diff.commentsOnlyHint')}
          >
            {t('diff.commentsOnly')}
          </span>
        )}
        {/* ⧉ — this one file in its own panel. The `gitdiff-` family from item 5,
            reached through the same seam the sidebar uses, so there is one route
            to a single-file diff rather than two. */}
        <button
          type="button"
          className="diff-btn"
          data-testid="all-changes-file-popout"
          title={t('diff.openInPanel', { file: row.path })}
          aria-label={t('diff.openInPanel', { file: row.path })}
          onClick={() =>
            openDiff({
              folder: props.folder,
              path: row.path,
              left: WORKING_TREE_LEFT,
              right: WORKING_TREE_RIGHT,
              attributionCardId: props.cardId,
            })
          }
        >
          {t('diff.openInPanelIcon')}
        </button>
      </div>
      {f.collapsed ? (
        <button
          type="button"
          className="all-changes-folded"
          data-reason={f.reason ?? 'you'}
          onClick={props.onToggle}
          style={{
            inlineSize: '100%',
            background: 'transparent',
            border: 'none',
            color: 'var(--muted)',
            cursor: 'pointer',
            padding: '5px 8px 7px 24px',
            fontSize: 10,
            textAlign: 'left',
          }}
        >
          {/* ⚠️ **IT SAYS WHY IT IS CLOSED, and the three reasons are three
              different sentences.** "This file is enormous" and "the panel ran out
              above you" are not the same fact about the user's project, and a
              single "collapsed" would make the budget look arbitrary. A file the
              USER folded gets no explanation, because none is owed. */}
          {f.reason === 'lockfile'
            ? t('allChanges.foldedLockfile')
            : f.reason === 'generated'
              ? t('allChanges.foldedGenerated')
              : f.reason === 'huge'
                ? t('allChanges.foldedHuge', { count: f.lines ?? 0 })
                : f.reason === 'budget'
                  ? t('allChanges.foldedBudget')
                  : f.reason === 'count'
                    ? t('allChanges.foldedCount')
                    : t('allChanges.foldedByYou')}
        </button>
      ) : (
        <div
          className="all-changes-editor"
          style={{
            blockSize: skipped ? 'auto' : editorHeightPx(f.lines),
            display: 'flex',
            minInlineSize: 0,
          }}
        >
          {/* ⚠️ **NO `cardId` AND NO `findSlot`, DELIBERATELY, AND IT IS NOT AN
              OVERSIGHT.** `MonacoDiff` publishes itself as a card's find surface
              under one slot key; N editors in one panel sharing a key means the
              last to mount silently wins and `Ctrl+F` reaches a file the user is
              not looking at. FIND REACHES THIS PANEL SINCE ISSUE 1656, and the
              rule above is why it is ONE surface published by the panel rather
              than one per editor: the panel searches every file (folded ones
              too) and hands this editor only its own marks, and `onFindKey`
              sends Ctrl+F typed inside it to the panel's bar.
              `placeKey` is per file, so each editor remembers its own place. */}
          <MonacoDiff
            source={{ kind: 'working-tree', folder: props.folder, path: row.path }}
            colorScheme={props.colorScheme}
            placeKey={`allchanges:${props.folder}:${f.key}`}
            onLayout={props.onLayout}
            onSkipped={onSkipped}
            hideCommentOnly={props.hideCommentOnly}
            onCommentFolds={setFolds}
            findMatches={props.findMatches}
            findCurrent={props.findCurrent}
            findNonce={props.findNonce}
            onFindKey={props.onFindKey}
          />
        </div>
      )}
    </div>
  );
}
