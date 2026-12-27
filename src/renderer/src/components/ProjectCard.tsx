// A project's row in the Sessions list, and what folds out under it (issue
// 2256, DESIGN 5.40 part D).
//
// THE ROW IS THE PROJECT'S PM. A click opens the PM's card, its conversation and
// its board, and never starts a PM that is not running (`App.focusSession`). The
// row says how the project stands, by the board's own counting
// (`ProjectSummary`); its menu is the project's and the PM's in one.
//
// Under it is the project's work that is still running, one line for each item,
// drawn by the list itself (`rows`), and nothing else: the user's own sessions
// are plain sessions, whichever folder they are in. The project's worktrees have
// a line of their own at the end, for one more step (`WorktreeFold`).
//
// The row moves among the other projects, by dragging it or from its menu
// (#1714): the rail decides all of that (`reorder`).
//
// A worktree being built (#1506) shows here with its progress, until its session
// starts or it fails. What was skipped when a worktree was made (issue 2175) is
// a small "notes" button in ONE place: its box under "Worktrees", that line while
// it is folded, and this row when several worktrees say the same.
import React from 'react';
import { ShowingMark } from './ShowingMark';
import { useTranslation } from 'react-i18next';
import type { RailProject, RailSession } from '../model/types';
import {
  pathKey,
  warningKey,
  type ProjectPullRequests,
  type ProjectStats,
  type WorktreeInfo,
  type WorktreeJob,
} from '../../../shared/projects';
import { RailGroupMenu, RailGroupMenuItem } from './RailGroupMenu';
import { drawnGroupColour, useGroupColours } from '../lib/group-colours';
import { useWorktreeJobs } from '../lib/worktree-jobs';
import { dismissals, sortNotes, type NotePlace, type WorktreeNote } from '../lib/worktree-notes';
import {
  besideNotesBadge,
  findNotesBadge,
  NotesBadge,
  NotesPanel,
  notesHint,
  type NotesBadgeProps,
} from './WorktreeNotes';
import { attentionPaint, presentStatus } from '../lib/rail-view';
import { useListLook } from '../lib/list-look';
import { mostUrgent, NeedMark, needKind, type NeedKind } from './NeedMark';
import { useShownStatus } from '../lib/use-shown-status';
import { approvalAttrs, approvalHint, NO_APPROVAL, NO_CARDS, type ApprovalWatch } from '../lib/approval-watch';
import { useApprovalWatch } from '../lib/use-approval-watch';
import { dismissWaiting } from '../lib/seen';
import { AiBadge } from './AiBadge';
import { AwayGlyph, RowMarks, useSpokenRow, WaitingCount } from './SessionRow';
import { RemoteControlBadge } from './RemoteControl';
import { HelpersLine } from './WorkerRow';
import { ProjectSummary } from './ProjectSummary';
import { WorktreeFold, worktreeName } from './WorktreeFold';

/** What the row says and does as its PM's row. */
export interface ProjectPm {
  session: RailSession;
  /** is it one of the N that need the user */
  needsYou: boolean;
  /** finished, and nobody has looked (#1219) */
  finished: boolean;
  /** the card the workspace is showing */
  selected: boolean;
  pinned: boolean;
  /** messages other sessions have left there, and in what is folded away under it */
  waiting: number;
  /** the beat after a jump to it, or to a session folded away under it */
  flash: boolean;
  /** its card is not on screen until asked for */
  away: boolean;
  /** what the sessions folded away under it would say on their own rows */
  hides?: { needing: number; approval: ApprovalWatch; need?: NeedKind };
  helpers: { open: boolean; onToggle: () => void };
  onOpen: () => void;
  onRename: (title: string) => void;
  /** the PM's own menu items; `rename` opens the field for its session's name */
  menuItems: (rename: () => void) => RailGroupMenuItem[];
}

export interface ProjectCardProps {
  project: RailProject;
  /** absent only while main has none for it */
  pm?: ProjectPm;
  /** the lines under it, drawn by the list; absent while folded or with none */
  rows?: React.ReactNode;
  collapsed: boolean;
  onToggle: () => void;
  palette: readonly string[];
  onRename: (name: string) => void;
  onRecolor: (color: string) => void;
  onRemove: () => void;
  // ── the worktrees (one more step: issue 2257 takes these out) ──
  /** the ones that are not hidden, in the order they are drawn */
  worktrees: readonly WorktreeInfo[];
  worktreesOpen: boolean;
  onToggleWorktrees: () => void;
  /** the sessions at work in this folder */
  sessionsIn: (folder: string) => readonly RailSession[];
  /** start a session in this folder (the ordinary flow: it asks for a name) */
  onNewSessionIn: (folder: string) => void;
  onSetHidden: (hiddenWorktrees: string[]) => void;
  /** Save a new order for the worktrees (issue 1869). Absent: they do not move. */
  onMoveWorktrees?: (order: string[]) => void;
  /** "Open folder in editor" on a worktree; absent when no editor resolves */
  onOpenInEditor?: (folder: string) => void;
  /** ahead/behind and line counts per worktree, and whether the repo has a remote (#1638) */
  stats?: ProjectStats | null;
  onUpdateWorktree?: (folder: string) => void;
  onOpenPr?: (folder: string) => void;
  onMergeLocal?: (folder: string) => void;
  onRemoveWorktree?: (folder: string) => void;
  /** worktrees that are being removed right now, by `pathKey` (issue 2184) */
  removing?: ReadonlySet<string>;
  /** each worktree branch's pull request (issue 1667); absent or null: no labels */
  pullRequests?: ProjectPullRequests | null;
  /** open a PR page in the browser (the house external-link path) */
  onOpenPullRequest?: (url: string) => void;
  /** an open card's name and repo; undefined for a card that is gone (issue 1884) */
  sessionOf?: (cardId: string) => { title: string; repoKey?: string } | undefined;
  /** go to a session (the maker's name on an empty box). Absent: the name is plain text */
  onGoToSession?: (cardId: string) => void;
  // ── building one (#1506) ──
  jobs?: readonly WorktreeJob[];
  onNewWorktree?: () => void;
  /** Clean up finished worktrees… (#1666); absent, the menu has no such entry */
  onCleanupWorktrees?: () => void;
  onSettings?: () => void;
  onStartJob?: (jobId: string) => void;
  /** `notes`: only these of a finished build's warnings (`warningKey`), not the whole job */
  onDismissJob?: (jobId: string, notes?: string[]) => void;
  onDiscardJob?: (jobId: string) => void;
  // ── reorder (#1714) ──
  /** Move up / Move down for the ⋯ menu, already decided by the rail */
  moveItems?: readonly RailGroupMenuItem[];
  /** the "Project group" section of the ⋯ menu (#1801), already decided by the rail */
  groupItems?: readonly RailGroupMenuItem[];
  /**
   * The row moves among the other projects. The rail owns what a drag means;
   * the card only wears the handlers and draws the line. Absent: not draggable
   * (one project, or nowhere to save an order).
   */
  reorder?: {
    draggable: boolean;
    /** where a dragged project would land against this card */
    dropEdge: 'before' | 'after' | null;
    onDragStart: (e: React.DragEvent<HTMLElement>) => void;
    onDragEnd: () => void;
    onDragOver: (e: React.DragEvent<HTMLElement>) => void;
    onDragLeave: (e: React.DragEvent<HTMLElement>) => void;
    onDrop: (e: React.DragEvent<HTMLElement>) => void;
  };
}

/** How far along each step is, for the bar under a worktree being built. */
const STEP_SHARE: Partial<Record<WorktreeJob['phase'], number>> = {
  fetching: 10,
  creating: 20,
  copying: 45,
  linking: 60,
  setup: 75,
  ready: 100,
};

const SURFACE = 'var(--rail-card)';

export function ProjectCard(props: ProjectCardProps): React.JSX.Element {
  const { t } = useTranslation();
  const { plain } = useListLook();
  const { project, reorder, pm, worktrees } = props;
  // a project's colour is the user's choice, like a group's: it follows
  // Settings > Appearance > Group colours (#1637 review)
  const color = drawnGroupColour('group', project.color, useGroupColours());
  const [menu, setMenu] = React.useState<{ x: number; y: number; label: string; items: RailGroupMenuItem[] } | null>(null);
  /** which name is being typed: the project's, or its PM session's own */
  const [editing, setEditing] = React.useState<'project' | 'pm' | null>(null);
  const [draft, setDraft] = React.useState(project.name);
  const bodyId = `project-body-${project.id}`;
  const rowsId = `project-rows-${project.id}`;
  const summaryId = `project-summary-${project.id}`;
  const bodyRef = React.useRef<HTMLDivElement | null>(null);

  // ── the PM, as its row ──
  const status = useShownStatus(pm?.session.id, pm?.session.status);
  const paint = attentionPaint(status, !!pm?.needsYou, pm?.finished);
  const own = useApprovalWatch(pm && status === 'needs-permission' && paint.lit ? [pm.session.id] : NO_CARDS);
  const pulse = own.active ? own : (pm?.hides?.approval ?? NO_APPROVAL);
  const need = plain ? mostUrgent([needKind(paint), pm?.hides?.need]) : undefined;
  const spoken = useSpokenRow(
    { ...(pm?.session ?? { id: '', title: '' }), title: project.name, status },
    { pinned: !!pm?.pinned, waiting: pm?.waiting ?? 0, folded: pm?.away }
  );
  // the PM's own state, where the counts beside it do not say it: its turn is
  // over and nobody has read it, or it crashed. Not "waiting for you", which
  // other rows say: the count beside it is of what needs the user, and this is
  // not in it, nor in Needs you.
  const says =
    status === 'done' ? t('projects.stands.replied') : status === 'crashed' ? t(presentStatus(status).shortKey) : undefined;

  // ── the worktrees, and their notes (issue 2175) ──
  // only the hidden ones actually left out: "Show N hidden" must not promise more
  const shown = new Set(worktrees.map((w) => pathKey(w.path)));
  const hiddenCount = (project.worktrees ?? []).filter(
    (w) => project.hiddenWorktrees.includes(pathKey(w.path)) && !shown.has(pathKey(w.path))
  ).length;
  const allJobs = useWorktreeJobs();
  const jobs = props.jobs ?? allJobs.filter((j) => j.projectId === project.id);
  const boxPlace = (path: string): string => `box:${pathKey(path)}`;
  const FOLD_PLACE = 'worktrees';
  const placeOf = (key: string): NotePlace | undefined =>
    !shown.has(key)
      ? undefined
      : // with the whole project folded there is no line of the worktrees either:
        // what several of them say is on the project's row then too
        props.worktreesOpen || props.collapsed
        ? { at: boxPlace(key) }
        : { at: FOLD_PLACE, away: true };
  const worktreeNames = new Map((project.worktrees ?? []).map((w) => [pathKey(w.path), worktreeName(t, w)]));
  const sorted = sortNotes(jobs, { placeOf, nameOf: (k) => worktreeNames.get(k) });
  /** the open notes panel, by its place ('' is the project's own), and the builds its notes came from */
  const [notesAt, setNotesAt] = React.useState<{ of: string; label: string; jobs: string[] } | null>(null);
  const notesOf = (of: string): readonly WorktreeNote[] => (of === '' ? sorted.shared : (sorted.own.get(of) ?? []));
  const dismissNotes = (notes: readonly WorktreeNote[]): void => {
    for (const [jobId, keys] of dismissals(notes)) props.onDismissJob?.(jobId, keys);
  };
  const badgeOf = (of: string, label: string): NotesBadgeProps | undefined => {
    const notes = notesOf(of);
    if (notes.length === 0) return undefined;
    return {
      at: of,
      label,
      hint: notesHint(t, notes),
      open: notesAt?.of === of,
      panelId: `${bodyId}-notes`,
      onOpen: () =>
        setNotesAt((was) =>
          was?.of === of ? null : { of, label, jobs: notes.flatMap((n) => n.from.map((f) => f.jobId)) }
        ),
    };
  };
  const projectNotes = badgeOf('', t('worktrees.notes.labelProject', { name: project.name }));
  const openNotes = notesAt ? notesOf(notesAt.of) : [];
  const cardEl = (): HTMLElement | null | undefined => bodyRef.current?.closest<HTMLElement>('[data-project-card]');
  // its notes went elsewhere while it was open (a second worktree said the same,
  // the fold they were in was closed, or they were dismissed): closed for good,
  // not waiting to come back
  const notesGone = notesAt !== null && openNotes.length === 0;
  React.useEffect(() => {
    if (!notesGone) return;
    setNotesAt(null);
    // the keyboard was in the panel that just went: to the button its notes are
    // behind now, and never left nowhere
    const card = cardEl();
    const doc = card?.ownerDocument;
    if (doc && doc.activeElement === doc.body) {
      const moved = [...sorted.own].find(([, notes]) =>
        notes.some((n) => n.from.some((f) => notesAt.jobs.includes(f.jobId)))
      );
      (findNotesBadge(card, moved?.[0] ?? '') ?? card.querySelector<HTMLElement>('[data-project-menu]'))?.focus();
    }
  }, [notesGone]);

  const openMenuAt = (e: React.MouseEvent<HTMLElement>, label: string, items: RailGroupMenuItem[]): void => {
    // the name being typed keeps the edit menu (#526)
    if ((e.target as HTMLElement).closest?.('input')) return;
    e.preventDefault();
    e.stopPropagation();
    const box = e.currentTarget.getBoundingClientRect();
    // a keyboard-opened menu carries no pointer: anchor to the control
    const kb = e.clientX === 0 && e.clientY === 0;
    setMenu({ x: kb ? box.left : e.clientX, y: kb ? box.bottom : e.clientY, label, items });
  };
  const edit = (what: 'project' | 'pm'): void => {
    setDraft(what === 'pm' ? (pm?.session.title ?? '') : project.name);
    setEditing(what);
  };
  const commitRename = (): void => {
    const what = editing;
    setEditing(null);
    const name = draft.trim();
    if (!name) return;
    if (what === 'project' && name !== project.name) props.onRename(name);
    if (what === 'pm' && name !== pm?.session.title) pm?.onRename(name);
  };

  /** the project's own, then its PM's under a heading, then what is done to the row */
  const projectItems = (): RailGroupMenuItem[] => {
    const first: RailGroupMenuItem[] = [
      ...(props.onNewWorktree
        ? [{ id: 'new-worktree', label: t('worktrees.menu.new'), can: true, run: props.onNewWorktree }]
        : []),
      ...(props.onSettings
        ? [{ id: 'settings', label: t('worktrees.menu.settings'), title: t('worktrees.menu.settingsHint'), can: true, run: props.onSettings }]
        : []),
      ...(props.onCleanupWorktrees
        ? [{ id: 'cleanup-worktrees', label: t('worktrees.menu.cleanup'), can: true, run: props.onCleanupWorktrees }]
        : []),
      { id: 'rename', label: t('projects.rename'), can: true, run: () => edit('project') },
    ];
    // its own ids: `rename` and `settings` are the project's
    const pmOwn = (pm?.menuItems(() => edit('pm')) ?? []).map((item, i) => ({
      ...item,
      id: `pm:${item.id}`,
      ...(i === 0 ? { heading: t('projects.pmMenu') } : {}),
    }));
    const last: RailGroupMenuItem[] = [
      ...(worktrees.length > 0
        ? [
            {
              id: props.worktreesOpen ? 'fold-worktrees' : 'unfold-worktrees',
              label: t(props.worktreesOpen ? 'projects.foldWorktrees' : 'projects.unfoldWorktrees'),
              can: true,
              run: props.onToggleWorktrees,
            },
          ]
        : []),
      ...(props.moveItems ?? []),
    ];
    return [
      ...first,
      ...pmOwn,
      ...last.map((item, i) => (i === 0 ? { ...item, divider: true } : item)),
      ...(props.groupItems ?? []),
      ...(hiddenCount > 0
        ? [
            {
              id: 'show-hidden',
              label: t('projects.showHidden', { count: hiddenCount }),
              can: true,
              divider: true,
              run: () => props.onSetHidden([]),
            },
          ]
        : []),
      { id: 'remove', label: t('projects.remove'), can: true, divider: hiddenCount === 0, run: props.onRemove },
    ];
  };

  const open = pm ? pm.onOpen : props.onToggle;
  const wash = pm?.selected ? 24 : 9;
  return (
    <div
      data-project-card={project.id}
      onDragOver={reorder?.onDragOver}
      onDragLeave={reorder?.onDragLeave}
      onDrop={reorder?.onDrop}
      style={{
        // the project's colour, for its main folder's start edge (tokens.css)
        ['--p' as string]: color,
        background: SURFACE,
        // issue 2062: the outermost box in the list, so the strongest line in it
        border: '2px solid var(--project-frame)',
        borderInlineStart: `3px solid ${color}`,
        borderRadius: 8,
        boxShadow: 'var(--group-lift)',
        marginBlockEnd: 9,
        // for the drop line below, which sits in the gap between cards
        position: 'relative',
      }}
    >
      {reorder?.dropEdge && (
        // where the dragged project will land: the groups' line (#1144), in
        // the gap above or below this card, because a card goes BETWEEN cards
        <span
          aria-hidden
          data-project-drop-line={reorder.dropEdge}
          style={{
            position: 'absolute',
            insetInline: 0,
            [reorder.dropEdge === 'before' ? 'insetBlockStart' : 'insetBlockEnd']: -6,
            blockSize: 2,
            borderRadius: 1,
            background: 'var(--status-working-ink)',
            pointerEvents: 'none',
          }}
        />
      )}
      <div
        data-project-header
        data-pm={pm?.session.id}
        data-needs-you={paint.lit && !paint.finished}
        data-finished={paint.finished ? 'true' : undefined}
        data-session-status={pm ? (status === 'background' ? 'background' : presentStatus(status).token) : undefined}
        data-selected={pm?.selected ? 'true' : undefined}
        data-pinned={pm ? pm.pinned : undefined}
        data-flash={pm?.flash ? 'true' : undefined}
        data-folded={pm?.away ? 'true' : undefined}
        {...approvalAttrs(pulse)}
        title={pulse.active ? approvalHint(t, pulse) : undefined}
        draggable={!!reorder?.draggable && editing === null}
        onDragStart={reorder?.onDragStart}
        onDragEnd={reorder?.onDragEnd}
        onClick={open}
        onContextMenu={(e) => openMenuAt(e, t('projects.menuLabel', { name: project.name }), projectItems())}
        style={{
          background: `color-mix(in srgb, ${color} ${wash}%, ${SURFACE})`,
          borderBlockEnd: props.collapsed ? undefined : '1px solid var(--border)',
          // the card's 8px corner less its 2px end edge (issue 2062)
          borderStartEndRadius: 6,
          borderEndEndRadius: props.collapsed ? 6 : 0,
          // the post-jump beat (§5.8), drawn inside, as on a session's row
          boxShadow: pm?.flash ? 'inset 0 0 0 2px var(--status-working-ink)' : undefined,
        }}
      >
        <button
          className="rail-x"
          // where the keyboard lands after a Move up / Move down (#1714)
          data-project-toggle={project.id}
          aria-expanded={!props.collapsed}
          aria-controls={bodyId}
          aria-label={t('projects.work', { name: project.name })}
          onClick={(e) => {
            e.stopPropagation();
            props.onToggle();
          }}
          // two folds, not a rename
          onDoubleClick={(e) => e.stopPropagation()}
          style={{ fontSize: 8, width: 12, transform: props.collapsed ? 'rotate(-90deg)' : undefined }}
        >
          {t('projects.caret')}
        </button>
        <button
          className="rail-x"
          data-project-colour
          // the group dot's gesture (E12): click to move to the next colour
          title={t('rail.recolorGroup')}
          aria-label={t('rail.recolorGroup')}
          onClick={(e) => {
            e.stopPropagation();
            if (props.palette.length === 0) return;
            const i = props.palette.indexOf(project.color.toLowerCase());
            props.onRecolor(props.palette[(i + 1) % props.palette.length]);
          }}
          onDoubleClick={(e) => e.stopPropagation()}
          style={{ width: 12, display: 'grid', placeItems: 'center' }}
        >
          <span style={{ width: 9, height: 9, borderRadius: '50%', background: color }} />
        </button>
        {editing !== null ? (
          <input
            autoFocus
            data-project-rename={editing}
            aria-label={t(editing === 'pm' ? 'projects.renamePm' : 'projects.rename')}
            value={draft}
            maxLength={editing === 'project' ? 60 : undefined}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitRename();
              if (e.key === 'Escape') setEditing(null);
            }}
            style={{ font: 'inherit', fontWeight: 600, minWidth: 0 }}
          />
        ) : (
          <span
            data-project-name-line
            // hover shows the PM's last prompt, as on a session's row (#631)
            data-last-prompt-for={pm?.session.id}
          >
            {pm && (
              <span data-project-ai>
                <AiBadge providerId={pm.session.providerId} status={status} needsYou={pm.needsYou} />
              </span>
            )}
            <button
              type="button"
              className="rail-row-open"
              data-project-name
              data-rail-open={pm?.session.id}
              title={t('projects.renameHint', { name: project.name })}
              aria-label={pm ? spoken : undefined}
              aria-current={pm?.selected ? 'true' : undefined}
              aria-describedby={pm ? summaryId : undefined}
              onClick={(e) => {
                e.stopPropagation();
                open();
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                edit('project');
              }}
            >
              {project.name}
            </button>
            {pm?.away && <AwayGlyph />}
            {need && <NeedMark kind={need} />}
          </span>
        )}
        {props.onNewWorktree ? (
          <button
            className="rail-x"
            data-project-new-worktree
            title={t('worktrees.newButtonHint')}
            aria-label={t('worktrees.newButtonHint')}
            onClick={(e) => {
              e.stopPropagation();
              props.onNewWorktree?.();
            }}
            style={{ fontSize: 12 }}
          >
            {t('worktrees.newButton')}
          </button>
        ) : (
          <span />
        )}
        <button
          className="rail-x"
          data-project-menu
          title={t('projects.menuButton')}
          aria-label={t('projects.menuButton')}
          aria-haspopup="menu"
          onClick={(e) => openMenuAt(e, t('projects.menuLabel', { name: project.name }), projectItems())}
          style={{ fontSize: 12, letterSpacing: 1 }}
        >
          {t('projects.moreIcon')}
        </button>
        {/* under the colour dot, where nothing else is: in the line of words it
            would cost that line a second one in a narrow list (issue 2252) */}
        <span data-project-showing>
          <ShowingMark projects={[project.id]} />
        </span>
        <span data-project-line>
          {says && pm && (
            <button
              type="button"
              data-rail-state={pm.session.id}
              data-tone={status === 'crashed' ? 'failed' : 'done'}
              // only a finished turn can be dismissed (#1413); a crash is opened
              data-dismiss-waiting={status === 'done' ? 'row' : undefined}
              title={status === 'done' ? t('rail.dismissWaitingHint') : undefined}
              onClick={(e) => {
                e.stopPropagation();
                if (status === 'done') dismissWaiting(pm.session.id);
                else open();
              }}
            >
              {says}
            </button>
          )}
          <ProjectSummary
            projectId={project.id}
            pm={pm?.session.id}
            busy={status === 'working' || status === 'starting' || status === 'background'}
            id={summaryId}
          />
          {pm && (
            <span data-project-marks>
              <RowMarks cardId={pm.session.id} pinned={pm.pinned} />
              <RemoteControlBadge cardId={pm.session.id} decorative />
              <WaitingCount cardId={pm.session.id} count={pm.waiting} />
            </span>
          )}
          {projectNotes && <NotesBadge {...projectNotes} />}
        </span>
        {pm && (
          <span data-project-helpers>
            <HelpersLine cardId={pm.session.id} name={project.name} controls={rowsId} {...pm.helpers} />
          </span>
        )}
      </div>

      <div id={bodyId} ref={bodyRef} hidden={props.collapsed} data-project-body>
        {project.worktrees === null && (
          <div style={{ padding: '4px 7px', fontSize: 11, color: 'var(--muted)' }}>{t('projects.unreadable')}</div>
        )}
        {pm && (
          <div
            id={rowsId}
            hidden={!props.rows}
            role="group"
            aria-label={t('projects.work', { name: project.name })}
            data-rail-children={pm.session.id}
            data-pm-workers={pm.session.id}
            data-tree-level={1}
            data-project-rows
          >
            {props.rows}
          </div>
        )}
        <WorktreeFold
          project={project}
          worktrees={worktrees}
          open={props.worktreesOpen}
          onToggle={props.onToggleWorktrees}
          sessionsIn={props.sessionsIn}
          notesOf={(info) => badgeOf(boxPlace(info.path), t('worktrees.notes.label', { name: worktreeName(t, info) }))}
          foldedNotes={badgeOf(FOLD_PLACE, t('worktrees.notes.labelProject', { name: project.name }))}
          openMenuAt={openMenuAt}
          onNewSessionIn={props.onNewSessionIn}
          onSetHidden={props.onSetHidden}
          onOpenInEditor={props.onOpenInEditor}
          stats={props.stats}
          onUpdateWorktree={props.onUpdateWorktree}
          onOpenPr={props.onOpenPr}
          onMergeLocal={props.onMergeLocal}
          onRemoveWorktree={props.onRemoveWorktree}
          removing={props.removing}
          pullRequests={props.pullRequests}
          onOpenPullRequest={props.onOpenPullRequest}
          onMoveWorktrees={props.onMoveWorktrees}
          sessionOf={props.sessionOf}
          onGoToSession={props.onGoToSession}
        />
        {sorted.cards.map((j) => (
          <JobRow
            key={j.id}
            job={j}
            onStart={() => props.onStartJob?.(j.id)}
            // a noted one says only its own notes here: the shared ones are on the row
            onDismiss={() =>
              j.phase === 'noted' ? props.onDismissJob?.(j.id, j.warnings.map(warningKey)) : props.onDismissJob?.(j.id)
            }
            onDiscard={() => props.onDiscardJob?.(j.id)}
          />
        ))}
      </div>

      {menu && (
        <RailGroupMenu
          x={menu.x}
          y={menu.y}
          label={menu.label}
          items={menu.items}
          testId="project-menu"
          onClose={() => setMenu(null)}
        />
      )}
      {notesAt && openNotes.length > 0 && (
        <NotesPanel
          key={notesAt.of}
          id={`${bodyId}-notes`}
          button={() => findNotesBadge(cardEl(), notesAt.of)}
          label={notesAt.label}
          notes={openNotes}
          onDismiss={() => {
            const beside = besideNotesBadge(findNotesBadge(cardEl(), notesAt.of));
            setNotesAt(null);
            dismissNotes(openNotes);
            beside?.focus();
          }}
          onClose={(restoreFocus) => {
            const button = findNotesBadge(cardEl(), notesAt.of);
            setNotesAt(null);
            if (restoreFocus) button?.focus();
          }}
        />
      )}
    </div>
  );
}

/** A worktree being built (mockup screen A, the row at the bottom). */
function JobRow(props: {
  job: WorktreeJob;
  onStart: () => void;
  onDismiss: () => void;
  onDiscard: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { plain } = useListLook();
  const { job } = props;
  const failed = job.phase === 'failed' || job.phase === 'setup-failed';
  // finished, with steps skipped: kept until dismissed so the warnings are read (#1709)
  const noted = job.phase === 'noted';
  const share = STEP_SHARE[job.phase];
  const words =
    job.phase === 'setup' && job.detail
      ? t('worktrees.job.setupLine', { line: job.detail })
      : job.phase === 'fetching'
        ? t('worktrees.job.fetching', { base: job.detail ?? '' })
        : job.phase === 'failed'
          ? t(job.folderLeft ? 'worktrees.job.folderLeft' : 'worktrees.job.failed', { detail: job.detail ?? '' })
          : job.phase === 'setup-failed'
            ? t(job.halfRemoved ? 'worktrees.job.halfRemoved' : 'worktrees.job.setupFailed', { detail: job.detail ?? '' })
            : t(`worktrees.job.${job.phase}`);
  const warnings = job.warnings.map((w) => ({
    text: t(`worktrees.warning.${w.code}`, { entry: w.entry }),
    detail: w.detail,
  }));
  const link: React.CSSProperties = {
    background: 'transparent',
    border: '1px solid var(--control-edge)',
    borderRadius: 4,
    color: 'var(--text)',
    fontSize: 10.5,
    padding: '1px 6px',
    cursor: 'pointer',
    fontFamily: 'var(--font-ui)',
  };
  return (
    <div
      data-worktree-job={job.phase}
      title={job.path}
      // the same box as a worktree's (issue 1730): tokens.css, "worktree boxes"
      style={plain ? { fontSize: 11 } : { padding: '4px 6px 5px', fontSize: 11 }}
    >
      <div style={{ display: 'flex', gap: 6, alignItems: 'baseline', minWidth: 0 }}>
        <span
          style={{
            fontFamily: 'var(--font-mono)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            flexShrink: 1,
            minWidth: 0,
          }}
        >
          {job.branch}
        </span>
        <span
          role="status"
          data-worktree-job-words
          style={{
            color: failed ? 'var(--status-crashed-ink, var(--muted))' : 'var(--muted)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: failed ? 'normal' : 'nowrap',
            flex: 1,
            minWidth: 0,
          }}
        >
          {words}
        </span>
      </div>
      {share !== undefined && (
        <div
          aria-hidden
          style={{ height: 3, background: 'var(--panel2)', borderRadius: 2, margin: '4px 1px 0', overflow: 'hidden' }}
        >
          <div style={{ height: '100%', width: `${share}%`, background: 'var(--status-working)' }} />
        </div>
      )}
      {warnings.length > 0 && (
        <div data-worktree-job-warnings style={{ color: 'var(--muted)', marginBlockStart: 3, display: 'grid', gap: 1 }}>
          {warnings.map((w) => (
            <span key={w.text} data-worktree-job-warning title={w.detail}>
              {w.text}
            </span>
          ))}
        </div>
      )}
      {(failed || noted) && (
        <div style={{ display: 'flex', gap: 5, marginBlockStart: 4, flexWrap: 'wrap' }}>
          {job.phase === 'setup-failed' && !job.halfRemoved && (
            <button type="button" data-worktree-job-start onClick={props.onStart} style={link}>
              {t('worktrees.job.startAnyway')}
            </button>
          )}
          <button type="button" data-worktree-job-dismiss onClick={props.onDismiss} style={link}>
            {job.phase === 'setup-failed' && !job.halfRemoved ? t('worktrees.job.keep') : t('worktrees.job.dismiss')}
          </button>
          {job.phase === 'setup-failed' && (
            <button type="button" data-worktree-job-discard onClick={props.onDiscard} style={link}>
              {t('worktrees.job.discard')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
