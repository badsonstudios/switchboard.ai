// A project's row in the Sessions list, and what folds out under it (issue
// 2256, DESIGN 5.40 part D).
//
// WITH ONE PM THE ROW IS THAT PM. A click opens the PM's card, its conversation
// and its board, and never starts a PM that is not running (`App.focusSession`).
// Its menu is the project's and the PM's in one.
//
// WITH SEVERAL, OR NONE (issue 2352), the row is the project alone: a click shows
// the project as it was left, and each PM has a row of its own under it, with its
// menu. How that is to look is step 3 (issue 2354).
//
// Either way the row says how the project stands, by the board's own counting
// (`ProjectSummary`).
//
// Under it is the project's work that is still running, one line for each item,
// drawn by the list itself (`rows`), and nothing else: the user's own sessions
// are plain sessions, whichever folder they are in. The project's worktrees are
// not here (issue 2257): "Manage worktrees…" in the menu opens them.
//
// The row moves among the other projects, by dragging it or from its menu
// (#1714): the rail decides all of that (`reorder`).
//
// A worktree being built (#1506) shows here with its progress, until its session
// starts or it fails. What was skipped when a worktree was made (issue 2175) is
// a small "notes" button on the row.
import React from 'react';
import { ShowingMark } from './ShowingMark';
import { useTranslation } from 'react-i18next';
import type { RailProject, RailSession } from '../model/types';
import { pathKey, warningKey, type WorktreeJob } from '../../../shared/projects';
import { RailGroupMenu, RailGroupMenuItem } from './RailGroupMenu';
import { drawnProjectColour, useProjectColours } from '../lib/project-colours';
import { useWorktreeJobs } from '../lib/worktree-jobs';
import { dismissals, sortNotes } from '../lib/worktree-notes';
import { findNotesBadge, NotesBadge, NotesPanel, notesHint } from './WorktreeNotes';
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
import { projectWorkItems } from '../lib/pm-role';
import { worktreeName } from './WorktreeRow';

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
  hides?: { approval: ApprovalWatch; need?: NeedKind };
  helpers: { open: boolean; onToggle: () => void };
  onOpen: () => void;
  onRename: (title: string) => void;
  /** the PM's own menu items; `rename` opens the field for its session's name */
  menuItems: (rename: () => void) => RailGroupMenuItem[];
}

/** The row of a project with several PMs. What is folded away under it is said on it, as on a PM's own row. */
export interface ProjectAmong {
  pms: readonly string[];
  busy: boolean;
  waiting: number;
  flash: boolean;
  hides?: { approval: ApprovalWatch; need?: NeedKind };
}

export interface ProjectCardProps {
  project: RailProject;
  /** its only PM; absent with several, and with none */
  pm?: ProjectPm;
  /** what the row says for several PMs (`pm` absent): all of them together */
  among?: ProjectAmong;
  /** the user closed or changed them all: said under the row, with the way to a new one */
  noPm?: boolean;
  /** + PM… */
  onAddPm?: () => void;
  /** a click on the row when it is no PM's */
  onShow?: () => void;
  /** the lines under it, drawn by the list; absent while folded or with none */
  rows?: React.ReactNode;
  collapsed: boolean;
  onToggle: () => void;
  palette: readonly string[];
  onRename: (name: string) => void;
  onRecolor: (color: string) => void;
  onRemove: () => void;
  // ── building one (#1506) ──
  jobs?: readonly WorktreeJob[];
  /** the Manage worktrees window (issue 2257) */
  onWorktrees?: () => void;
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
const NO_PMS: readonly string[] = [];

/** A PM that is at work itself, whatever its items do. */
export const isBusy = (status: string | undefined): boolean =>
  status === 'working' || status === 'starting' || status === 'background';

export function ProjectCard(props: ProjectCardProps): React.JSX.Element {
  const { t } = useTranslation();
  const { plain } = useListLook();
  const { project, reorder, pm, among } = props;
  const hides = pm?.hides ?? among?.hides;
  const flash = pm?.flash ?? among?.flash;
  // a project's colour is the user's choice: it follows Settings > Appearance >
  // Project colours (#1637 review)
  const color = drawnProjectColour(project.color, useProjectColours());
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
  const pulse = own.active ? own : (hides?.approval ?? NO_APPROVAL);
  const need = plain ? mostUrgent([needKind(paint), hides?.need]) : undefined;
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

  // ── worktrees being built, and what was skipped on finished ones (issue 2175) ──
  const allJobs = useWorktreeJobs();
  const jobs = props.jobs ?? allJobs.filter((j) => j.projectId === project.id);
  const worktreeNames = new Map((project.worktrees ?? []).map((w) => [pathKey(w.path), worktreeName(t, w)]));
  const { notes, cards } = sortNotes(jobs, (k) => worktreeNames.get(k));
  const [notesOpen, setNotesOpen] = React.useState(false);
  const notesLabel = t('worktrees.notes.labelProject', { name: project.name });
  const cardEl = (): HTMLElement | null | undefined => bodyRef.current?.closest<HTMLElement>('[data-project-card]');
  // the last of them went while the panel was open: closed for good, and the
  // keyboard, which was in it, goes to the menu beside where the button was
  const notesGone = notesOpen && notes.length === 0;
  React.useEffect(() => {
    if (!notesGone) return;
    setNotesOpen(false);
    const card = cardEl();
    const doc = card?.ownerDocument;
    if (doc && doc.activeElement === doc.body) card.querySelector<HTMLElement>('[data-project-menu]')?.focus();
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
      ...(props.onAddPm
        ? [{ id: 'add-pm', label: t('projects.addPm'), title: t('projects.addPmHint'), can: true, run: props.onAddPm }]
        : []),
      ...(props.onSettings
        ? [{ id: 'settings', label: t('worktrees.menu.settings'), title: t('worktrees.menu.settingsHint'), can: true, run: props.onSettings }]
        : []),
      ...(props.onWorktrees
        ? [{ id: 'worktrees', label: t('worktrees.menu.all'), can: true, run: props.onWorktrees }]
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
    // what goes for all its PMs at once, when it has several (issue 2353)
    const all = projectWorkItems(project.id, t, bodyRef.current?.ownerDocument.defaultView ?? undefined);
    return [
      ...first,
      ...all.map((item, i) => (i === 0 ? { ...item, heading: t('projects.allPmsMenu') } : item)),
      ...pmOwn,
      ...(props.moveItems ?? []).map((item, i) => (i === 0 ? { ...item, divider: true } : item)),
      { id: 'remove', label: t('projects.remove'), can: true, divider: true, run: props.onRemove },
    ];
  };

  const open = pm ? pm.onOpen : (props.onShow ?? props.onToggle);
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
        // where the dragged project will land: a line in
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
        data-flash={flash ? 'true' : undefined}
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
          boxShadow: flash ? 'inset 0 0 0 2px var(--status-working-ink)' : undefined,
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
          // click to move to the next colour
          title={t('projects.recolor')}
          aria-label={t('projects.recolor')}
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
              title={t(pm ? 'projects.renameHint' : 'projects.showHint', { name: project.name })}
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
            id={summaryId}
          />
          {among && among.waiting > 0 && (
            <span data-project-marks>
              <WaitingCount cardId={project.id} count={among.waiting} />
            </span>
          )}
          {pm && (
            <span data-project-marks>
              <RowMarks cardId={pm.session.id} pinned={pm.pinned} />
              <RemoteControlBadge cardId={pm.session.id} decorative />
              <WaitingCount cardId={pm.session.id} count={pm.waiting} />
            </span>
          )}
          {notes.length > 0 && (
            <NotesBadge
              label={notesLabel}
              hint={notesHint(t, notes)}
              open={notesOpen}
              panelId={`${bodyId}-notes`}
              onOpen={() => setNotesOpen((was) => !was)}
            />
          )}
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
        {among && (
          <div
            id={rowsId}
            hidden={!props.rows}
            role="group"
            aria-label={t('projects.work', { name: project.name })}
            data-rail-children={project.id}
            data-project-pms={among.pms.length}
            data-tree-level={1}
            data-project-rows
          >
            {props.rows}
          </div>
        )}
        {props.noPm && (
          <div data-project-no-pm>
            <span>{t('projects.noPm')}</span>
            {props.onAddPm && (
              <button type="button" data-project-add-pm title={t('projects.addPmHint')} onClick={props.onAddPm}>
                {t('projects.addPm')}
              </button>
            )}
          </div>
        )}
        {cards.map((j) => (
          <JobRow
            key={j.id}
            job={j}
            onStart={() => props.onStartJob?.(j.id)}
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
      {notesOpen && notes.length > 0 && (
        <NotesPanel
          id={`${bodyId}-notes`}
          button={() => findNotesBadge(cardEl())}
          label={notesLabel}
          notes={notes}
          onDismiss={() => {
            setNotesOpen(false);
            for (const [jobId, keys] of dismissals(notes)) props.onDismissJob?.(jobId, keys);
            cardEl()?.querySelector<HTMLElement>('[data-project-menu]')?.focus();
          }}
          onClose={(restoreFocus) => {
            setNotesOpen(false);
            if (restoreFocus) findNotesBadge(cardEl())?.focus();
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
      // a box of its own (tokens.css)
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
