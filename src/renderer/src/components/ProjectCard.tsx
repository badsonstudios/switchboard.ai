// A project in the Sessions list: its heading, and what folds out under it
// (issues 2256 and 2354, DESIGN 5.40 part D).
//
// THE ROW IS A HEADING, whatever the project has: a click folds it, and opens it
// again. It is no session's. Each PM has a row of its own under it, with its work,
// and after them stand the user's own sessions in this project; the list draws
// those (`rows`). "Show project" in the menu brings up its workspace.
//
// It says how the project stands, all of it added up, by the board's own counting
// (`ProjectSummary`), the same folded and open. Folded, it carries what the rows
// out of sight would have shown: a mark for one that needs the user, the clock of
// an approval, a PM that has replied, messages that wait.
//
// The project's worktrees are not here (issue 2257): "Manage worktrees…" in the
// menu opens them.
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
import type { RailProject } from '../model/types';
import { pathKey, warningKey, type WorktreeJob } from '../../../shared/projects';
import { RailGroupMenu, RailGroupMenuItem } from './RailGroupMenu';
import { drawnProjectColour, useProjectColours } from '../lib/project-colours';
import { useWorktreeJobs } from '../lib/worktree-jobs';
import { dismissals, sortNotes } from '../lib/worktree-notes';
import { findNotesBadge, NotesBadge, NotesPanel, notesHint } from './WorktreeNotes';
import { useListLook } from '../lib/list-look';
import { NeedMark, type NeedKind } from './NeedMark';
import { approvalAttrs, approvalHint, NO_APPROVAL, type ApprovalWatch } from '../lib/approval-watch';
import { WaitingCount } from './SessionRow';
import { ProjectSummary } from './ProjectSummary';
import { projectWorkItems } from '../lib/pm-role';
import { worktreeName } from './WorktreeRow';

/** What is out of sight while the project is folded, for its heading to say. */
export interface ProjectHides {
  approval: ApprovalWatch;
  need?: NeedKind;
  /** messages other sessions have left there, and what waits for its closed PMs */
  waiting: number;
  /** ...how many of them the second kind is */
  owed?: number;
  /** the beat after a jump to one of them */
  flash: boolean;
}

export interface ProjectCardProps {
  project: RailProject;
  /** folded: what its rows would have said */
  hides?: ProjectHides;
  /** the user closed or changed them all: said under the row */
  noPm?: boolean;
  /** + PM… */
  onAddPm?: () => void;
  /** bring up its workspace as it was left */
  onShow?: () => void;
  /** the rows under it, drawn by the list; absent while folded or with none */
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
/** how much of the project's colour is in its heading, in percent */
const WASH = 18;

export function ProjectCard(props: ProjectCardProps): React.JSX.Element {
  const { t } = useTranslation();
  const { plain } = useListLook();
  const { project, reorder, hides } = props;
  const flash = !!hides?.flash;
  // a project's colour is the user's choice: it follows Settings > Appearance >
  // Project colours (#1637 review)
  const color = drawnProjectColour(project.color, useProjectColours());
  const [menu, setMenu] = React.useState<{ x: number; y: number; label: string; items: RailGroupMenuItem[] } | null>(null);
  /** what the menu was opened from, for the keyboard to go back to */
  const menuFrom = React.useRef<HTMLElement | null>(null);
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(project.name);
  const bodyId = `project-body-${project.id}`;
  const summaryId = `project-summary-${project.id}`;
  const bodyRef = React.useRef<HTMLDivElement | null>(null);

  const pulse = hides?.approval ?? NO_APPROVAL;
  const need = plain ? hides?.need : undefined;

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
    const from = (e.target as HTMLElement).closest?.<HTMLElement>('button') ?? cardEl()?.querySelector<HTMLElement>('[data-project-menu]') ?? null;
    menuFrom.current = from;
    // back there before anything is done, so a window an item opens knows where it came from
    const back = items.map((item) => ({ ...item, run: () => (from?.focus(), item.run()) }));
    setMenu({ x: kb ? box.left : e.clientX, y: kb ? box.bottom : e.clientY, label, items: back });
  };
  const edit = (): void => {
    setDraft(project.name);
    setEditing(true);
  };
  const commitRename = (): void => {
    setEditing(false);
    const name = draft.trim();
    if (name && name !== project.name) props.onRename(name);
  };

  /** the project's own, then what goes for all its PMs, then what is done to the row */
  const projectItems = (): RailGroupMenuItem[] => {
    const first: RailGroupMenuItem[] = [
      ...(props.onShow
        ? [{ id: 'show', label: t('projects.show'), title: t('projects.showHint'), can: true, run: props.onShow }]
        : []),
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
      { id: 'rename', label: t('projects.rename'), can: true, run: edit },
    ];
    // what goes for all its PMs at once, when it has several (issue 2353)
    const all = projectWorkItems(project.id, t, bodyRef.current?.ownerDocument.defaultView ?? undefined);
    return [
      ...first,
      ...all.map((item, i) => (i === 0 ? { ...item, heading: t('projects.allPmsMenu') } : item)),
      ...(props.moveItems ?? []).map((item, i) => (i === 0 ? { ...item, divider: true } : item)),
      { id: 'remove', label: t('projects.remove'), can: true, divider: true, run: props.onRemove },
    ];
  };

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
        // for the one mark it wears while folded: some row under it needs the user
        data-need={need}
        data-flash={flash ? 'true' : undefined}
        {...approvalAttrs(pulse)}
        title={pulse.active ? approvalHint(t, pulse) : undefined}
        draggable={!!reorder?.draggable && !editing}
        onDragStart={reorder?.onDragStart}
        onDragEnd={reorder?.onDragEnd}
        onClick={props.onToggle}
        onContextMenu={(e) => openMenuAt(e, t('projects.menuLabel', { name: project.name }), projectItems())}
        style={{
          background: `color-mix(in srgb, ${color} ${WASH}%, ${SURFACE})`,
          borderBlockEnd: props.collapsed ? undefined : '1px solid var(--border)',
          // the card's 8px corner less its 2px end edge (issue 2062)
          borderStartEndRadius: 6,
          borderEndEndRadius: props.collapsed ? 6 : 0,
          // the post-jump beat (§5.8), drawn inside, as on a session's row
          boxShadow: flash ? 'inset 0 0 0 2px var(--status-working-ink)' : undefined,
        }}
      >
        {/* the heading's own button says it to a screen reader; this shows it */}
        <span aria-hidden data-project-chevron data-folded={props.collapsed ? 'true' : undefined}>
          {t('projects.caret')}
        </span>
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
        <div data-project-words>
          {editing ? (
            <input
              autoFocus
              data-project-rename
              aria-label={t('projects.rename')}
              value={draft}
              maxLength={60}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitRename();
                if (e.key === 'Escape') setEditing(false);
              }}
              style={{ font: 'inherit', fontWeight: 600, minWidth: 0, flex: 1 }}
            />
          ) : (
            <span data-project-name-line role="heading" aria-level={3}>
              <button
                type="button"
                className="rail-row-open"
                data-project-name
                // where the keyboard lands after a Move up / Move down (#1714)
                data-project-toggle={project.id}
                aria-expanded={!props.collapsed}
                aria-controls={bodyId}
                aria-describedby={summaryId}
                title={t('projects.headingHint', { name: project.name })}
                onClick={(e) => {
                  e.stopPropagation();
                  props.onToggle();
                }}
                // the two clicks have folded it and opened it again
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  edit();
                }}
              >
                {project.name}
              </button>
              <ShowingMark projects={[project.id]} />
              {need && <NeedMark kind={need} />}
            </span>
          )}
          <span data-project-line>
            <ProjectSummary projectId={project.id} name={project.name} id={summaryId} folded={props.collapsed} />
            {hides && hides.waiting > 0 && (
              <WaitingCount
                cardId={project.id}
                count={hides.waiting}
                {...(hides.owed ? { owed: { count: hides.owed, words: t('rail.owedInside', { count: hides.owed }) } } : {})}
              />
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
        </div>
        {props.onAddPm ? (
          <button
            type="button"
            className="rail-x"
            data-project-add-pm
            title={t('projects.addPmHint')}
            aria-label={t('projects.addPmTo', { name: project.name })}
            onClick={(e) => {
              e.stopPropagation();
              props.onAddPm?.();
            }}
            // two clicks on it are not a rename, nor two folds
            onDoubleClick={(e) => e.stopPropagation()}
          >
            {t('projects.addPmButton')}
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
      </div>

      <div id={bodyId} ref={bodyRef} hidden={props.collapsed} data-project-body>
        {project.worktrees === null && (
          <div style={{ padding: '4px 7px', fontSize: 11, color: 'var(--muted)' }}>{t('projects.unreadable')}</div>
        )}
        {props.noPm && <div data-project-no-pm>{t('projects.noPm')}</div>}
        {props.rows && (
          <div role="group" aria-label={t('projects.inside', { name: project.name })} data-project-rows>
            {props.rows}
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
          onClose={(restoreFocus) => {
            setMenu(null);
            if (restoreFocus) menuFrom.current?.focus();
          }}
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
            : t(job.phase === 'ready' && job.for === 'pm' ? 'worktrees.job.pm.ready' : `worktrees.job.${job.phase}`);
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
              {t(job.for === 'pm' ? 'worktrees.job.pm.startAnyway' : 'worktrees.job.startAnyway')}
            </button>
          )}
          <button type="button" data-worktree-job-dismiss onClick={props.onDismiss} style={link}>
            {job.phase === 'setup-failed' && !job.halfRemoved
              ? t(job.for === 'pm' ? 'worktrees.job.pm.keep' : 'worktrees.job.keep')
              : t('worktrees.job.dismiss')}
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
