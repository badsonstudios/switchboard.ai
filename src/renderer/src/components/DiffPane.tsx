// Diff viewer pane (P1-E5-02): a file list with VCS badges, and the diff body
// beside it. One pane per session.
//
// ⚠️ **THE MONACO WIRING LEFT THIS FILE (E24 Git v2 item 5) AND NOTHING ABOUT IT
// CHANGED.** Design record §3 turns a diff into a dock panel, which means the
// same editor has two hosts: this tab's in-place preview and a `gitdiff-` panel. So
// the editor, the find publication (§5.31), the `diff-places` scroll memory, the
// theme handling and the narrow-pane verdict all moved to `MonacoDiff` —
// verbatim, comments and all, because each of those comments records a bug that
// was paid for once already. What is LEFT here is the thing a dock panel does not
// have: the file list, and the decision of which file to show.
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { answered } from '../../../shared/ipc/refusal';
import { useTranslation } from 'react-i18next';
import {
  getDiffLayout,
  setDiffLayout,
  subscribeDiffLayout,
  type DiffLayout,
} from '../lib/diff-layout';
import { forgetDiffPlace, placeIsStillThere, readDiffPlace } from '../lib/diff-places';
import { sameChanges, type GitStatusDto } from '../lib/git-status';
import { insideChangedSubmodule } from '../lib/git-submodule';
import { MonacoDiff, type DiffLayoutState } from './MonacoDiff';
import { ScmSidebar } from './ScmSidebar';
import { getGitStatus, putGitStatus, subscribeGitStatus } from '../lib/git-status-store';
import { canOpenDiffs, openDiff } from '../lib/diff-open';
import { WORKING_TREE_LEFT, WORKING_TREE_RIGHT } from '../lib/diff-panels';
import { getDiffViewToggle, subscribeDiffViewPrefs } from '../lib/diff-view-prefs';
import { languageForPath } from '../lib/diff-language';
import { findCommentOnlyHunks, wholeFileCommentOnly } from '../lib/comment-only-monaco';
import { commentTagCandidates } from '../lib/comment-only';

/**
 * Most files the Changes tab classifies for its "comments only" tag (issue
 * 1652) per status read. Each one is a file read, a line diff and a tokenize on
 * this thread; past this many the rest of the list simply carries no tag.
 */
const MAX_TAGGED_FILES = 50;
const NO_PATHS: ReadonlySet<string> = new Set();


export function DiffPane(props: {
  folder: string;
  /** Monaco has exactly two skins, so this takes the RESOLVED answer rather
   *  than a theme id it would have to guess a light/dark verdict from. */
  colorScheme: 'light' | 'dark';
  /** the card this pane belongs to — how Ctrl+F reaches THIS editor and no
   *  other (P2-E17-02). Absent on a card with no durable id: no registration,
   *  and the bar greys with a reason. */
  cardId?: string;
  /**
   * The card whose changes these are (P2-E16-03, §5.24).
   *
   * A Changes tab is a session's surface, so a file opened from one is opened
   * FROM that session and the viewer says so — an accent tint and a `↳ session`
   * chip. Optional because this pane is also rendered by tests and could one
   * day be pointed at a folder with no session behind it.
   */
  attributionCardId?: string;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [status, setStatus] = useState<GitStatusDto | null>(null);
  /** what this pane last read, and for which folder — see `shared` below */
  const lastRead = useRef<{ folder: string; status: GitStatusDto } | null>(null);
  // Seeded from the place this card was last left (#562) — see lib/diff-places.
  const [selected, setSelected] = useState<string | null>(
    () => readDiffPlace(props.cardId)?.selected ?? null
  );
  // Workspace-wide, not per-card (#532): "how I read a diff" is a habit, not a
  // property of one session, and the palette command has no card in hand. Read
  // here as well as in the body, because the TOGGLE's pressed state is the
  // PREFERENCE while the body draws the EFFECTIVE layout — and the whole of #532
  // is that those two can legitimately differ.
  const layoutPref = useSyncExternalStore(subscribeDiffLayout, getDiffLayout);
  /**
   * Bumped by the sidebar's ⟲ to re-ask main.
   *
   * ⚠️ **A COUNTER, NOT A BOOLEAN OR A CALLBACK.** The status read is an effect
   * keyed on the folder; a refresh is "run that effect again", and a counter in
   * its deps is the only spelling of that which cannot miss two presses in a row.
   * There is no watcher on a repository — the same trade the Explorer makes — so
   * this is the whole of the manual refresh story.
   */
  const [refreshes, setRefreshes] = useState(0);
  /**
   * The file whose diff is a one-line notice rather than a diff, as the editor
   * last reported it, or `null` (#1757).
   *
   * ⚠️ **A CLICK ON THE SELECTED ROW RELOADS ONLY THIS.** It used to reload
   * nothing — `setSelected` to the same path is no change, so the load effect
   * never ran — and a file that was locked when it was clicked kept saying
   * "could not be read" after the lock went, until another file was clicked
   * and then this one. A notice has no scroll position to lose, so reloading
   * it costs nothing; a drawn diff is left alone, because reloading it swaps
   * both models and puts the reader back at the top.
   */
  const [noticeFor, setNoticeFor] = useState<string | null>(null);
  /** bumped to make the editor load the selected file again — see `noticeFor` */
  const [reloads, setReloads] = useState(0);
  const select = (path: string): void => {
    if (path === selected && path === noticeFor) setReloads((n) => n + 1);
    setSelected(path);
  };

  /**
   * Files whose whole change is comments (issue 1652), for the list's tag.
   *
   * ONLY WHILE "Hide comment-only changes" IS ON: it is that feature's tag, and
   * with the toggle off it costs nothing. ⚠️ **RECOMPUTED ON EVERY STATUS READ
   * AND CLEARED FIRST, NEVER CARRIED OVER.** A file whose comment edit is
   * followed by a code edit can keep the same `+/−`, so a tag kept from the
   * last read could tell the reader to skip a behaviour change — the one thing
   * this feature must never do.
   */
  const hideCommentOnly = useSyncExternalStore(subscribeDiffViewPrefs, () =>
    getDiffViewToggle('hideCommentOnly')
  );
  const [commentOnly, setCommentOnly] = useState<ReadonlySet<string>>(NO_PATHS);
  useEffect(() => {
    setCommentOnly(NO_PATHS);
    if (!hideCommentOnly || !status?.isRepo) return;
    let cancelled = false;
    const folder = props.folder;
    void (async () => {
      const found = new Set<string>();
      for (const path of commentTagCandidates(status).slice(0, MAX_TAGGED_FILES)) {
        try {
          const v = answered(await window.switchboard.git.fileVersions(folder, path));
          if (cancelled) return;
          if (!v || v.skipped) continue;
          const result = await findCommentOnlyHunks(
            v.original,
            v.modified,
            languageForPath(path),
            // the tag is decided WITH whitespace: see `CommentOnlyAnswer.wholeFile`
            false
          );
          if (cancelled) return;
          if (wholeFileCommentOnly(result)) {
            found.add(path);
            setCommentOnly(new Set(found));
          }
        } catch {
          // fail-open: one unreadable file costs its own tag, not the list's
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [status, hideCommentOnly, props.folder]);

  useEffect(() => {
    // ⚠️ **CANCELLED ON FOLDER CHANGE AND ON REFRESH (found in review).** Without
    // it, two quick ⟲ presses start two reads — a status plus two diffs each —
    // whose durations differ, and WHICHEVER FINISHES LAST WINS, which can be the
    // older snapshot. A folder change mid-flight applied the previous folder's
    // status, and its `setSelected` reconciliation, to the new one. The sibling
    // reader of this same channel in `SessionGrid` has carried this flag all
    // along; the refresh button is what made the race reachable by a user in one
    // second.
    let cancelled = false;
    // `true` — ASK FOR THE NUMBERS (item 7). This tab is the one that draws them,
    // and the two extra `git diff` invocations are why the card header's poll
    // leaves the flag off. See `GitStatus.stats`.
    void window.switchboard.git.status(props.folder, true).then((s) => {
      if (cancelled) return;
      // `answered` BEFORE the cast (#650). `git:status` is declared
      // `Promise<unknown>`, so this cast is the only thing between the wire and
      // a typed record — and the brand cast into `GitStatusDto` becomes the
      // pane's `status`. The file list then reads `status.files.map` on the
      // next render; the `setSelected` block below reaches `next.files.map`
      // too, though only when a file was already selected. Either way it is a
      // throw inside a `.then` driven with `void`.
      //
      // Fail-open is to learn nothing: the pane keeps the status it had, which
      // on first mount is `null` — an EMPTY pane (the "no changes" copy is
      // gated behind `isRepo`, so it does not appear), not a crash and not a
      // lie about the working tree.
      const next = answered(s) as GitStatusDto | undefined;
      if (!next) return;
      setStatus(next);
      lastRead.current = { folder: props.folder, status: next };
      // ⚠️ **AND SHARE IT, so the Explorer draws THIS answer (E24 Git v2 item
      // 11).** Design §4 item 11 asks for "the same status source", and this is
      // the half that makes it a shared MOMENT rather than merely a shared shape:
      // this tab's read includes the per-file numbers, so handing it to the store
      // means the tree's badges and the sidebar's rows cannot disagree about
      // whether a file is modified — and no second `git status` is spent.
      putGitStatus(props.folder, next);
      // A REMEMBERED FILE IS ONLY AS GOOD AS THE CHANGE UNDER IT (#562 review).
      // Between leaving the tab and coming back, the change can have been
      // committed, discarded or the file deleted — and `git.fileVersions` does
      // not fail for any of those, it returns EMPTY STRINGS. Restoring it would
      // paint a blank two-pane diff with no row highlighted and nothing on
      // screen saying why, which reads as breakage. Drop it and start clean.
      setSelected((cur) => {
        if (!cur) return cur;
        const paths = next.files.map((f) => f.path);
        if (placeIsStillThere({ selected: cur, line: 1 }, paths)) return cur;
        // A file inside a changed submodule (issue 1615) is never in the
        // superproject's list — only the submodule's own row is — so it stays
        // while that submodule still has changes.
        if (insideChangedSubmodule(cur, next)) return cur;
        // ⚠️ `pendingLine.current = null` stood here and MOVED WITH THE EDITOR
        // (E24 Git v2 item 5). `forgetDiffPlace` is what the body reads its
        // remembered line from, so clearing the record is what clears the
        // pending restore — the ref was belt to that braces and is now inside
        // `MonacoDiff`, which is also where it is consumed.
        forgetDiffPlace(props.cardId);
        return null;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [props.folder, props.cardId, refreshes]);

  /**
   * SOMEBODY ELSE LOOKED, AND SAW SOMETHING DIFFERENT (E43). The Explorer stands
   * beside this tab and reads git when it opens and on its own Refresh, so
   * without this its letters and this list can disagree on one screen.
   *
   * Asked again rather than adopted: the store's answer may lack the per-file
   * numbers this list draws. ⚠️ **ONLY WHEN THE LIST OF CHANGES DIFFERS, never on
   * every notify.** Two Changes tabs on one folder each write their answer to the
   * store, and "somebody wrote" would have them re-asking each other forever.
   * Compared with a ref and not with `status`: the store's notify can render
   * before this pane's own `setStatus` does, and that frame would look like news.
   */
  const shared = useSyncExternalStore(subscribeGitStatus, () => getGitStatus(props.folder));
  useEffect(() => {
    const own = lastRead.current;
    if (!shared || own?.folder !== props.folder || sameChanges(shared, own.status)) return;
    setRefreshes((n) => n + 1);
  }, [shared, props.folder]);

  /**
   * What the body is drawing, as the body reported it.
   *
   * ⚠️ **REPORTED UP RATHER THAN DERIVED HERE, and the narrow verdict is why.**
   * The effective layout depends on the editor's own measured width — which is
   * not the card's width, because the sidebar takes its 240px off the front first —
   * so only the body can know it. The toolbar below needs the answer to label a
   * toggle whose pressed state is sometimes not what is on screen (#532), and a
   * second measurement up here would be a second answer that could disagree.
   */
  const [body, setBody] = useState<DiffLayoutState>({ layout: 'side-by-side', narrowed: false });
  const narrowed = body.narrowed;

  // ⚠️ `gitPaneState` AND THE BADGE WORDS MOVED TO `ScmSidebar` (items 6 and 7).
  // The three-state decision belongs with the list that draws it, and the badge
  // was `mod` / `staged` / `both` / `new` in 9px mono — design §1.2 cause 1, the
  // ONLY thing distinguishing four kinds of change. It is a coloured letter in a
  // named group now, which is git's own vocabulary and a shape every git GUI uses.

  return (
    <div style={{ blockSize: '100%', display: 'flex', background: 'var(--card-bg)' }}>
      {/* The sidebar (E24 Git v2 items 6 and 7). Was a flat 200px list of full
          relative paths with a word chip — the owner's "everything's kind of just
          smashed together". `ScmSidebar` owns the groups, the rows, the header and
          the totals; this pane owns which file the body is showing. */}
      <ScmSidebar
        folder={props.folder}
        status={status}
        selected={selected}
        onSelect={select}
        attributionCardId={props.attributionCardId}
        cardId={props.cardId}
        onRefresh={() => {
          setRefreshes((n) => n + 1);
          // ⟲ re-reads git status; a notice on screen is read again with it (#1757)
          if (selected !== null && selected === noticeFor) setReloads((n) => n + 1);
        }}
        commentOnly={commentOnly}
      />
      <div style={{ flex: 1, minInlineSize: 0, display: 'flex', flexDirection: 'column' }}>
        {/* §5.32 rule 1: real `<button>`s, so Enter, Space, focus and the
            announcement all come from the platform. NOT a `radiogroup` — the
            pair is styled and behaves exactly like the document viewer's
            Rendered/Source toggle, and a composite role would oblige a roving
            tabindex and arrow keys the surface does not implement (rule 3:
            composite roles only where they are true). A plain `group` with a
            name is what both of them earn: it names the pair without taking
            over the buttons inside it. */}
        <div className="diff-toolbar" role="group" aria-label={t('diff.layoutLabel')}>
          {/* VISIBLE, not just a tooltip: Chromium never shows `title` on
              keyboard focus, so a sighted keyboard user would have had no way
              at all to learn why the pressed button is not what is on screen. */}
          {narrowed && <span className="diff-narrow-note">{t('diff.tooNarrowNote')}</span>}
          {(['side-by-side', 'inline'] as const).map((mode: DiffLayout) => {
            // the ONE case where the pressed button is not what is on screen:
            // say why, rather than let it read as a control that does nothing
            const reason = mode === 'side-by-side' && narrowed ? t('diff.tooNarrow') : undefined;
            return (
              <button
                key={mode}
                type="button"
                className="diff-btn"
                data-testid={`diff-layout-${mode}`}
                aria-pressed={layoutPref === mode}
                aria-label={reason}
                title={reason}
                onClick={() => setDiffLayout(mode)}
              >
                {t(mode === 'side-by-side' ? 'diff.sideBySide' : 'diff.inline')}
              </button>
            );
          })}
          {/* ⧉ — THE ESCALATION, AND DESIGN §3 IS EXPLICIT THAT IT IS NOT THE
              ONLY ROUTE: *"The Changes tab KEEPS an in-place preview (◫) — ⧉ is
              the escalation."* So this sits beside the layout toggle rather than
              replacing the click that selects a file, and the tab keeps working
              exactly as it did for anyone who never presses it.

              It is the owner's actual request: read a diff while watching the
              conversation that produced it. Card tabs are mutually exclusive, so
              inside this tab that is impossible however the pane is drawn.

              ⚠️ **ABSENT, NOT DISABLED, WHEN THERE IS NOWHERE TO OPEN ONE.**
              `canOpenDiffs()` is false before the grid installs its opener and in
              a test with no grid at all. The owner's rule — *a row with a `＋`
              that does nothing is worse than a row with no `＋`* — says a button
              with no destination should not be drawn, and here it costs nothing
              to leave out because the in-place preview is already the answer. */}
          {/* ⚠️ `canOpenDiffs()` IS READ DURING RENDER AND IS NOT REACTIVE, which
              is safe only because of the `selected &&` in front of it: the opener
              is installed by `App`'s mount effect, and nothing can have picked a
              file before that. Said out loud because the next person to drop the
              `selected` guard would make the button disappear for the life of the
              pane and have no idea why (review). */}
          {selected && canOpenDiffs() && (
            <button
              type="button"
              className="diff-btn"
              data-testid="diff-popout"
              title={t('diff.openInPanel', { file: selected })}
              aria-label={t('diff.openInPanel', { file: selected })}
              onClick={() =>
                openDiff({
                  folder: props.folder,
                  path: selected,
                  left: WORKING_TREE_LEFT,
                  right: WORKING_TREE_RIGHT,
                  attributionCardId: props.attributionCardId,
                })
              }
            >
              {t('diff.openInPanelIcon')}
            </button>
          )}
        </div>
        {/* The diff body — the same `MonacoDiff` a `gitdiff-` dock panel hosts.
            `findSlot` is the default (`'diff'`), which is the key Ctrl+F has
            looked for on this tab since P2-E17-02; the panel uses its own. */}
        <div style={{ flex: 1, minBlockSize: 0, display: 'flex' }}>
          <MonacoDiff
            source={{ kind: 'working-tree', folder: props.folder, path: selected }}
            colorScheme={props.colorScheme}
            cardId={props.cardId}
            placeKey={props.cardId}
            onLayout={setBody}
            reload={reloads}
            onSkipped={(skip, path) => setNoticeFor(skip ? path : null)}
          />
        </div>
      </div>
    </div>
  );
}
