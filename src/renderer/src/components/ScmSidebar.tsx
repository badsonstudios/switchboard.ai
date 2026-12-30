// The source-control sidebar (E24 Git v2 items 6 and 7, §5.7) — screen 1.
//
// ⚠️ **THIS REPLACES A FLAT 200px LIST, AND THE OWNER'S WORDS FOR THAT LIST WERE
// "everything's kind of just smashed together".** Design record §1.2 names four
// causes in weight order; this file is the answer to three of them:
//
//  1. **No resource groups** — staged, unstaged, untracked and conflicted were one
//     undifferentiated list, told apart only by a three-letter word chip in 9px
//     mono. Now: four collapsible groups, each with its own count and its own
//     actions, in VS Code's own `scmResourceGroup` vocabulary.
//  2. **The path truncated the wrong end** — the rail cut off the basename, which
//     is the only part that identifies a file. Now: name first, directory dimmed
//     after it, and the directory is what is allowed to be lost.
//  4. **The header said nothing** — `GitStatus` has carried `branch`, `ahead` and
//     `behind` since it was written and NO CONSUMER HAD EVER READ ONE OF THEM.
//     Now the header reads all three, and a totals bar reads the numbers item 7
//     added.
//
// Cause 3 ("nowhere to put a diff but inside the tab") was item 5, and the ⧉ on
// each row is what reaches it.
//
// The grouping, the letters and the totals are all `lib/scm-groups.ts` — pure, and
// tested as rules. What is here is paint, keys, and which verbs exist.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { gitPaneState, type GitStatusDto } from '../lib/git-status';
import {
  buildGroups,
  letterKey,
  scmTotals,
  type ScmGroupKind,
  type ScmRow,
} from '../lib/scm-groups';
import { buildScmTree } from '../lib/scm-tree';
import { answered } from '../../../shared/ipc/refusal';
import { inSubmodule, isExpandableSubmodule, shortSha, submodulePaneState } from '../lib/git-submodule';
import { getScmViewMode, setScmViewMode, subscribeScmViewMode } from '../lib/scm-view-mode';
import { ScmFolderRow, ScmModeToggle, indentPx, toggleKey } from './ScmViewParts';
import {
  SCM_WIDTH_DEFAULT,
  SCM_WIDTH_MAX,
  SCM_WIDTH_MIN,
  SCM_WIDTH_STEP,
  clampScmWidth,
  getScmWidth,
  scmWidthFromDrag,
  setScmWidth,
  subscribeScmWidth,
} from '../lib/scm-width';
import { directionOf, type WritingDirection } from '../lib/writing-direction';
import {
  type CommitFlags,
  type WriteOutcome,
  canCommit,
  canWriteGit,
  commitChanges,
  confirmDiscard,
  discardFiles,
  splitDiscard,
  hasSomethingToCommit,
  stageFiles,
  unstageFiles,
} from '../lib/git-write';
import {
  type HunkDto,
  type HunksDto,
  applyOneHunk,
  applySelectedLines,
  canStageHunks,
  hunkLabel,
  readHunks,
} from '../lib/git-hunks';
import { isPickable, lineKey } from '../../../shared/git-line-patch';
import {
  canSync,
  fetchRemote,
  needsUpstream,
  pullRemote,
  pushRemote,
} from '../lib/git-sync';
import { StepRefusedDialog } from './FinishWorktreeDialogs';
import { canOpenAllChanges, openAllChanges } from '../lib/allchanges-open';
import { canOpenDiffs, openDiff } from '../lib/diff-open';
import { WORKING_TREE_LEFT, WORKING_TREE_RIGHT } from '../lib/diff-panels';
import { joinFolderPath, openDocument } from '../lib/document-open';
import { canShowFileHistory, requestFileHistory } from '../lib/file-history';

/**
 * The platform's confirm, as the default for the injected one.
 *
 * ⚠️ **A `window.confirm` IS BLOCKING AND UGLY, AND IT IS STILL THE RIGHT DEFAULT
 * FOR THIS ONE BUTTON.** It is synchronous, it cannot be dismissed by accident,
 * and it cannot be mistaken for part of the page — which is exactly what is
 * wanted in front of the only operation in the app that destroys work. An in-app
 * dialog is a nicer thing to build and a worse thing to ship first, because a
 * styled modal that something fails to render is a discard with no confirm at
 * all. Replacing it is a change to this one function.
 *
 * Guarded because `window` is not there in a node-environment test.
 */
function defaultConfirm(message: string): boolean {
  const w = (globalThis as { confirm?: (m: string) => boolean }).confirm;
  // ⚠️ NO CONFIRM MEANS NO DISCARD, not a discard without a confirm. If the
  // platform cannot ask, the answer is no.
  return typeof w === 'function' ? w(message) : false;
}

/**
 * The ink a status letter wears.
 *
 * Tokens that exist — checked, because item 2's review found two invented custom
 * properties that had shipped and failed in total silence. The standing check is
 * in `ScmSidebar.test.tsx`; the drift test reads the token FILES and cannot see an
 * inline style, so this is the only place the two sides are compared.
 */
export const LETTER_INKS: Record<string, string> = {
  A: '--diff-added',
  D: '--diff-removed',
  M: '--accent-indigo',
  R: '--accent-violet',
  C: '--accent-violet',
  // untracked — the most harmless row there is, so the calmest ink
  U: '--accent-teal',
  // a conflict, which is the one row that blocks everything
  '!': '--status-crashed-ink',
  // a TYPE change: a file replaced by a symlink or a directory. Named because it
  // fell through to `--muted` — indistinguishable from "no colour at all".
  T: '--accent-magenta',
};

function letterInk(letter: string): string {
  return `var(${LETTER_INKS[letter] ?? '--muted'})`;
}

export function ScmSidebar(props: {
  folder: string;
  status: GitStatusDto | null;
  /** the path currently shown in the diff body, or null */
  selected: string | null;
  onSelect: (path: string) => void;
  /** the card this sidebar belongs to, for §5.24 attribution on an open */
  attributionCardId?: string;
  /** ask main again — the ⟲ in the header */
  onRefresh: () => void;
  /** the card, so ⏱ can send this file's history to the History tab (item 10) */
  cardId?: string;
  /**
   * Paths whose whole change is comments (issue 1652), tagged "comments only".
   * Decided by the host, which owns the file reads; absent draws no tags.
   */
  commentOnly?: ReadonlySet<string>;
  /**
   * Ask the user before throwing work away (E24 Git v2 item 12).
   *
   * ⚠️ **INJECTED, AND THE DEFAULT IS THE BROWSER'S `confirm`.** A confirm is a
   * question for a human, so it cannot live in the module that does the deleting
   * — and a bare `window.confirm` inside this component would be unmockable, so
   * every test of the discard path would either pop a real dialog or have to
   * stub a global. The prop is how a test says "the user said yes" and how a
   * future in-app dialog replaces the platform one without touching this file.
   */
  onConfirm?: (message: string) => boolean;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [filter, setFilter] = React.useState('');
  /**
   * What the last write said, when it failed.
   *
   * ⚠️ **A WRITE THAT FAILED MUST SAY SO**, which is the whole difference from a
   * read: a refused read leaves a pane drawing nothing and the user infers it,
   * while a refused write leaves the surface drawing a change it thinks it
   * removed. Cleared by the next successful write and by a refresh.
   */
  const [writeError, setWriteError] = React.useState<string | null>(null);
  /**
   * Which groups are folded shut.
   *
   * A SET OF THE CLOSED ones, so a group that appears later — a conflict arriving
   * mid-merge — is open by default. Keyed by kind and not by index, because the
   * groups that exist change as the working tree does.
   */
  const [closed, setClosed] = React.useState<Set<ScmGroupKind>>(() => new Set());
  /**
   * Flat list or folder tree (item 8) — a workspace preference, not card state.
   *
   * N sidebars are mounted at once, so React state would be N preferences that
   * disagree. `lib/scm-view-mode` is the same shape as `lib/diff-layout`.
   */
  const mode = React.useSyncExternalStore(subscribeScmViewMode, getScmViewMode);
  /**
   * How wide the list is (#1142) — one value for every Changes tab, dragged on
   * the list's own edge. See `lib/scm-width`.
   */
  const width = React.useSyncExternalStore(subscribeScmWidth, getScmWidth);
  const sidebarRef = React.useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = React.useState<{
    startX: number;
    startWidth: number;
    direction: WritingDirection;
    paneWidth?: number;
  } | null>(null);
  // One window-level listener per drag, so the pointer can leave the 4px edge
  // (and the card) without the resize sticking to it — the Sessions list's own
  // arrangement. Everything the arithmetic needs was read ONCE, at pointer
  // down: a layout read inside a handler that also writes a width is a thrash.
  React.useEffect(() => {
    if (!drag) return;
    const at = (e: PointerEvent): number =>
      scmWidthFromDrag(drag.startWidth, drag.startX, e.clientX, drag.direction, drag.paneWidth);
    const onMove = (e: PointerEvent): void => setScmWidth(at(e), { persist: false });
    const onUp = (e: PointerEvent): void => {
      setScmWidth(at(e));
      setDrag(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [drag]);
  /**
   * Which FOLDERS are folded, keyed `<group>:<dir>`.
   *
   * ⚠️ **COMPONENT STATE, DELIBERATELY, AND THE COST IS NAMED: IT RESETS WHEN YOU
   * LEAVE THE TAB.** It is the same choice the GROUP headings above already make
   * (`closed`, right there), so the two behave alike rather than one being sticky
   * and the other not — and the alternative is a per-repo, per-group set of folder
   * paths in the workspace blob, which is a lot of persisted state for a reading
   * posture that changes with every change set. If it turns out to be missed, the
   * seam to move it to is `lib/scm-view-mode`, beside the mode itself.
   */
  const [closedDirs, setClosedDirs] = React.useState<Set<string>>(() => new Set());
  /**
   * The submodule rows that are expanded (issue 1615), keyed `group:path` like
   * the rows themselves — a submodule with a staged pointer AND edits inside is
   * a row in two groups, and expanding one must not draw its list twice.
   *
   * CLOSED BY DEFAULT: what is inside is read only when somebody asks, so a
   * Changes tab nobody expands costs the submodule nothing. The one exception
   * is a remembered selection inside a submodule (#562): its row opens once,
   * so the file being shown is also a file you can see in the list.
   */
  const [openSubs, setOpenSubs] = React.useState<Set<string>>(() => new Set());
  const autoOpened = React.useRef(false);
  // another folder is another project: nothing it had open carries over
  React.useEffect(() => {
    autoOpened.current = false;
    setOpenSubs(new Set());
  }, [props.folder]);
  React.useEffect(() => {
    const sel = props.selected;
    if (autoOpened.current || !sel || !props.status) return;
    const sub = props.status.files.find((f) => isExpandableSubmodule(f) && sel.startsWith(`${f.path}/`));
    if (!sub) return;
    autoOpened.current = true;
    // content edits inside a submodule are the UNSTAGED row; a submodule whose
    // only change is a staged pointer has only the staged one; a conflicted one
    // is in Merge and nowhere else (issue 2000)
    const group = sub.conflicted ? 'merge' : sub.unstaged ? 'unstaged' : 'staged';
    setOpenSubs((prev) => new Set(prev).add(`${group}:${sub.path}`));
  }, [props.selected, props.status]);
  /**
   * Run a write, then refresh — in that order, always.
   *
   * ⚠️ **THE REFRESH IS NOT OPTIONAL AND IT IS NOT A NICETY.** `git status` is
   * the only thing that knows what the tree looks like now, and nothing in this
   * app watches a repository. Without it the row the user just staged would sit
   * in the same group, with the same letter, and a second click would run the
   * same command again.
   *
   * ⚠️ **AND A FAILURE IS SHOWN, NOT SWALLOWED** — the difference between a read
   * and a write, said once here so no call site has to remember it.
   */
  const write = React.useCallback(
    async (run: () => Promise<WriteOutcome>): Promise<void> => {
      const outcome = await run();
      setWriteError(outcome.ok ? null : (outcome.reason ?? null));
      // Refreshed even on a failure: a discard is two commands, so a partial
      // failure still changed the tree, and the list has to catch up with what is
      // really there rather than with what we asked for.
      props.onRefresh();
    },
    [props.onRefresh]
  );

  /**
   * Discard, with the confirm that is this item's whole safety story.
   *
   * ⚠️ **THE COUNT IS IN THE MESSAGE, which is design §4 item 12 verbatim**:
   * *"Discard is destructive: confirm, naming the file count."* A dialog reading
   * "Discard changes?" over a group heading can mean forty files and the heading
   * does not say which.
   */
  const discard = React.useCallback(
    (paths: readonly string[], leftAlone: readonly string[] = []): void => {
      if (paths.length === 0) return;
      const ask = confirmDiscard(paths, leftAlone);
      const confirmer = props.onConfirm ?? defaultConfirm;
      if (!confirmer(t(ask.key, ask.values))) return;
      void write(() => discardFiles(props.folder, paths));
    },
    [props.folder, props.onConfirm, t, write]
  );
  /**
   * The one door every write goes through.
   *
   * ⚠️ **ONE CALLBACK FOR THREE VERBS, SO THE CONFIRM AND THE REFRESH CANNOT BE
   * SKIPPED.** Three separate props would be three chances for a call site to
   * stage without refreshing, or — the one that matters — to discard without
   * asking. `undefined` when this build cannot write at all, which is what makes
   * the buttons ABSENT rather than dead.
   */
  const onWrite = React.useMemo(
    () =>
      canWriteGit()
        ? (verb: 'stage' | 'unstage' | 'discard', paths: readonly string[], leftAlone?: readonly string[]): void => {
            if (verb === 'discard') discard(paths, leftAlone);
            else if (verb === 'stage') void write(() => stageFiles(props.folder, paths));
            else void write(() => unstageFiles(props.folder, paths));
          }
        : undefined,
    [discard, write, props.folder]
  );
  /**
   * Which file's hunks are open (item 14), or `null`.
   *
   * ⚠️ **ONE AT A TIME, which is the same rule the History tab's expanded commit
   * follows.** Two open hunk lists would be two sets of line numbers shifting
   * under each other as either is staged — and a hunk list whose numbers are
   * stale offers to stage something that is no longer where it says.
   */
  const [hunksFor, setHunksFor] = React.useState<string | null>(null);
  /**
   * A sync is in flight (item 15).
   *
   * ⚠️ **THE BUTTONS DISABLE WHILE IT RUNS, and that is not polish.** These are
   * the only commands in the app that reach somebody else's server, so they can
   * take seconds — and a button that does not show it is busy gets pressed again.
   * A second `push` while the first is in flight is two pushes.
   */
  const [syncing, setSyncing] = React.useState(false);
  /** the files a pull stopped for (issue 2399): in a box, with their names, not in the line for git's own words */
  const [inTheWay, setInTheWay] = React.useState<WriteOutcome['inTheWay']>(undefined);
  /**
   * git said this branch has no upstream, so there is a branch to PUBLISH.
   *
   * Read off git's own refusal rather than guessed from the status: `ahead` and
   * `behind` are both absent for an unpublished branch (there is nothing to
   * compare against), which is indistinguishable from "level with the remote"
   * until a push has actually been refused.
   */
  const [needsPublish, setNeedsPublish] = React.useState(false);
  const sync = React.useMemo(
    () =>
      canSync()
        ? (verb: 'fetch' | 'pull' | 'push' | 'publish'): void => {
            setSyncing(true);
            const call =
              verb === 'fetch'
                ? fetchRemote(props.folder)
                : verb === 'pull'
                  ? pullRemote(props.folder)
                  : pushRemote(props.folder, { setUpstream: verb === 'publish' });
            void call.then((outcome) => {
              setSyncing(false);
              setInTheWay(outcome.inTheWay);
              setWriteError(outcome.ok || outcome.inTheWay ? null : (outcome.reason ?? null));
              // Offer the publish press only once git has said that is the gap —
              // and withdraw it the moment it is no longer true.
              setNeedsPublish(!outcome.ok && needsUpstream(outcome.reason));
              // ⚠️ ALWAYS REFRESH: a fetch changes `ahead`/`behind` without
              // touching a file, and those two numbers are the only thing on
              // screen that would show it happened.
              props.onRefresh();
            });
          }
        : undefined,
    [props.folder, props.onRefresh]
  );
  const onHunks = React.useMemo(
    () =>
      canStageHunks()
        ? (path: string): void => setHunksFor((p) => (p === path ? null : path))
        : undefined,
    []
  );
  const paneState = gitPaneState(props.status);
  const groups = React.useMemo(() => buildGroups(props.status, filter), [props.status, filter]);
  /**
   * How many files a commit would capture.
   *
   * ⚠️ **FROM THE UNFILTERED STATUS, AND THAT IS THE OPPOSITE OF THE TOTALS BAR.**
   * The bar describes the LIST, so it follows the filter — a review finding from
   * item 6. A commit does not: `git commit` with no pathspec captures the whole
   * index whatever the box above it is showing, so a count that followed the
   * filter would promise to commit three files and commit thirty. Counted by
   * distinct path, because a staged file is one file however many rows it has.
   */
  const stagedCount = React.useMemo(
    () => new Set((props.status?.files ?? []).filter((f) => f.staged && !f.conflicted).map((f) => f.path)).size,
    [props.status]
  );
  /**
   * The status narrowed to what the filter leaves, so the totals describe the list.
   *
   * Built from the groups' own rows rather than by filtering again: two filters
   * over one query is two chances to disagree.
   */
  const filtered = React.useMemo((): GitStatusDto | null => {
    if (!props.status) return null;
    if (filter.trim() === '') return props.status;
    const shown = new Set(groups.flatMap((g) => g.rows.map((r) => r.path)));
    return { ...props.status, files: props.status.files.filter((f) => shown.has(f.path)) };
  }, [props.status, filter, groups]);
  /**
   * The totals, over the FILTERED list.
   *
   * ⚠️ **IT USED TO BE THE UNFILTERED STATUS (found in review), so typing a query
   * that matched nothing left the bar reading `+400 −200 · 18 files` directly above
   * "No changed file matches". The third instance in this epic of a thing rendering
   * beside a state it contradicts — and the same fix each time: compute it from
   * what is on screen.
   */
  const totals = React.useMemo(
    () => scmTotals(filtered),
    [filtered]
  );
  const filtering = filter.trim() !== '';

  return (
    <div
      className="scm-sidebar"
      ref={sidebarRef}
      style={{
        // Was a fixed 240 (#1142). `maxInlineSize` is the diff's guarantee: a
        // width dragged on a wide card must not swallow a narrow one's diff.
        inlineSize: width,
        maxInlineSize: 'max(180px, calc(100% - 200px))',
        // the border is INSIDE the width, so the box a drag measures is the
        // number it writes back — otherwise every drag would add the border
        boxSizing: 'border-box',
        position: 'relative',
        flexShrink: 0,
        borderInlineEnd: '1px solid var(--border)',
        display: 'flex',
        flexDirection: 'column',
        fontSize: 11,
        minInlineSize: 0,
      }}
    >
      {/* ⚠️ THE HEADER READS `branch`, `ahead` AND `behind` — three fields
          `GitStatus` has carried since it was written and which, per design
          §1.2 cause 4, NO CONSUMER HAD EVER READ. They come from porcelain v2's
          `# branch.ab` line, which means the `rev-list --left-right --count`
          the design record asks for is not needed at all: status already
          answers it, and a second source could only disagree with this one. */}
      <div
        className="scm-head"
        style={{
          display: 'flex',
          gap: 6,
          alignItems: 'center',
          padding: '5px 6px',
          borderBlockEnd: '1px solid var(--border)',
        }}
      >
        {props.status?.branch && (
          <span
            className="scm-branch"
            style={{
              fontFamily: 'var(--font-mono)',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              minInlineSize: 0,
            }}
            title={props.status.branch}
          >
            {t('scm.branch', { branch: props.status.branch })}
          </span>
        )}
        {/* ⚠️ ABSENT when there is no upstream, and ZERO is also absent — two
            different facts that both draw nothing, kept apart in the data (see
            `syncCounts`) so a later "set an upstream" surface can tell. */}
        {(props.status?.ahead ?? 0) > 0 && (
          <span
            className="scm-ahead"
            style={{ flexShrink: 0, fontFamily: 'var(--font-mono)', color: 'var(--status-working-ink)' }}
            title={t('scm.aheadTitle', { count: props.status?.ahead ?? 0 })}
          >
            {t('scm.ahead', { count: props.status?.ahead ?? 0 })}
          </span>
        )}
        {(props.status?.behind ?? 0) > 0 && (
          <span
            className="scm-behind"
            style={{ flexShrink: 0, fontFamily: 'var(--font-mono)', color: 'var(--muted)' }}
            title={t('scm.behindTitle', { count: props.status?.behind ?? 0 })}
          >
            {t('scm.behind', { count: props.status?.behind ?? 0 })}
          </span>
        )}
        <span style={{ flex: 1 }} />
        {/* ⚠️ **THE SYNC VERBS (item 15), BESIDE THE COUNTS THEY ACT ON.** Items 2
            and 6 both drew those counts with NO buttons and said so — *"Pull and
            Push come with the branch/sync item"* — which is the owner's rule
            about a control that does nothing, applied to a number. This is that
            promise being kept.

            ⚠️ **AND EACH VERB IS ABSENT WHEN IT WOULD DO NOTHING**, not greyed:
            ↓ only with commits to bring down, ↑ only with commits to send. ⟳ is
            always there, because "is there anything new?" is always a question
            worth asking — and it is the only one of the three that cannot change
            this repository. */}
        {sync && (
          <>
            {(props.status?.behind ?? 0) > 0 && (
              <button
                type="button"
                className="scm-act"
                data-testid="scm-pull"
                disabled={syncing}
                title={t('scm.pull', { count: props.status?.behind ?? 0 })}
                aria-label={t('scm.pull', { count: props.status?.behind ?? 0 })}
                onClick={() => sync('pull')}
              >
                {t('scm.pullIcon')}
              </button>
            )}
            {(props.status?.ahead ?? 0) > 0 && (
              <button
                type="button"
                className="scm-act"
                data-testid="scm-push"
                disabled={syncing}
                title={t('scm.push', { count: props.status?.ahead ?? 0 })}
                aria-label={t('scm.push', { count: props.status?.ahead ?? 0 })}
                onClick={() => sync('push')}
              >
                {t('scm.pushIcon')}
              </button>
            )}
            {/* ⚠️ **"PUBLISH THIS BRANCH" IS ITS OWN PRESS, offered only once git
                has said that is what is missing.** A push that failed for want of
                an upstream is a different thing from one that failed because
                somebody else pushed first, and quietly retrying with
                `--set-upstream` would PUBLISH a branch the user had not decided
                to publish. */}
            {needsPublish && (
              <button
                type="button"
                className="scm-act"
                data-testid="scm-publish"
                disabled={syncing}
                title={t('scm.pushNew')}
                aria-label={t('scm.pushNew')}
                onClick={() => sync('publish')}
              >
                {t('scm.pushIcon')}
              </button>
            )}
            <button
              type="button"
              className="scm-act"
              data-testid="scm-fetch"
              disabled={syncing}
              title={syncing ? t('scm.busy') : t('scm.fetch')}
              aria-label={syncing ? t('scm.busy') : t('scm.fetch')}
              onClick={() => sync('fetch')}
            >
              {t('scm.fetchIcon')}
            </button>
          </>
        )}
        <button
          type="button"
          className="diff-btn"
          data-testid="scm-refresh"
          title={t('scm.refresh')}
          aria-label={t('scm.refresh')}
          onClick={props.onRefresh}
        >
          {t('scm.refreshIcon')}
        </button>
      </div>

      {/* The totals bar. ⚠️ `partial` is why the wording can say "at least": a
          binary file or an untracked one has no line count, and a bar implying a
          total it cannot know is the small untruth that costs trust in the big
          numbers. */}
      {paneState?.kind === 'files' && (
        <div
          className="scm-totals"
          style={{
            display: 'flex',
            gap: 6,
            alignItems: 'center',
            padding: '3px 6px',
            borderBlockEnd: '1px solid var(--border)',
            fontFamily: 'var(--font-mono)',
            fontSize: 10,
            color: 'var(--muted)',
          }}
        >
          {/* ⚠️ **NO NUMBERS WHEN THERE ARE NONE (found in review).** With every
              file uncounted — an all-untracked tree, a tree of conflicts, a failed
              stats read — both totals are 0, and a bar reading `+0 −0` is the same
              "absent is not zero" lie the ROWS below it get right. */}
          {totals.counted && (
            <>
              <span style={{ color: 'var(--diff-added)' }}>{t('scm.plus', { n: totals.insertions })}</span>
              <span style={{ color: 'var(--diff-removed)' }}>{t('scm.minus', { n: totals.deletions })}</span>
            </>
          )}
          <span style={{ flex: 1 }} />
          <span className="scm-filecount">
            {totals.partial
              ? t('scm.filesAtLeast', { count: totals.files })
              : t('scm.files', { count: totals.files })}
          </span>
        </div>
      )}

      {/* ⚠️ **THE COMMIT BOX — ONE COMMIT PATH, NOT TWO (item 13).** The design
          record calls that "E24's own rule": amend, sign-off and no-verify are
          MODIFIERS reached behind the ⋯, never a second primary button. Two
          buttons that both commit is how somebody amends by accident, and an
          amend rewrites history.

          Above the filter and below the totals, because it is about the whole
          change set rather than about any row — and because the thing you do
          after staging is commit, so it sits where your eye already is.

          ⚠️ **ABSENT, NOT DISABLED, when this build cannot commit.** Unlike the
          row verbs it is asked for separately (`canCommit`), because a build with
          the three path verbs and no `commit` would otherwise draw a button that
          cannot work. */}
      {/* ⚠️ **THE HUNK LIST (item 14), BELOW THE GROUPS AND ABOVE NOTHING.** It
          belongs to one FILE, so it sits at the bottom of the pane where the
          file list ends rather than inside a row — a row that grew a list would
          push every row below it as the user scrolled past.

          Keyed by the path so switching files REMOUNTS it: the hunks are a
          different file's, and a stale list offers to stage something that is
          not there. */}
      {paneState?.kind === 'files' && hunksFor !== null && (
        <HunkList
          key={hunksFor}
          folder={props.folder}
          path={hunksFor}
          onChanged={props.onRefresh}
          onClose={() => setHunksFor(null)}
        />
      )}

      {paneState?.kind === 'files' && canCommit() && (
        <CommitBox
          folder={props.folder}
          staged={stagedCount}
          onDone={(outcome) => {
            setWriteError(outcome.ok ? null : (outcome.reason ?? null));
            props.onRefresh();
          }}
        />
      )}

      {paneState?.kind === 'files' && (
        <div
          style={{
            display: 'flex',
            gap: 4,
            alignItems: 'center',
            padding: '4px 6px',
            borderBlockEnd: '1px solid var(--border)',
          }}
        >
          <input
            type="search"
            className="scm-filter"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t('scm.filterPlaceholder')}
            aria-label={t('scm.filterLabel')}
            style={{
              flex: 1,
              minInlineSize: 0,
              background: 'var(--card-bg)',
              color: 'var(--text)',
              border: '1px solid var(--control-edge)',
              borderRadius: 4,
              padding: '2px 6px',
              fontSize: 11,
            }}
          />
          {/* ☰ / ⊟ — flat list or folder tree (item 8), screen 2's own control in
              screen 2's own place. Shared with the History tab's opened commit
              (#1794), which is why it lives in `ScmViewParts`. */}
          <ScmModeToggle mode={mode} onChange={setScmViewMode} />
          {/* ⧉ — every change in one scrollable panel (item 9), in screen 2's own
              place for it. ABSENT without a card to open it for or anywhere to
              open it, which is the owner's rule about a control that does
              nothing. */}
          {props.cardId && canOpenAllChanges() && (
            <button
              type="button"
              className="scm-mode-btn"
              data-testid="scm-all-changes"
              title={t('scm.allChanges')}
              aria-label={t('scm.allChanges')}
              onClick={() => openAllChanges(props.cardId, props.folder, t('allChanges.title'))}
              style={{
                flexShrink: 0,
                background: 'transparent',
                border: '1px solid var(--control-edge)',
                borderRadius: 3,
                color: 'var(--muted)',
                cursor: 'pointer',
                fontSize: 10,
                lineHeight: 1,
                padding: '3px 4px',
              }}
            >
              {t('scm.allChangesIcon')}
            </button>
          )}
        </div>
      )}

      <div style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', minBlockSize: 0, padding: 4 }}>
        {/* ONE decision, in `lib/git-status` — see `gitPaneState` for why
            `unreadable` has to be checked before `clean` and not after. */}
        {paneState?.kind === 'unreadable' && (
          // The failure ink, not `--muted`: this is something being WRONG, where
          // the other two are ordinary facts about a folder.
          <div style={{ color: 'var(--status-crashed-ink)', padding: 4 }}>
            {t('diff.unreadable', { reason: paneState.reason })}
          </div>
        )}
        {paneState?.kind === 'not-repo' && (
          <div style={{ color: 'var(--muted)', padding: 4 }}>{t('diff.notRepo')}</div>
        )}
        {paneState?.kind === 'clean' && (
          <div style={{ color: 'var(--muted)', padding: 4 }}>{t('diff.clean')}</div>
        )}
        {/* ⚠️ **A WRITE THAT FAILED SAYS SO, AND THAT IS THE WHOLE DIFFERENCE
            FROM A READ.** A refused read leaves a pane drawing nothing and the
            user infers it; a refused write leaves this list drawing a change it
            thinks it removed, next to a button that looks like it worked. In
            git's own words, because a repository can refuse for reasons nobody
            here has enumerated — an index lock another agent is holding, a hook,
            a permission — and the user needs the real message to act on it.

            `role="status"` so it is announced rather than only seen: the button
            that caused it has already lost focus by the time this renders. */}
        {inTheWay && (
          <StepRefusedDialog
            title={t('scm.pullRefused', { branch: props.status?.branch ?? '' })}
            inTheWay={inTheWay}
            onClose={() => setInTheWay(undefined)}
          />
        )}
        {writeError !== null && (
          <div
            className="scm-write-error"
            role="status"
            style={{ color: 'var(--status-crashed-ink)', padding: 4, fontSize: 10.5 }}
          >
            {t('scm.writeFailed', { reason: writeError })}
          </div>
        )}
        {paneState?.kind === 'files' && filtering && groups.length === 0 && (
          <div className="scm-no-match" style={{ color: 'var(--muted)', padding: 4 }}>
            {t('scm.noMatches', { query: filter })}
          </div>
        )}
        {paneState?.kind === 'files' &&
          groups.map((group) => {
            const isClosed = closed.has(group.kind);
            return (
              <div key={group.kind} className={`scm-group scm-group-${group.kind}`}>
                {/* ⚠️ **THE HEADING AND ITS ACTIONS ARE SIBLINGS, NOT NESTED, AND
                    THE REASON IS HTML.** The heading is a `<button>` (it folds
                    the group), and a button inside a button is invalid — browsers
                    reparent it, so the inner one ends up outside and the layout
                    silently breaks. Screen 1 draws the verbs on the heading row,
                    so the ROW is a flex container and the heading takes the slack
                    inside it. */}
                <div
                  className="scm-group-row"
                  style={{ display: 'flex', alignItems: 'center', minInlineSize: 0 }}
                >
                <button
                  type="button"
                  className="scm-group-head"
                  aria-expanded={!isClosed}
                  onClick={() =>
                    setClosed((prev) => {
                      const next = new Set(prev);
                      if (next.has(group.kind)) next.delete(group.kind);
                      else next.add(group.kind);
                      return next;
                    })
                  }
                  style={{
                    display: 'flex',
                    gap: 5,
                    alignItems: 'center',
                    inlineSize: '100%',
                    background: 'transparent',
                    border: 'none',
                    color: group.kind === 'merge' ? 'var(--status-crashed-ink)' : 'var(--text)',
                    cursor: 'pointer',
                    padding: '3px 4px',
                    fontSize: 10.5,
                    fontWeight: 600,
                    textAlign: 'left',
                  }}
                >
                  <span aria-hidden="true" style={{ color: 'var(--muted)' }}>
                    {isClosed ? t('scm.caretClosed') : t('scm.caretOpen')}
                  </span>
                  <span style={{ flex: 1, minInlineSize: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {t(`scm.group.${group.kind}`)}
                  </span>
                  <span
                    className="scm-group-count"
                    style={{ flexShrink: 0, color: 'var(--muted)', fontFamily: 'var(--font-mono)' }}
                  >
                    {group.rows.length}
                  </span>
                </button>
                {/* ⚠️ **THE GROUP VERBS, AND WHICH ONES A GROUP GETS IS THE SAME
                    RULE THE ROWS FOLLOW.** Staged → unstage everything.
                    Unstaged/untracked → discard everything, then stage
                    everything. **Merge conflicts → NOTHING**, because every verb
                    is ambiguous on a conflict and main refuses them by name.

                    ⚠️ **AND THE DISCARD HERE IS THE REASON THE CONFIRM NAMES A
                    COUNT.** "Discard everything in Changes" can be forty files
                    and the heading does not say so — which is design §4 item 12's
                    own requirement, and the one place it really earns itself. */}
                {onWrite && group.kind !== 'merge' && (
                  <span
                    className="scm-group-acts"
                    style={{ display: 'flex', flexShrink: 0, gap: 1, paddingInlineEnd: 2 }}
                  >
                    {group.kind === 'staged' ? (
                      <button
                        type="button"
                        className="scm-act"
                        data-testid="scm-group-unstage"
                        title={t('scm.unstageGroup', { group: t(`scm.group.${group.kind}`) })}
                        aria-label={t('scm.unstageGroup', { group: t(`scm.group.${group.kind}`) })}
                        onClick={() => onWrite('unstage', group.rows.map((r) => r.path))}
                      >
                        {t('scm.unstageIcon')}
                      </button>
                    ) : (
                      <>
                        {/* ⚠️ **SUBMODULES ARE LEFT OUT, AND THE CONFIRM SAYS
                            SO (issue 2000)** — see `splitDiscard`. A group of
                            nothing but submodules has nothing to discard, so
                            its ↶ is absent, the rule about a dead control. */}
                        {splitDiscard(group.rows.map((r) => r.file)).paths.length > 0 && (
                          <button
                            type="button"
                            className="scm-act"
                            data-testid="scm-group-discard"
                            title={t('scm.discardGroup', { group: t(`scm.group.${group.kind}`) })}
                            aria-label={t('scm.discardGroup', { group: t(`scm.group.${group.kind}`) })}
                            onClick={() => {
                              const split = splitDiscard(group.rows.map((r) => r.file));
                              onWrite('discard', split.paths, split.leftAlone);
                            }}
                          >
                            {t('scm.discardIcon')}
                          </button>
                        )}
                        <button
                          type="button"
                          className="scm-act"
                          data-testid="scm-group-stage"
                          title={t('scm.stageGroup', { group: t(`scm.group.${group.kind}`) })}
                          aria-label={t('scm.stageGroup', { group: t(`scm.group.${group.kind}`) })}
                          onClick={() => onWrite('stage', group.rows.map((r) => r.path))}
                        >
                          {t('scm.stageIcon')}
                        </button>
                      </>
                    )}
                  </span>
                )}
                </div>
                {/* ⚠️ **THE TWO MODES SHARE `Row`, AND THAT IS THE WHOLE POINT
                    OF ITEM 8 BEING SMALL.** Tree mode adds FOLDER rows and an
                    indent; a file row draws exactly what it draws in the flat
                    list — same letter, same name-first split, same hover verbs,
                    same selection. A second row component would be a second
                    place for all of that to drift, which is the mistake the
                    History tab's own item was shaped to avoid. */}
                {!isClosed &&
                  mode === 'flat' &&
                  group.rows.map((row) =>
                    isExpandableSubmodule(row.file) ? (
                      <SubmoduleEntry
                        key={`${group.kind}:${row.path}`}
                        row={row}
                        folder={props.folder}
                        attributionCardId={props.attributionCardId}
                        selected={props.selected}
                        onSelect={props.onSelect}
                        cardId={props.cardId}
                        onWrite={onWrite}
                        open={openSubs.has(`${group.kind}:${row.path}`)}
                        onToggle={() => setOpenSubs((prev) => toggleKey(prev, `${group.kind}:${row.path}`))}
                        refreshKey={props.status}
                      />
                    ) : (
                    <Row
                      key={`${group.kind}:${row.path}`}
                      row={row}
                      folder={props.folder}
                      attributionCardId={props.attributionCardId}
                      selected={props.selected === row.path}
                      onSelect={props.onSelect}
                      cardId={props.cardId}
                      onWrite={onWrite}
                      onHunks={onHunks}
                      commentOnly={props.commentOnly?.has(row.path) ?? false}
                    />
                    )
                  )}
                {!isClosed &&
                  mode === 'tree' &&
                  buildScmTree(group.rows, closedDirs, `${group.kind}:`).map((node) =>
                    node.type === 'folder' ? (
                      <ScmFolderRow
                        key={node.key}
                        node={node}
                        onToggle={() => setClosedDirs((prev) => toggleKey(prev, node.key))}
                      />
                    ) : isExpandableSubmodule(node.row.file) ? (
                      <SubmoduleEntry
                        key={node.key}
                        row={node.row}
                        folder={props.folder}
                        attributionCardId={props.attributionCardId}
                        selected={props.selected}
                        onSelect={props.onSelect}
                        cardId={props.cardId}
                        depth={node.depth}
                        onWrite={onWrite}
                        open={openSubs.has(`${group.kind}:${node.row.path}`)}
                        onToggle={() => setOpenSubs((prev) => toggleKey(prev, `${group.kind}:${node.row.path}`))}
                        refreshKey={props.status}
                      />
                    ) : (
                      <Row
                        key={node.key}
                        row={node.row}
                        folder={props.folder}
                        attributionCardId={props.attributionCardId}
                        selected={props.selected === node.row.path}
                        onSelect={props.onSelect}
                        cardId={props.cardId}
                        // ⚠️ IN A TREE THE FOLDER IS ON THE ROW ABOVE, so repeating
                        // it after every name is noise — and it is the one thing
                        // the flat row exists to show. `depth` is what tells the
                        // row to drop it.
                        depth={node.depth}
                        onWrite={onWrite}
                        onHunks={onHunks}
                        commentOnly={props.commentOnly?.has(node.row.path) ?? false}
                      />
                    )
                  )}
              </div>
            );
          })}
      </div>
      {/* THE EDGE YOU DRAG (#1142). A `separator` with a value is the role for
          exactly this, and it is what makes the width reachable without a
          pointer: focus it and the arrow keys move it, Home puts it back. The
          same 4px strip the Sessions list has on its own edge, so the two
          resize the same way. Double-click resets, as a splitter usually does. */}
      <div
        className="rail-resize"
        data-testid="scm-resize"
        data-dragging={drag !== null}
        role="separator"
        aria-orientation="vertical"
        aria-label={t('scm.resize')}
        aria-valuemin={SCM_WIDTH_MIN}
        aria-valuemax={SCM_WIDTH_MAX}
        aria-valuenow={width}
        tabIndex={0}
        title={t('scm.resize')}
        onPointerDown={(e) => {
          e.preventDefault();
          const side = sidebarRef.current;
          setDrag({
            startX: e.clientX,
            // measured, because `maxInlineSize` can hold the list narrower than
            // the stored width on a small card — and a drag has to start from
            // what is on screen
            startWidth: side?.getBoundingClientRect().width || width,
            direction: side ? directionOf(side) : 'ltr',
            paneWidth: side?.parentElement?.getBoundingClientRect().width,
          });
        }}
        onDoubleClick={() => setScmWidth(SCM_WIDTH_DEFAULT)}
        onKeyDown={(e) => {
          const side = sidebarRef.current;
          const toEnd = side && directionOf(side) === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
          const toStart = toEnd === 'ArrowRight' ? 'ArrowLeft' : 'ArrowRight';
          const pane = side?.parentElement?.getBoundingClientRect().width;
          let next: number | null = null;
          if (e.key === toEnd) next = clampScmWidth(width + SCM_WIDTH_STEP, pane);
          else if (e.key === toStart) next = clampScmWidth(width - SCM_WIDTH_STEP, pane);
          else if (e.key === 'Home') next = SCM_WIDTH_DEFAULT;
          if (next === null) return;
          e.preventDefault();
          setScmWidth(next);
        }}
        style={{
          position: 'absolute',
          insetInlineEnd: 0,
          insetBlockStart: 0,
          insetBlockEnd: 0,
          inlineSize: 4,
          zIndex: 2,
        }}
      />
    </div>
  );
}

/**
 * A submodule's row and, when expanded, what is inside it (issue 1615).
 *
 * The row is `Row` itself in its submodule mode — same letter, same name-first
 * split, same staging of the pointer — so the two cannot drift apart.
 */
function SubmoduleEntry(props: {
  row: ScmRow;
  folder: string;
  attributionCardId?: string;
  /** the path the diff body is showing, which may be a file inside this submodule */
  selected: string | null;
  onSelect: (path: string) => void;
  cardId?: string;
  depth?: number;
  onWrite?: (verb: 'stage' | 'unstage' | 'discard', paths: readonly string[]) => void;
  open: boolean;
  onToggle: () => void;
  /** the superproject status this row came from: a new one re-reads the inside */
  refreshKey: unknown;
}): React.JSX.Element {
  return (
    <div className="scm-submodule" data-path={props.row.path}>
      <Row
        row={props.row}
        folder={props.folder}
        attributionCardId={props.attributionCardId}
        selected={false}
        onSelect={props.onToggle}
        cardId={props.cardId}
        depth={props.depth}
        onWrite={props.onWrite}
        submodule={{ open: props.open }}
      />
      {props.open && (
        <SubmoduleDetail
          folder={props.folder}
          subPath={props.row.path}
          conflict={props.row.file.submodule?.conflict}
          depth={props.depth}
          selected={props.selected}
          onSelect={props.onSelect}
          attributionCardId={props.attributionCardId}
          refreshKey={props.refreshKey}
        />
      )}
    </div>
  );
}

/**
 * The inside of one expanded submodule row (issue 1615): its pointer, its
 * changed files, or one quiet line saying why there are none to show.
 *
 * ⚠️ **READ-ONLY, AND THE ROWS SAY SO BY WHAT THEY LACK.** The file rows are
 * `Row` with no `onWrite`, no `onHunks` and no `cardId`: staging, discarding,
 * partial staging and ⏱ history all run in the SUPERPROJECT, so on a file inside
 * a submodule each would act on the wrong repository. What stays is what reads
 * the right file — the diff (main routes it to the submodule's own repository),
 * ⧉ and the viewer.
 *
 * ⚠️ **FAIL-OPEN, AND ON ITS OWN.** This is a separate, bounded read in main;
 * the superproject's list above it was drawn before this asked anything, and a
 * slow or broken submodule costs only this one line.
 */
function SubmoduleDetail(props: {
  folder: string;
  subPath: string;
  /** the commit each side records, when this submodule is in a merge conflict (issue 2000) */
  conflict?: { ours: string | null; theirs: string | null };
  depth?: number;
  selected: string | null;
  onSelect: (path: string) => void;
  attributionCardId?: string;
  refreshKey: unknown;
}): React.JSX.Element {
  const { t } = useTranslation();
  /** `undefined` until the first answer; kept while a refresh re-reads, so the list does not flash */
  const [answer, setAnswer] = React.useState<unknown>(undefined);
  React.useEffect(() => {
    let cancelled = false;
    const git = window.switchboard?.git;
    if (typeof git?.submodule !== 'function') {
      setAnswer(null);
      return;
    }
    git.submodule(props.folder, props.subPath).then(
      (a) => {
        if (!cancelled) setAnswer(answered(a) ?? null);
      },
      () => {
        if (!cancelled) setAnswer(null);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [props.folder, props.subPath, props.refreshKey]);

  const state = submodulePaneState(answer, t('scm.submodule.unreadableFallback'));
  const quiet: React.CSSProperties = { color: 'var(--muted)', fontSize: 10.5, padding: '2px 4px' };
  // ⚠️ NO POINTER LINE ON A CONFLICT (issue 2000, found in review): the index
  // holds up to three entries then and records no one commit, so main sends no
  // index pointer (issue 2035), and a checked-out submodule's "moved since the
  // last commit" is not the question a conflict asks. The conflict line above
  // already says what each side records.
  const pointer =
    !props.conflict && (state.kind === 'files' || state.kind === 'uninitialised') ? state.pointer : undefined;
  // ONE row per file. The groups are not drawn in here, so a file both staged
  // and edited again inside the submodule would be two identical rows; it is one,
  // and with no number, because either side's count alone would understate what
  // its diff (last commit against the disk) shows (found in review).
  const rows: ScmRow[] = [];
  if (state.kind === 'files') {
    const at = new Map<string, number>();
    for (const r of buildGroups(state.status).flatMap((g) => g.rows)) {
      const seen = at.get(r.path);
      if (seen === undefined) {
        at.set(r.path, rows.length);
        rows.push(r);
      } else {
        rows[seen] = { ...rows[seen], stat: null };
      }
    }
  }
  return (
    <div
      className="scm-submodule-detail"
      data-testid="scm-submodule-detail"
      data-state={state.kind}
      role="group"
      aria-label={props.subPath}
      title={t('scm.submodule.readOnly')}
      // indented one step past the row it belongs to; the rows inside keep their
      // directory (no `depth`), because they are not part of the folder tree
      style={{ paddingInlineStart: indentPx((props.depth ?? 0) + 1) }}
    >
      {/* ⚠️ **THE CONFLICT COMES FIRST, AND IT IS NOT ABOUT THE FILES BELOW IT
          (issue 2000).** What is in conflict is which COMMIT the project records,
          and nothing here can choose one: git's checkout --ours / --theirs or a
          commit inside the submodule, then staging the pointer, is how it ends.
          The files inside are still listed, read-only, because they are what the
          reader compares to decide. */}
      {props.conflict && (
        <div className="scm-submodule-conflict" style={{ ...quiet, color: 'var(--status-crashed-ink)' }}>
          {t('scm.submodule.conflict', {
            ours: props.conflict.ours ? shortSha(props.conflict.ours) : t('scm.submodule.conflictRemoved'),
            theirs: props.conflict.theirs ? shortSha(props.conflict.theirs) : t('scm.submodule.conflictRemoved'),
          })}
        </div>
      )}
      {pointer && (
        <div className="scm-submodule-pointer" title={t('scm.submodule.pointerTitle')} style={quiet}>
          {pointer.from
            ? t('scm.submodule.pointer', { from: shortSha(pointer.from), to: shortSha(pointer.to) })
            : t('scm.submodule.pointerNew', { to: shortSha(pointer.to) })}
        </div>
      )}
      {state.kind === 'loading' && <div style={quiet}>{t('scm.submodule.loading')}</div>}
      {state.kind === 'uninitialised' && <div style={quiet}>{t('scm.submodule.uninitialised')}</div>}
      {state.kind === 'unreadable' && (
        <div className="scm-submodule-unreadable" style={quiet}>
          {t('scm.submodule.unreadable', { reason: state.reason })}
        </div>
      )}
      {state.kind === 'files' && rows.length === 0 && <div style={quiet}>{t('scm.submodule.clean')}</div>}
      {rows.map((r) => {
        const full = inSubmodule(props.subPath, r.path);
        // A submodule INSIDE this one: shown, and not opened — its own files
        // would need a third repository's read, which this does not do.
        if (r.file.submodule) {
          return (
            <div key={`${r.group}:${r.path}`} className="scm-submodule-nested" data-path={full} style={quiet}>
              {t('scm.submodule.nested', { name: r.path })}
            </div>
          );
        }
        return (
          <Row
            key={`${r.group}:${r.path}`}
            row={{ ...r, path: full }}
            folder={props.folder}
            attributionCardId={props.attributionCardId}
            selected={props.selected === full}
            onSelect={props.onSelect}
          />
        );
      })}
    </div>
  );
}

/**
 * One file.
 *
 * ⚠️ **A `<button>`, NOT A CLICKABLE `<div>` — §5.32 rule 1.** The old row was a
 * div with an `onClick`, which meant Enter, Space, focus and the announcement all
 * had to be reimplemented and none of them were: the file list was unreachable by
 * keyboard. A real button gets all four from the platform.
 *
 * ⚠️ **AND THE NAME COMES FIRST.** Design §1.2 cause 2: the directory is the part
 * allowed to truncate, because the basename is the only part that identifies the
 * file.
 */
function Row(props: {
  row: ScmRow;
  folder: string;
  attributionCardId?: string;
  selected: boolean;
  onSelect: (path: string) => void;
  cardId?: string;
  /**
   * How deep in the tree this row sits, or `undefined` in the flat list.
   *
   * ⚠️ **ITS PRESENCE IS ALSO WHAT HIDES THE DIRECTORY**, and that is one prop
   * doing two jobs on purpose: in a tree the folder is the row ABOVE, so
   * repeating it after every name is noise — while in the flat list that same
   * directory is the whole reason the row has a second half.
   */
  depth?: number;
  /**
   * Run a write verb on these paths, or `undefined` when this build cannot write
   * — in which case the row draws no ＋ and no ↶ at all (item 12).
   *
   * One callback for three verbs rather than three callbacks: the confirm, the
   * refresh and the error live in the parent, and three props would be three
   * chances for one of them to skip a step.
   */
  onWrite?: (verb: 'stage' | 'unstage' | 'discard', paths: readonly string[]) => void;
  /** open this file's hunk list (item 14), or `undefined` to draw no ⊞ */
  onHunks?: (path: string) => void;
  /** every change in this file is to comments (issue 1652): draw the tag */
  commentOnly?: boolean;
  /**
   * This row is a SUBMODULE (issue 1615): a click expands it instead of
   * selecting a diff, and it carries a caret and a tag.
   *
   * ⚠️ **AND ONLY THE VERBS THAT ACT ON THE RIGHT REPOSITORY.** Every verb here
   * runs in the superproject. ＋/− stage the submodule's POINTER, which is a real
   * superproject change, so they stay; ⏱ is the pointer's history, also real.
   * ↶ discard and ⊞ hunks would run in the superproject and never touch the
   * files inside, on a row that now lists those files — so they are absent. ⧉
   * and the viewer have no file to open on a folder.
   */
  submodule?: { open: boolean };
}): React.JSX.Element {
  const { t } = useTranslation();
  const row = props.row;
  const statusWord = t(`scm.letter.${letterKey(row.letter)}`);
  const inTree = props.depth !== undefined;
  const sub = props.submodule;
  return (
    <div
      className="scm-row"
      data-path={row.path}
      data-depth={props.depth}
      style={{
        display: 'flex',
        gap: 4,
        alignItems: 'center',
        borderRadius: 4,
        background: props.selected ? 'var(--rail-row-selected)' : 'transparent',
        minInlineSize: 0,
        paddingInlineStart: indentPx(props.depth),
        // the verbs are laid OVER the row's end (`.scm-row-acts`), so the row
        // is what they are positioned against
        position: 'relative',
      }}
      data-selected={props.selected ? 'true' : undefined}
    >
      <button
        type="button"
        className="scm-row-open"
        // The whole path, because the row shows the directory truncated and the
        // tail of a long directory is sometimes the question.
        title={row.path}
        // ⚠️ TWO KEYS, because a root-level file has no directory and the one-key
        // version interpolated the empty string: "README.md in , modified"
        // (review). The visible span was already omitted; the label was not.
        aria-label={
          sub
            ? t(sub.open ? 'scm.submodule.collapse' : 'scm.submodule.expand', { name: row.path, status: statusWord })
            : row.dir === ''
              ? t('scm.rowLabelRoot', { name: row.name, status: statusWord })
              : t('scm.rowLabel', { name: row.name, dir: row.dir, status: statusWord })
        }
        // `aria-current`, not `aria-pressed`: this row is not a toggle, it is the
        // one being shown — which is what `current` means (review). A submodule
        // row IS a disclosure, so it says `aria-expanded` instead.
        aria-current={props.selected ? 'true' : undefined}
        aria-expanded={sub ? sub.open : undefined}
        onClick={() => props.onSelect(row.path)}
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
          padding: '3px 4px',
          fontSize: 11,
          textAlign: 'left',
        }}
      >
        {sub && (
          <span aria-hidden="true" className="scm-submodule-caret" style={{ flexShrink: 0, color: 'var(--muted)' }}>
            {sub.open ? t('scm.caretOpen') : t('scm.caretClosed')}
          </span>
        )}
        <span
          // ⚠️ KEYED ON THE WORD, NOT THE GLYPH. `!` is not a valid CSS class
          // character, so `scm-letter-!` was an invalid selector — found the
          // moment a test tried to use it. The word is also what a reader of the
          // test wants to see.
          className={`scm-letter scm-letter-${letterKey(row.letter)}`}
          aria-hidden="true"
          style={{
            flexShrink: 0,
            inlineSize: 10,
            textAlign: 'center',
            color: letterInk(row.letter),
            fontFamily: 'var(--font-mono)',
            fontWeight: 600,
            fontSize: 10,
          }}
        >
          {row.letter}
        </span>
        <span
          className="scm-name"
          // THE NAME GETS ITS ROOM FIRST (#1142). It was `flex-shrink: 0` under
          // a 60% cap, which sounds generous and measured at 57px of a 232px
          // row — "PROGRESS.md" needs 81. It takes what it needs now, and only
          // shrinks when it alone is wider than the row; the directory beside
          // it has a zero basis, so it is the part that gives way.
          style={{ flex: '0 1 auto', minInlineSize: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
        >
          {row.name}
        </span>
        {/* A submodule in a merge conflict says so in its tag (issue 2000): the
            `!` and the Merge group say "conflict", the tag says what kind. */}
        {sub && (
          <span
            className="scm-submodule-tag"
            data-conflict={row.file.submodule?.conflict ? 'true' : undefined}
            title={t(row.file.submodule?.conflict ? 'scm.submodule.tagConflictTitle' : 'scm.submodule.tagTitle')}
            style={{
              flexShrink: 0,
              color: row.file.submodule?.conflict ? 'var(--status-crashed-ink)' : 'var(--muted)',
              fontSize: 9.5,
            }}
          >
            {t(row.file.submodule?.conflict ? 'scm.submodule.tagConflict' : 'scm.submodule.tag')}
          </span>
        )}
        {/* "comments only" (issue 1652) — after the NAME and before the
            directory, so it is the directory that gives way for it, the same
            rule the name itself follows. */}
        {props.commentOnly && (
          <span
            className="diff-comments-only-tag"
            data-testid="scm-row-comments-only"
            title={t('diff.commentsOnlyHint')}
          >
            {t('diff.commentsOnly')}
          </span>
        )}
        {/* The directory, and it is the part allowed to disappear. `direction:
            rtl` truncates the FRONT of it, so what survives is the folder the
            file is actually in rather than `src/renderer/src/…`.

            ⚠️ **NOT RENDERED AT ALL for a file at the repository root.** The
            bidi isolates the path goes through are real characters, so an empty
            directory produced a span containing two invisible code points — which
            is an empty box in the layout and, worse, something a text selector
            matches. Found by an e2e asserting on a sibling span. */}
        {row.dir !== '' && !inTree && (
        <span
          className="scm-dir"
          style={{
            flex: '1 1 0%',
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
      {/* ⚠️ **THE NUMBERS SIT IN THE ROW; THE ACTIONS ARE LAID OVER ITS END**
          (#1142). The row stays readable at rest and the verbs appear when you
          reach for them — CSS hover/focus-within rather than React state, so it
          costs no render, and `focus-within` is what makes them reachable by
          keyboard.

          They used to be described as "sharing one slot", and never did: this
          span carried an inline `display: flex`, which outranked the
          stylesheet's grid, so the numbers and the hidden buttons sat SIDE BY
          SIDE and every row kept ~125px of a 232px list empty. Measured, with
          the owner's own file names: 57px left for a name. That is the same
          inline-beats-stylesheet trap the note on `.scm-row-acts` below
          records, one element up. NO INLINE `display` HERE EITHER. */}
      <span className="scm-row-rest" style={{ flexShrink: 0 }}>
        <span className="scm-row-stat" style={{ fontFamily: 'var(--font-mono)', fontSize: 9.5, paddingInlineEnd: 4 }}>
          {row.stat === null ? (
            ''
          ) : row.stat.binary ? (
            <span style={{ color: 'var(--muted)' }} title={t('scm.binaryTitle')}>
              {t('scm.binary')}
            </span>
          ) : (
            <>
              <span style={{ color: 'var(--diff-added)' }}>{t('scm.plus', { n: row.stat.insertions })}</span>{' '}
              <span style={{ color: 'var(--diff-removed)' }}>{t('scm.minus', { n: row.stat.deletions })}</span>
            </>
          )}
        </span>
        {/* ⚠️ **NO INLINE `display` HERE, AND THE FIRST VERSION HAD ONE (found in
            review).** An inline style outranks any author stylesheet rule without
            `!important`, so `.scm-row-acts { display: none }` NEVER APPLIED: the
            verbs were painted on every row at rest, and hovering removed the
            numbers and added nothing — the slot was doubled at rest and halved on
            hover, which is the exact opposite of the arrangement the comment above
            describes. The layout lives in the class now. */}
        <span className="scm-row-acts">
          {/* ⧉ — item 5's panel, from the row rather than from the toolbar, which
              is where screen 1 draws it. ABSENT when there is nowhere to open one;
              the owner's rule about a control that does nothing. */}
          {!sub && canOpenDiffs() && (
            <button
              type="button"
              className="scm-act"
              data-testid="scm-row-popout"
              title={t('diff.openInPanel', { file: row.path })}
              aria-label={t('diff.openInPanel', { file: row.path })}
              onClick={() =>
                openDiff({
                  folder: props.folder,
                  path: row.path,
                  left: WORKING_TREE_LEFT,
                  right: WORKING_TREE_RIGHT,
                  attributionCardId: props.attributionCardId,
                })
              }
            >
              {t('diff.openInPanelIcon')}
            </button>
          )}
          {/* ⏱ — this file's history (item 10). It pins the History tab to this
              path and switches to it; the chip there is how you get back. ABSENT
              when there is no card to switch or nowhere to switch it, which is the
              owner's rule about a control with nothing to do.

              TWO THINGS ABOUT THIS, BOTH NOTED IN REVIEW AND BOTH DELIBERATE:

              `canShowFileHistory()` is read during render with no subscription,
              so a Changes tab that renders before `App`'s mount effect installs
              the opener draws no ⏱ and heals on the next render (the status
              fetch). `canOpenDiffs()` two buttons up has had exactly this shape
              since item 5; a subscription for a value that flips once per
              renderer lifetime would be machinery for nothing.

              And the boolean `requestFileHistory` returns is DISCARDED on
              purpose. It is false only when the grid itself threw, and in that
              case the pin still stands (the module's own test pins that), so the
              user who switches tabs by hand still gets the answer. Saying
              something would mean a toast about an internal failure the user
              cannot act on. The silence is the decision, not an oversight. */}
          {props.cardId && canShowFileHistory() && (
            <button
              type="button"
              className="scm-act"
              data-testid="scm-row-history"
              title={t('scm.fileHistory', { file: row.path })}
              aria-label={t('scm.fileHistory', { file: row.path })}
              onClick={() => requestFileHistory(props.cardId, props.folder, row.path)}
            >
              {t('scm.fileHistoryIcon')}
            </button>
          )}
          {!sub && (
            <button
              type="button"
              className="scm-act"
              title={t('diff.openInViewer', { file: row.path })}
              aria-label={t('diff.openInViewer', { file: row.path })}
              onClick={() => openDocument(joinFolderPath(props.folder, row.path), props.attributionCardId)}
            >
              {t('diff.openInViewerIcon')}
            </button>
          )}
          {/* ⚠️ **↶ AND ＋ — THE SLOT IS FULL AT LAST (item 12).** This comment
              used to say they were absent *"because a row with a `＋` that does
              nothing is worse than a row with no `＋`"*, which is the owner's own
              rule and the reason the scope was layers 1 AND 2 together. They are
              still absent — not disabled — when the build cannot write at all.

              ⚠️ **AND WHICH VERBS A ROW GETS DEPENDS ON ITS GROUP, because the
              group is what the row is ABOUT.** A staged row can only be
              UNSTAGED: offering it a ＋ would be a button for something already
              done, and offering it ↶ would mean discarding a change the user has
              deliberately kept. An unstaged or untracked row gets ＋ and ↶. A
              CONFLICTED row gets neither — `git.write`'s own refusal explains
              why, and drawing a verb main will refuse is the thing this comment
              has always been about. */}
          {props.onWrite && row.group !== 'merge' && (
            <>
              {row.group === 'staged' ? (
                <button
                  type="button"
                  className="scm-act"
                  data-testid="scm-row-unstage"
                  title={t('scm.unstage', { file: row.path })}
                  aria-label={t('scm.unstage', { file: row.path })}
                  onClick={() => props.onWrite?.('unstage', [row.path])}
                >
                  {t('scm.unstageIcon')}
                </button>
              ) : (
                <>
                  {!sub && (
                    <button
                      type="button"
                      className="scm-act"
                      data-testid="scm-row-discard"
                      title={t('scm.discard', { file: row.path })}
                      aria-label={t('scm.discard', { file: row.path })}
                      onClick={() => props.onWrite?.('discard', [row.path])}
                    >
                      {t('scm.discardIcon')}
                    </button>
                  )}
                  {/* ⊞ — stage PART of this file (item 14). Only on an unstaged
                      TRACKED row: git has no hunks for a file it has never seen,
                      so an untracked row would offer to split something that has
                      no parts. Absent when the build cannot do it at all. */}
                  {!sub && props.onHunks && row.group === 'unstaged' && (
                    <button
                      type="button"
                      className="scm-act"
                      data-testid="scm-row-hunks"
                      title={t('scm.hunks')}
                      aria-label={t('scm.hunks')}
                      onClick={() => props.onHunks?.(row.path)}
                    >
                      {t('scm.hunksIcon')}
                    </button>
                  )}
                  <button
                    type="button"
                    className="scm-act"
                    data-testid="scm-row-stage"
                    title={t('scm.stage', { file: row.path })}
                    aria-label={t('scm.stage', { file: row.path })}
                    onClick={() => props.onWrite?.('stage', [row.path])}
                  >
                    {t('scm.stageIcon')}
                  </button>
                </>
              )}
            </>
          )}
        </span>
      </span>
    </div>
  );
}

/**
 * The commit box (E24 Git v2 item 13) — screen 1.
 *
 * ⚠️ **ONE COMMIT PATH, NOT TWO, which the design record calls "E24's own
 * rule".** There is exactly one button that commits. Amend, sign-off and
 * no-verify are checkboxes behind the ⋯ — modifiers of that one path. Two primary
 * buttons that both commit is how somebody amends by accident, and an amend
 * rewrites history: if the commit has been pushed, the next push needs a force.
 *
 * ⚠️ **ITS OWN COMPONENT BECAUSE IT HOLDS THE DRAFT, AND THE DRAFT MUST SURVIVE
 * THE LIST REDRAWING UNDERNEATH IT.** `ScmSidebar` re-renders on every status
 * refresh — which, since item 12, happens after every stage and every discard —
 * and a half-typed message living in that component's state would be at the mercy
 * of all of them.
 */
function CommitBox(props: {
  folder: string;
  /** how many files a commit would capture, from the UNFILTERED status */
  staged: number;
  onDone: (outcome: WriteOutcome) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [message, setMessage] = React.useState('');
  const [flags, setFlags] = React.useState<CommitFlags>({});
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  /** what the last commit did, so the box says it landed rather than just emptying */
  const [said, setSaid] = React.useState<string | null>(null);

  const ready = hasSomethingToCommit(props.staged, flags);
  const hasMessage = message.trim() !== '';
  /**
   * Why the button is off, in words, when it is off.
   *
   * ⚠️ **A DISABLED BUTTON THAT DOES NOT SAY WHY IS A DEAD END**, and the two
   * reasons have different fixes: write something, or stage something. `title`
   * AND `aria-label`, because Chromium never shows a `title` on keyboard focus —
   * the lesson `GitDiffView`'s layout toggle already records.
   */
  const why = !hasMessage ? t('scm.commitNoMessage') : !ready ? t('scm.commitNothing') : undefined;

  const run = React.useCallback(async () => {
    setBusy(true);
    const outcome = await commitChanges(props.folder, message, flags);
    setBusy(false);
    if (outcome.ok) {
      // ⚠️ **THE DRAFT IS CLEARED ONLY ON SUCCESS.** A failed commit — a hook said
      // no, nothing was staged — must not cost the user the message they wrote.
      setMessage('');
      setFlags({});
      setSaid(t('scm.commitDone', { count: Math.max(props.staged, 1) }));
    } else {
      setSaid(null);
    }
    props.onDone(outcome);
  }, [props, message, flags, t]);

  const submit = (): void => {
    if (!hasMessage || !ready || busy) return;
    void run();
  };

  return (
    <div
      className="scm-commit"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 3,
        padding: '4px 6px',
        borderBlockEnd: '1px solid var(--border)',
      }}
    >
      <textarea
        className="scm-commit-message"
        value={message}
        rows={2}
        onChange={(e) => {
          setMessage(e.target.value);
          setSaid(null);
        }}
        onKeyDown={(e) => {
          // ⚠️ **Ctrl/Cmd+Enter COMMITS, AND PLAIN ENTER DOES NOT.** A commit
          // message has a body as often as not — this repository's own are mostly
          // body — so Enter has to be a newline. The placeholder says so, because
          // a shortcut nobody is told about is a shortcut nobody uses.
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            submit();
          }
        }}
        placeholder={t('scm.messagePlaceholder')}
        aria-label={t('scm.messageLabel')}
        style={{
          inlineSize: '100%',
          resize: 'vertical',
          background: 'var(--card-bg)',
          color: 'var(--text)',
          border: '1px solid var(--control-edge)',
          borderRadius: 4,
          padding: '3px 6px',
          fontFamily: 'var(--font-ui)',
          fontSize: 11,
        }}
      />
      <div style={{ display: 'flex', gap: 4, alignItems: 'center', minInlineSize: 0 }}>
        <button
          type="button"
          className="scm-commit-btn"
          data-testid="scm-commit"
          disabled={!hasMessage || !ready || busy}
          title={why}
          aria-label={why}
          onClick={submit}
          style={{
            flex: 1,
            minInlineSize: 0,
            background: hasMessage && ready ? 'var(--rail-row-selected)' : 'transparent',
            border: '1px solid var(--control-edge)',
            borderRadius: 4,
            color: hasMessage && ready ? 'var(--text)' : 'var(--muted)',
            cursor: hasMessage && ready && !busy ? 'pointer' : 'default',
            padding: '3px 6px',
            fontSize: 11,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {/* The COUNT is on the button, because what a commit will capture is the
              one thing worth knowing before pressing it — and `git commit` takes
              the whole index, not whatever the filter is showing. */}
          {flags.amend
            ? t('scm.commitAmend')
            : props.staged > 0
              ? t('scm.commitCount', { count: props.staged })
              : t('scm.commit')}
        </button>
        <button
          type="button"
          className="scm-commit-opts"
          data-testid="scm-commit-options"
          aria-expanded={menuOpen}
          title={t('scm.commitOptions')}
          aria-label={t('scm.commitOptions')}
          onClick={() => setMenuOpen((v) => !v)}
          style={{
            flexShrink: 0,
            background: 'transparent',
            border: '1px solid var(--control-edge)',
            borderRadius: 4,
            color: 'var(--muted)',
            cursor: 'pointer',
            padding: '3px 5px',
            fontSize: 11,
            lineHeight: 1,
          }}
        >
          {t('scm.commitOptionsIcon')}
        </button>
      </div>
      {/* ⚠️ **AMEND IS ANNOUNCED OUTSIDE THE MENU ONCE IT IS ON.** The menu
          closes; the mode does not. Somebody who ticked amend, shut the ⋯ and
          then pressed a button reading "Commit" would rewrite a commit without
          being reminded — so the button changes its own words AND this says it
          again where the eye lands. */}
      {flags.amend && !menuOpen && (
        <span
          className="scm-amend-on"
          style={{ color: 'var(--status-working-ink)', fontSize: 9.5 }}
        >
          {t('scm.amendOn')}
        </span>
      )}
      {menuOpen && (
        <div
          className="scm-commit-menu"
          role="group"
          aria-label={t('scm.commitOptions')}
          style={{ display: 'flex', flexDirection: 'column', gap: 2, paddingBlockStart: 2 }}
        >
          {/* Real checkboxes with real labels — §5.32 rule 1. A `div` with a tick
              glyph would mean reimplementing Space, focus and the announcement,
              and none of them ever are. */}
          {(
            [
              ['amend', 'scm.optAmend'],
              ['signoff', 'scm.optSignoff'],
              ['noVerify', 'scm.optNoVerify'],
            ] as const
          ).map(([key, label]) => (
            <label
              key={key}
              style={{
                display: 'flex',
                gap: 5,
                alignItems: 'center',
                color: 'var(--muted)',
                fontSize: 10,
              }}
            >
              <input
                type="checkbox"
                data-testid={`scm-commit-${key}`}
                checked={flags[key] === true}
                onChange={(e) => setFlags((f) => ({ ...f, [key]: e.target.checked }))}
              />
              {t(label)}
            </label>
          ))}
        </div>
      )}
      {said !== null && (
        <span
          className="scm-commit-said"
          role="status"
          style={{ color: 'var(--muted)', fontSize: 9.5 }}
        >
          {said}
        </span>
      )}
    </div>
  );
}

/**
 * Staging part of a file (E24 Git v2 item 14) — screen 8.
 *
 * ⚠️ **A LIST OF HUNKS, NOT HUNK HEADERS INSIDE MONACO, and that is a deliberate
 * choice rather than a shortcut.** Screen 8 draws `＋ Stage hunk` on a band
 * between the code. Monaco's diff editor owns its own viewport, its own folding
 * and its own line decorations; injecting interactive bands into it means view
 * zones positioned by line number, re-measured on every fold, every layout toggle
 * and every re-diff — and getting one wrong puts a button next to the wrong
 * change, which is the one failure this item cannot have.
 *
 * So the hunks are listed beneath the diff, each saying where it starts and how
 * much it changes, each with its own ＋. The diff above is unchanged and still
 * does the reading. A band inside Monaco is a later refinement of this surface,
 * not a different feature.
 *
 * ⚠️ **AND NO CONFIRM, which is the difference from item 12's ↶.** Everything
 * here applies to the INDEX only — measured, the file on disk is never written —
 * so nothing can be lost and the same button undoes it.
 */
function HunkList(props: {
  folder: string;
  path: string;
  /** re-read the status after a change, so the groups catch up */
  onChanged: () => void;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [dto, setDto] = React.useState<HunksDto | null>(null);
  /**
   * Two errors, not one, and a test is what forced them apart.
   *
   * ⚠️ **THE APPLY'S ERROR WAS BEING WIPED BY THE RELOAD THAT FOLLOWS IT.** Every
   * apply is followed by a re-read (the hunks have MOVED), and the re-read
   * succeeds — so a single `failed` was set to the refusal and then immediately
   * cleared to `null`. The user would have seen a hunk that did not stage and no
   * reason anywhere, which is the exact failure item 12's write-error line exists
   * to prevent. `readFailed` is about the LIST; `applyFailed` is about the last
   * button press, and it is the one that wins on screen.
   */
  const [readFailed, setReadFailed] = React.useState<string | null>(null);
  const [applyFailed, setApplyFailed] = React.useState<string | null>(null);
  const failed = applyFailed ?? readFailed;
  const [busy, setBusy] = React.useState(false);
  /**
   * Which round of asking we are on.
   *
   * The same guard every reader in this epic carries: an answer from a superseded
   * round must be DROPPED rather than written over a fresher one. Reachable here
   * by staging a hunk while the previous read is still in flight.
   */
  const round = React.useRef(0);
  /**
   * Line picking (issue 1056): which hunks have their lines shown, and which
   * lines are picked, as `lineKey(hunk, line)`.
   *
   * ⚠️ **THE PICKS ARE CLEARED WHENEVER A NEW LIST ARRIVES.** They are positions
   * in THIS read of the diff; after any staging the hunks have moved, and a pick
   * kept across the re-read would point at whatever line now sits where the old
   * one was. Which hunks are OPEN is kept — that only decides what is drawn.
   */
  const [openHunks, setOpenHunks] = React.useState<ReadonlySet<number>>(new Set());
  const [picked, setPicked] = React.useState<ReadonlySet<string>>(new Set());
  /**
   * How many hunks the last list had. Open parts are remembered by POSITION, so
   * when a part drops out (fully staged) the positions shift and a different
   * part would come up open — in that case they are all closed instead.
   */
  const shownCount = React.useRef<number | null>(null);

  const reload = React.useCallback((): Promise<void> => {
    const mine = ++round.current;
    return readHunks(props.folder, props.path).then((next) => {
      if (round.current !== mine) return;
      // `null` is "we learned nothing", which is NOT "no hunks" — a file with
      // nothing unstaged really has an empty list, and drawing the same thing for
      // both would tell a user their change had vanished.
      if (next === null) setReadFailed(t('scm.hunkUnreadable', { reason: '' }));
      else {
        setReadFailed(next.unreadable ? t('scm.hunkUnreadable', { reason: next.unreadable }) : null);
        setDto(next);
        setPicked(new Set());
        if (shownCount.current !== null && shownCount.current !== next.hunks.length) {
          setOpenHunks(new Set());
        }
        shownCount.current = next.hunks.length;
      }
    });
  }, [props.folder, props.path, t]);

  React.useEffect(() => {
    void reload();
    return () => {
      ++round.current;
    };
  }, [reload]);

  const act = async (hunk: HunkDto, reverse: boolean): Promise<void> => {
    if (!dto || busy) return;
    setBusy(true);
    const outcome = await applyOneHunk(props.folder, dto, hunk, { reverse });
    setBusy(false);
    setApplyFailed(outcome.ok ? null : (outcome.reason ?? null));
    // ⚠️ RELOADED EITHER WAY. The hunks have MOVED if one of them was staged, so
    // a list left as it was would offer to stage a hunk that no longer exists at
    // those line numbers — and that patch would be refused, or worse applied
    // somewhere else.
    void reload();
    props.onChanged();
  };

  /**
   * Stage the picked lines — from any number of this file's hunks, in ONE apply.
   *
   * ⚠️ A selection the synthesiser refuses (a line that would land after a last
   * line with no newline, which git accepts and gets wrong) never reaches git, so
   * there is nothing to reload: the index has not moved, and the picks stay so
   * the user can add the line next to it instead of starting again.
   *
   * ⚠️⚠️ **BUSY UNTIL THE NEW LIST HAS ARRIVED, AND THE PICKS CLEARED AT ONCE**
   * (review). Item 14's ＋ goes un-busy before its reload, and that is safe there:
   * a whole-hunk patch applied twice is refused by its own context. A
   * zero-context patch is not — measured, the same insertion applied twice is
   * accepted twice. So a second press between the apply and the re-read would
   * stage the same lines again; nothing here can be pressed until the list the
   * picks belonged to has been replaced.
   */
  const linesInFlight = React.useRef(false);
  const stageLines = async (): Promise<void> => {
    // the ref as well as the state: two presses in one tick both see the old
    // `busy`, and only a ref is already true for the second
    if (!dto || busy || linesInFlight.current || picked.size === 0) return;
    linesInFlight.current = true;
    setBusy(true);
    try {
      await stageLinesNow(dto);
    } finally {
      linesInFlight.current = false;
      setBusy(false);
    }
  };
  const stageLinesNow = async (current: HunksDto): Promise<void> => {
    const outcome = await applySelectedLines(props.folder, props.path, current, picked);
    if (outcome.why === 'no-newline' || outcome.why === 'nothing-picked') {
      setApplyFailed(outcome.why === 'no-newline' ? t('scm.linesNoNewline') : null);
      return;
    }
    setPicked(new Set());
    setApplyFailed(
      outcome.why === 'changed' ? t('scm.linesChanged') : outcome.ok ? null : (outcome.reason ?? null)
    );
    // RELOADED EITHER WAY, for item 14's reason: the hunks have moved (or, for
    // `changed`, had already moved under the list).
    props.onChanged();
    await reload();
  };

  const toggleOpen = (i: number): void =>
    setOpenHunks((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });

  const togglePick = (key: string): void =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div
      className="scm-hunks"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        borderBlockStart: '1px solid var(--border)',
        padding: '4px 6px',
        // taller than item 14's 180 because a part can now be opened to its lines
        maxBlockSize: 260,
        overflowY: 'auto',
      }}
    >
      <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
        <span
          style={{
            flex: 1,
            minInlineSize: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            color: 'var(--muted)',
            fontSize: 10,
          }}
        >
          {t('scm.hunksTitle', { file: props.path })}
        </span>
        {/* ⚠️ ABSENT UNTIL A LINE IS PICKED, not greyed — the rule every verb in
            this pane follows. One button for the whole file, so picks from two
            parts go in one action. */}
        {picked.size > 0 && (
          <button
            type="button"
            className="scm-act scm-lines-stage"
            data-testid="scm-lines-stage"
            disabled={busy}
            style={{ color: 'var(--text)', border: '1px solid var(--border)' }}
            onClick={() => void stageLines()}
          >
            {t('scm.linesStage', { count: picked.size })}
          </button>
        )}
        <button
          type="button"
          className="scm-act"
          data-testid="scm-hunks-close"
          title={t('scm.hunkClose')}
          aria-label={t('scm.hunkClose')}
          onClick={props.onClose}
        >
          {t('history.unpinIcon')}
        </button>
      </div>
      {failed !== null && (
        <span role="status" style={{ color: 'var(--status-crashed-ink)', fontSize: 10 }}>
          {failed}
        </span>
      )}
      {dto !== null && dto.hunks.length === 0 && failed === null && (
        <span className="scm-hunks-none" style={{ color: 'var(--muted)', fontSize: 10 }}>
          {t('scm.hunkNone')}
        </span>
      )}
      {dto?.hunks.map((hunk, i) => {
        const label = hunkLabel(hunk);
        const open = openHunks.has(i);
        return (
          <React.Fragment key={`${i}:${hunk.header}`}>
          <div
            // ⚠️ KEYED BY INDEX *AND* HEADER (on the fragment). The header alone is
            // not unique — two hunks of one file can have identical `@@` lines
            // after a change — and the index alone would let React reuse a row for
            // a different hunk once the list shifts under a staging.
            className="scm-hunk"
            data-hunk={hunk.header}
            style={{ display: 'flex', gap: 4, alignItems: 'center', minInlineSize: 0 }}
          >
            <button
              type="button"
              className="scm-act"
              data-testid="scm-hunk-lines"
              aria-expanded={open}
              title={t('scm.hunkLines')}
              aria-label={t('scm.hunkLines')}
              onClick={() => toggleOpen(i)}
            >
              {open ? t('scm.hunkLinesOpenIcon') : t('scm.hunkLinesIcon')}
            </button>
            <span
              className="scm-hunk-label"
              style={{
                flex: 1,
                minInlineSize: 0,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                fontFamily: 'var(--font-mono)',
                fontSize: 9.5,
              }}
            >
              {t(label.key, label.values)}
            </span>
            <button
              type="button"
              className="scm-act"
              data-testid="scm-hunk-stage"
              disabled={busy}
              title={t('scm.hunkStage')}
              aria-label={t('scm.hunkStage')}
              onClick={() => void act(hunk, false)}
            >
              {t('scm.stageIcon')}
            </button>
          </div>
          {open && (
            <div
              className="scm-hunk-lines"
              role="group"
              aria-label={t(label.key, label.values)}
              style={{
                display: 'flex',
                flexDirection: 'column',
                paddingInlineStart: 14,
                fontFamily: 'var(--font-mono)',
                fontSize: 9.5,
              }}
            >
              {hunk.lines.map((line, j) => {
                // A `\ No newline` note belongs to the line above it: the
                // synthesiser carries it, and it is not something to pick. Said
                // in words, because a line that only lost its line break would
                // otherwise show as `-b` / `+b` with no visible difference.
                if (line[0] === '\\') {
                  return (
                    <span
                      key={j}
                      className="scm-line-note"
                      style={{ color: 'var(--muted)', paddingInlineStart: 17, fontStyle: 'italic' }}
                    >
                      {t('scm.lineNoEol')}
                    </span>
                  );
                }
                // ⚠️ DRAWN WITHOUT A CARRIAGE RETURN, SENT WITH IT. A CRLF file's
                // lines arrive ending in `\r`; the patch keeps those bytes, the
                // screen does not need them.
                const shown = line.replace(/\r$/, '');
                const lineStyle: React.CSSProperties = {
                  display: 'flex',
                  gap: 4,
                  alignItems: 'center',
                  minInlineSize: 0,
                  whiteSpace: 'pre',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                };
                if (!isPickable(line)) {
                  return (
                    <span
                      key={j}
                      className="scm-line scm-line-context"
                      style={{ ...lineStyle, color: 'var(--muted)', paddingInlineStart: 17 }}
                    >
                      {shown}
                    </span>
                  );
                }
                const key = lineKey(i, j);
                return (
                  <label
                    key={j}
                    className="scm-line"
                    data-line-kind={line[0]}
                    style={{
                      ...lineStyle,
                      // the diff's own tints, with the text in the normal ink so
                      // it stays readable on every theme
                      background: line[0] === '+' ? 'var(--diff-added-bg)' : 'var(--diff-removed-bg)',
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      data-testid="scm-line-pick"
                      checked={picked.has(key)}
                      disabled={busy}
                      onChange={() => togglePick(key)}
                      style={{ margin: 0 }}
                    />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{shown}</span>
                  </label>
                );
              })}
            </div>
          )}
          </React.Fragment>
        );
      })}
    </div>
  );
}
