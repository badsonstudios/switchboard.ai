// A project's card in the Sessions list (E42 step 1, #1637; mockup screen A in
// `mockups/projects.html`).
//
// One card per repo. Inside it, one section per worktree (a branch in its own
// folder; the primary checkout is one of them), and inside each section the
// sessions working there, drawn by the rail's own row renderer so a session
// looks and behaves exactly as it does anywhere else in the list.
//
// Membership is derived from folders (`lib/groups` → `railOrder`), so nothing
// here moves a session in or out of a project: dropping sessions on the card is
// not offered, and every row keeps its own drag (reorder within its worktree).
// The one drop a card takes is ANOTHER PROJECT CARD (#1714): the header is a
// drag handle, and the card moves among the other projects as a group moves
// among groups. The rail decides all of that (`reorder` below).
//
// The ⊕ on a worktree starts a session in that worktree's folder through the
// ordinary new-session flow. Step 2 (#1506): the header's ＋ opens the
// new-worktree dialog, and a worktree being built shows here as a row with its
// progress, until its session starts (or it fails, and says so here, without
// touching any other session).
//
// Step 3 (#1638, mockup screen D): each worktree shows where it stands against
// the base (`↑ahead ↓behind +added −removed`), and its ⋯ menu carries the end
// of its life: Update from main, Push & open pull request…, Merge into main
// locally (only when the repo has no remote), and Remove worktree….
//
// Issue 1730: each worktree is a framed box of its own inside the card ("boxes
// inside a box"), drawn in tokens.css after whichever group style the list is
// in. Issue 1725: each box's header folds just that worktree's sessions, and
// the card's ⋯ folds or opens all of them. The rail owns the fold state (one
// `collapsed` set for cards, sections and groups); the card only draws it.
//
// Issue 1869: the user's own sections move up and down inside the card, by
// dragging a section's header or with Move worktree up / down on its ⋯ menu.
// A section the app places (only an open starter's workers in it) does not:
// issue 1868 draws it under its starter's section, indented and joined to it
// by a line, so moving the starter's section carries it along.
// Unlike a card move, the CARD owns this drag: a section never leaves its
// card, so a section in flight from another card is simply not one of ours.
// What a move means is `shared/worktree-order`'s answer; the card saves the
// whole order it returns (`onMoveWorktrees`).
//
// Issue 1884: an EMPTY box says who made it ("Made by X, 4 min ago", the name
// a link to that session) when a session in the app did, else how long since
// it was last used; `shared/worktree-maker` is the rule. A detached worktree's
// box leads with its folder name, which is what a pool folder is known by.
//
// Issue 1893: a FOLDED box with sessions in it is two lines. Line 1 is whose
// it is: the session's full name with its state word at the right (or "2
// sessions" and how many need you), lit as the row would be. Line 2 is the
// rest, quieter: branch, numbers, chip and the box's buttons. A worker's box
// (one drawn under its starter's) starts folded; the rail owns that rule
// (`lib/rail-collapse`, `sectionFoldKey`).
//
// Issue 2175: what was skipped when a worktree was made is a small "notes"
// button in ONE place: its box, or the row of the first worker session in it,
// and on this card's header when several worktrees say the same. Worker rows
// that are folded away hand theirs to the PM session's row, and that to its
// box's header. A build has a card of its own only while it runs, when it
// failed, or when its worktree is not drawn.
//
// Issue 2198: the boxes inside the card are one LOOK of the list
// (`lib/list-look`). The other two draw the same sections with no box: a line
// for the branch, its sessions under it, and theme/list-look.css for the rest.
// There a folded section keeps its branch on line 1 and says whose it is on
// line 2, so a branch is always in the same place.
import React from 'react';
import { ShowingMark } from './ShowingMark';
import { Trans, useTranslation } from 'react-i18next';
import type { RailProject, RailSession } from '../model/types';
import type { ProjectWorktreeRows, UnderPm } from '../lib/groups';
import { MAX_RAIL_DEPTH } from '../lib/dispatch-lineage';
import type { WorktreeMenuOpener } from './SessionRow';
import {
  baseBranchName,
  isPullRequestUrl,
  pathKey,
  warningKey,
  type ProjectPullRequests,
  type ProjectStats,
  type PullRequestInfo,
  type WorktreeJob,
} from '../../../shared/projects';
import {
  dropSection,
  moveSection,
  shownSectionSpot,
  stepSection,
  type SectionDropSpot,
  type SectionMoveTarget,
} from '../../../shared/worktree-order';
import { WORKTREE_DND_TYPE } from '../lib/rail-dnd';
import { edgeAtY } from '../lib/strip-drag';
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
import { useMinuteNow, useWorkersOf, workerRows } from '../lib/session-workers';
import { useWorktreeClaims } from '../lib/worktree-claims';
import { localDate } from '../lib/git-log-dto';
import {
  emptyWorktreeLine,
  makerOf,
  type Ago,
  type CardClaims,
  type EmptyWorktreeLine,
} from '../../../shared/worktree-maker';
import { useWorkerClock, WorkerCountsLine, WorkerRow } from './WorkerRow';
import { FoldedRollup } from './FoldedRollup';
import { attentionPaint, presentStatus } from '../lib/rail-view';
import { useListLook } from '../lib/list-look';
import { NeedMark, type NeedKind } from './NeedMark';
import { useShownStatus } from '../lib/use-shown-status';
import {
  approvalAttrs,
  approvalHint,
  NO_APPROVAL,
  waitingOnApproval,
  type ApprovalWatch,
} from '../lib/approval-watch';

export interface ProjectCardProps {
  project: RailProject;
  sections: ReadonlyArray<ProjectWorktreeRows<RailSession>>;
  /** the rail's own rows for one bucket (pins, drag, menus and all) */
  renderRows: (
    members: readonly RailSession[],
    bucket: string,
    surface: string,
    worktreeMenuOf?: (at: NonNullable<UnderPm['section']>, s: RailSession) => WorktreeMenuOpener | undefined,
    notesOf?: (s: RailSession) => NotesBadgeProps | undefined
  ) => React.JSX.Element[];
  /**
   * The sessions drawn under a PM session (issue 2144), by card id. A worktree
   * whose every session is one of these has no box here; its menu opens from
   * the session's row.
   */
  underPm?: ReadonlyMap<string, UnderPm>;
  /** the row this session's row is folded away into, if it is: its notes are then there (issues 2175, 2183) */
  foldedInto?: (cardId: string) => string | undefined;
  collapsed: boolean;
  onToggle: () => void;
  needing: ReadonlySet<string>;
  palette: readonly string[];
  /** start a session in this folder (the ordinary flow: it asks for a name) */
  onNewSessionIn: (folder: string) => void;
  onRename: (name: string) => void;
  onRecolor: (color: string) => void;
  onSetHidden: (hiddenWorktrees: string[]) => void;
  onRemove: () => void;
  // ── step 2 (#1506) ──
  /** this project's worktree builds */
  jobs?: readonly WorktreeJob[];
  onNewWorktree?: () => void;
  /** + PM: the job form for a new PM session in THIS project (issue 2193) */
  onNewPm?: () => void;
  /** the list is too narrow for + PM beside the name: it goes on the header's second line */
  narrow?: boolean;
  /** Clean up finished worktrees… (#1666); absent, the menu has no such entry */
  onCleanupWorktrees?: () => void;
  onSettings?: () => void;
  /** the project's own rules for PM sessions (issue 2145) */
  onPmRules?: () => void;
  /** "Open folder in editor" on a worktree; absent when no editor resolves */
  onOpenInEditor?: (folder: string) => void;
  onStartJob?: (jobId: string) => void;
  /** `notes`: only these of a finished build's warnings (`warningKey`), not the whole job */
  onDismissJob?: (jobId: string, notes?: string[]) => void;
  onDiscardJob?: (jobId: string) => void;
  // ── step 3 (#1638) ──
  /** ahead/behind and line counts per worktree, and whether the repo has a remote */
  stats?: ProjectStats | null;
  onUpdateWorktree?: (folder: string) => void;
  onOpenPr?: (folder: string) => void;
  onMergeLocal?: (folder: string) => void;
  onRemoveWorktree?: (folder: string) => void;
  /** worktrees that are being removed right now, by `pathKey`: nothing else can be done with those (issue 2184) */
  removing?: ReadonlySet<string>;
  /** each worktree branch's pull request (issue 1667); absent or null: no labels */
  pullRequests?: ProjectPullRequests | null;
  /** open a PR page in the browser (the house external-link path) */
  onOpenPullRequest?: (url: string) => void;
  // ── reorder (#1714) ──
  /** Move up / Move down for the ⋯ menu, already decided by the rail */
  moveItems?: readonly RailGroupMenuItem[];
  /** the "Project group" section of the ⋯ menu (#1801), already decided by the rail */
  groupItems?: readonly RailGroupMenuItem[];
  /**
   * The card moves among the other project cards by its header. The rail owns
   * what a drag means; the card only wears the handlers and draws the line.
   * Absent: not draggable (one project, or nowhere to save an order).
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
  // ── folding one worktree's section (issue 1725) ──
  /** is this section (by its folder, '' = unplaced) folded? Absent: none fold */
  sectionFolded?: (path: string) => boolean;
  /**
   * A worker row was clicked (#1776): open the session that started it, at
   * that worker's messages. Absent: the rows are drawn and do nothing.
   */
  onOpenWorker?: (cardId: string, workerId: string) => void;
  onToggleSection?: (path: string) => void;
  /** fold (true) or open (false) every section of this card at once */
  onFoldSections?: (fold: boolean) => void;
  /**
   * The approval cue (#1202) for a header standing in for rows it hides: the
   * card's own when it is collapsed, a section's when that is folded.
   */
  approvalOf?: (waitingCardIds: readonly string[]) => ApprovalWatch;
  /** why the most urgent of these needs the user: the mark a folded worktree wears in the looks with no boxes */
  needOf?: (members: readonly RailSession[]) => NeedKind | undefined;
  /**
   * Save a new order for the worktree sections (issue 1869): every movable
   * section's folder, in order. Absent: the sections do not move.
   */
  onMoveWorktrees?: (order: string[]) => void;
  // ── who made an empty worktree (issue 1884) ──
  /** an open card's name and repo; undefined for a card that is gone */
  sessionOf?: (cardId: string) => { title: string; repoKey?: string } | undefined;
  /** go to a session (the maker's name on an empty box). Absent: the name is plain text */
  onGoToSession?: (cardId: string) => void;
  // ── a folded box says whose it is (issue 1893) ──
  /** finished and nobody has looked (#1219): lit like the row would be */
  finished?: ReadonlySet<string>;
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

/** "C:/Projects/sb-wt-1" → "sb-wt-1" */
function leaf(p: string): string {
  return p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p;
}

/** A section the app places, or the "could not tell" one: neither moves by hand (issue 1869). */
const fixedSection = (s: ProjectWorktreeRows<RailSession>): boolean => !s.info || !!s.placed;

/** How many steps in a section under other sections is drawn (issue 2183); the step is the stylesheet's. */
const stepsIn = (depth: number | undefined): number => Math.min(depth ?? 0, MAX_RAIL_DEPTH);

const tagStyle = (dashed: boolean): React.CSSProperties => ({
  fontFamily: 'var(--font-ui)',
  fontSize: 8.5,
  fontWeight: 700,
  letterSpacing: '0.05em',
  lineHeight: 1,
  padding: '2px 3px',
  borderRadius: 3,
  border: `1px ${dashed ? 'dashed' : 'solid'} var(--muted)`,
  color: 'var(--muted)',
  flexShrink: 0,
});

/** A line in a worktree's box that says how it is doing. */
const worktreeLine: React.CSSProperties = { paddingBlock: '2px 3px', paddingInline: '9px 7px', fontSize: 11 };
/** ...in the looks with no boxes, where list-look.css sets it under the branch. */
const plainWorktreeLine: React.CSSProperties = { fontSize: 10.5 };

export function ProjectCard(props: ProjectCardProps): React.JSX.Element {
  const { t } = useTranslation();
  const { look, plain } = useListLook();
  const { project, reorder } = props;
  // a project's colour is the user's choice, like a group's: it follows
  // Settings > Appearance > Group colours (#1637 review)
  const color = drawnGroupColour('group', project.color, useGroupColours());
  const [menu, setMenu] = React.useState<{
    x: number;
    y: number;
    label: string;
    items: RailGroupMenuItem[];
  } | null>(null);
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(project.name);

  const members = props.sections.flatMap((s) => s.members);
  const needHere = members.filter((m) => props.needing.has(m.id)).length;
  // a worktree left out because its sessions are under a PM session is still
  // one of the project's worktrees
  const leftOut = new Set(
    [...(props.underPm?.values() ?? [])].flatMap((u) => (u.section?.projectId === project.id ? [pathKey(u.section.path)] : []))
  );
  const worktreeCount = props.sections.filter((s) => s.info).length + leftOut.size;
  // The workers this card's sessions started (#1776): a subagent an
  // orchestrator handed a ticket to, drawn in the worktree it works in. One
  // with no section of its own is drawn under its session's, while it runs.
  const workers = workerRows(
    members,
    useWorkersOf(members),
    props.sections.map((s) => s.path)
  );
  const workerNow = useWorkerClock(workers.rows);
  const workersWorking = workers.rows.filter((r) => r.worker.state === 'working').length;
  // issue 1884: the worktrees the open sessions said they made, as the rule reads them
  const claims = useWorktreeClaims();
  const claimCards: CardClaims[] = [];
  if (props.sessionOf) {
    for (const [cardId, list] of claims) {
      const card = props.sessionOf(cardId);
      if (card) claimCards.push({ cardId, ...(card.repoKey ? { repoKey: card.repoKey } : {}), claims: list });
    }
  }
  // only the hidden ones actually left out: a hidden worktree with a session
  // in it is still drawn, so "Show N hidden" must not promise it
  const shown = new Set([...props.sections.map((s) => pathKey(s.path)), ...leftOut]);
  const hiddenCount = (project.worktrees ?? []).filter(
    (w) => project.hiddenWorktrees.includes(pathKey(w.path)) && !shown.has(pathKey(w.path))
  ).length;
  const bodyId = `project-body-${project.id}`;
  const bodyRef = React.useRef<HTMLDivElement | null>(null);
  const made = new Set(project.made ?? []);
  const allJobs = useWorktreeJobs();
  const jobs = props.jobs ?? allJobs.filter((j) => j.projectId === project.id);
  // issue 1725: which sections are folded, and what the card's ⋯ can do about it
  const folded = (path: string): boolean => !!props.sectionFolded?.(path);
  /** a worktree by the name its box has: a detached one leads with its folder (issue 1884) */
  const worktreeName = (info: NonNullable<ProjectWorktreeRows<RailSession>['info']>): string =>
    info.branch ?? t('projects.detachedIn', { folder: leaf(info.path), head: (info.head ?? '').slice(0, 7) });
  // issue 2175: the one place each worktree's notes have on this card. Read off
  // the rows this card draws: a PM session outside it has its workers there.
  const boxPlace = (path: string): string => `box:${pathKey(path)}`;
  const notePlaces = new Map<string, NotePlace>();
  /** a row's own place: by its worktree when that has no box, else by the session */
  const rowPlace = (id: string): string => (props.underPm?.get(id)?.section ? `row:${id}` : `pm:${id}`);
  for (const s of props.sections) {
    notePlaces.set(pathKey(s.path), { at: boxPlace(s.path) });
    for (const m of s.members) {
      const u = props.underPm?.get(m.id);
      if (u?.section?.projectId !== project.id) continue;
      const key = pathKey(u.section.path);
      const was = notePlaces.get(key);
      // the first session in a worktree that is on screen has it (a reviewer
      // beside it does not say it again); with none on screen, whatever the
      // first of them is folded into
      if (was && !was.away) continue;
      const into = props.foldedInto?.(m.id);
      const place: NotePlace = folded(s.path)
        ? { at: boxPlace(s.path), away: true }
        : into !== undefined
          ? { at: rowPlace(into), away: true }
          : { at: `row:${m.id}` };
      if (!was || !place.away) notePlaces.set(key, place);
    }
  }
  const worktreeNames = new Map((project.worktrees ?? []).map((w) => [pathKey(w.path), worktreeName(w)]));
  const sorted = sortNotes(jobs, { placeOf: (k) => notePlaces.get(k), nameOf: (k) => worktreeNames.get(k) });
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
  /** the notes a session's row is the place for: its own worktree's, and all that is folded into it */
  const rowNotes = (s: RailSession): NotesBadgeProps | undefined => {
    const at = props.underPm?.get(s.id)?.section;
    const place = rowPlace(s.id);
    // one that says other worktrees' notes too is called by the session
    return at && !notesOf(place).some((n) => n.named)
      ? badgeOf(place, t('worktrees.notes.label', { name: worktreeName(at.info) }))
      : badgeOf(place, t('worktrees.notes.labelProject', { name: s.title }));
  };
  const projectNotes = badgeOf('', t('worktrees.notes.labelProject', { name: project.name }));
  const openNotes = notesAt ? notesOf(notesAt.of) : [];
  const cardEl = (): HTMLElement | null | undefined => bodyRef.current?.closest<HTMLElement>('[data-project-card]');
  // its notes went elsewhere while it was open (a second worktree said the same,
  // the row they were on left, or they were dismissed): closed for good, not
  // waiting to come back
  const notesGone = notesAt !== null && openNotes.length === 0;
  React.useEffect(() => {
    if (!notesGone) return;
    setNotesAt(null);
    // the keyboard was in the panel that just went: to the button its notes are
    // behind now, on another row or on the header, and never left nowhere
    const card = cardEl();
    const doc = card?.ownerDocument;
    if (doc && doc.activeElement === doc.body) {
      const moved = [...sorted.own].find(([, notes]) =>
        notes.some((n) => n.from.some((f) => notesAt.jobs.includes(f.jobId)))
      );
      (findNotesBadge(card, moved?.[0] ?? '') ?? card.querySelector<HTMLElement>('[data-project-menu]'))?.focus();
    }
  }, [notesGone]);
  const anyOpen = props.sections.some((s) => !folded(s.path));
  const anyFolded = props.sections.some((s) => folded(s.path));
  // #1202: a COLLAPSED card draws no rows, so its header carries the approval
  // cue, as a closed group's does. Open, the rows carry their own.
  const cardApproval =
    props.collapsed && props.approvalOf
      ? props.approvalOf(waitingOnApproval(members, props.needing))
      : NO_APPROVAL;

  // ── moving the sections (issue 1869) ──
  const canMoveSections =
    !!props.onMoveWorktrees && props.sections.filter((s) => !fixedSection(s)).length > 1;
  const dragSection = React.useRef<string | null>(null);
  const [sectionDropAt, setSectionDropAt] = React.useState<SectionDropSpot | null>(null);
  // the section in flight, faded in the looks with no boxes (as a row is, `useDragFade`)
  const [draggingSection, setDraggingSection] = React.useState<string | null>(null);
  // a keyboard move: where focus goes back to once the new order is drawn
  const pendingSectionFocus = React.useRef<{ path: string; from: string; expect: string } | null>(null);
  const sectionOrderNow = props.sections.map((s) => pathKey(s.path)).join('|');
  const movableNow = (list: ReadonlyArray<ProjectWorktreeRows<RailSession>>): string =>
    list
      .filter((s) => !fixedSection(s))
      .map((s) => pathKey(s.path))
      .join('|');
  const moveSectionTo = (path: string, to: SectionMoveTarget | null, fromKeyboard: boolean): void => {
    const order = to ? moveSection(props.sections, fixedSection, path, to, project.worktreeOrder) : null;
    if (!order || !props.onMoveWorktrees) return;
    const drawnNow = new Set(props.sections.map((s) => pathKey(s.path)));
    pendingSectionFocus.current = fromKeyboard
      ? { path, from: sectionOrderNow, expect: order.filter((k) => drawnNow.has(k)).join('|') }
      : null;
    props.onMoveWorktrees(order);
  };
  React.useEffect(() => {
    const p = pendingSectionFocus.current;
    if (!p || p.from === sectionOrderNow) return;
    pendingSectionFocus.current = null;
    // a refused move, then somebody else's change: not this move
    if (movableNow(props.sections) !== p.expect) return;
    const doc = bodyRef.current?.ownerDocument;
    const active = doc?.activeElement as HTMLElement | null | undefined;
    // never pull focus back from somewhere the user has since gone
    if (active && doc && active !== doc.body && !bodyRef.current?.closest('[data-project-card]')?.contains(active)) return;
    const box = Array.from(bodyRef.current?.querySelectorAll<HTMLElement>('[data-project-worktree]') ?? []).find(
      (el) => pathKey(el.getAttribute('data-project-worktree') ?? '') === pathKey(p.path)
    );
    box?.querySelector<HTMLElement>('[data-worktree-menu]')?.focus();
    // keyed on the ORDER alone, as the project cards' is (#1714)
  }, [sectionOrderNow]);
  // a drag that ends anywhere, even after its section stopped being movable
  // (its handlers are gone then): nothing is in flight, no line is left
  React.useEffect(() => {
    const win = bodyRef.current?.ownerDocument.defaultView;
    if (!win) return;
    const clear = (): void => {
      dragSection.current = null;
      setSectionDropAt(null);
      setDraggingSection(null);
    };
    win.addEventListener('dragend', clear);
    win.addEventListener('drop', clear);
    return () => {
      win.removeEventListener('dragend', clear);
      win.removeEventListener('drop', clear);
    };
  }, []);
  const sectionMoveItems = (s: ProjectWorktreeRows<RailSession>): RailGroupMenuItem[] =>
    canMoveSections && !fixedSection(s)
      ? (['up', 'down'] as const).map((direction, i) => {
          const to = stepSection(props.sections, fixedSection, s.path, direction);
          return {
            id: `move-worktree-${direction}`,
            ...(i === 0 ? { divider: true } : {}),
            label: t(direction === 'up' ? 'projects.moveWorktreeUp' : 'projects.moveWorktreeDown'),
            can: to !== null,
            run: () => moveSectionTo(s.path, to, true),
          };
        })
      : [];
  /** a section's box as a drop zone: it takes SECTION drags from this card only */
  const sectionDropZone = (s: ProjectWorktreeRows<RailSession>) => {
    const spotAt = (e: React.DragEvent<HTMLElement>): SectionDropSpot => ({
      path: s.path,
      edge: edgeAtY(e.currentTarget.getBoundingClientRect(), e.clientY),
    });
    return {
      // CAPTURE: the session rows inside take drags of their own, and must
      // never get the chance to read a section in flight as one of theirs
      onDragOverCapture: (e: React.DragEvent<HTMLElement>) => {
        if (!e.dataTransfer.types.includes(WORKTREE_DND_TYPE)) return;
        e.stopPropagation();
        const dragged = dragSection.current;
        const spot = spotAt(e);
        if (!dragged || !dropSection(props.sections, fixedSection, dragged, spot)) {
          setSectionDropAt(null);
          return;
        }
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        // the line goes where it will LAND: past any placed sections that follow
        const shown = shownSectionSpot(props.sections, fixedSection, spot);
        setSectionDropAt((prev) => (prev && prev.path === shown.path && prev.edge === shown.edge ? prev : shown));
      },
      onDragLeave: (e: React.DragEvent<HTMLElement>) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSectionDropAt(null);
      },
      onDropCapture: (e: React.DragEvent<HTMLElement>) => {
        if (!e.dataTransfer.types.includes(WORKTREE_DND_TYPE)) return;
        e.stopPropagation();
        e.preventDefault();
        const dragged = dragSection.current;
        dragSection.current = null;
        setSectionDropAt(null);
        if (dragged) moveSectionTo(dragged, dropSection(props.sections, fixedSection, dragged, spotAt(e)), false);
      },
    };
  };

  const openMenuAt = (
    e: React.MouseEvent<HTMLElement>,
    label: string,
    items: RailGroupMenuItem[]
  ): void => {
    e.preventDefault();
    e.stopPropagation();
    const box = e.currentTarget.getBoundingClientRect();
    // a keyboard-opened menu carries no pointer: anchor to the control
    const kb = e.clientX === 0 && e.clientY === 0;
    setMenu({ x: kb ? box.left : e.clientX, y: kb ? box.bottom : e.clientY, label, items });
  };

  const projectItems = (): RailGroupMenuItem[] => [
    ...(props.onNewWorktree
      ? [{ id: 'new-worktree', label: t('worktrees.menu.new'), can: true, run: props.onNewWorktree }]
      : []),
    ...(props.onNewPm
      ? [
          {
            id: 'new-pm',
            label: t('pmJob.menu.newHere'),
            title: t('pmJob.addHere', { project: project.name }),
            can: true,
            run: props.onNewPm,
          },
        ]
      : []),
    ...(props.onSettings
      ? [{ id: 'settings', label: t('worktrees.menu.settings'), can: true, run: props.onSettings }]
      : []),
    ...(props.onPmRules
      ? [
          {
            id: 'pm-rules',
            label: t('pmRules.menu'),
            title: t('pmRules.menuHint'),
            can: true,
            run: props.onPmRules,
          },
        ]
      : []),
    ...(props.onCleanupWorktrees
      ? [{ id: 'cleanup-worktrees', label: t('worktrees.menu.cleanup'), can: true, run: props.onCleanupWorktrees }]
      : []),
    {
      id: 'rename',
      divider: !!(props.onNewWorktree || props.onNewPm || props.onSettings || props.onPmRules || props.onCleanupWorktrees),
      label: t('projects.rename'),
      can: true,
      run: () => {
        setDraft(project.name);
        setEditing(true);
      },
    },
    // issue 1725: the sections, not the card. Folding them leaves the card
    // open with just their headers showing.
    ...(props.onFoldSections && props.sections.length > 0
      ? [
          {
            id: 'fold-worktrees',
            divider: true,
            label: t('projects.foldWorktrees'),
            can: anyOpen,
            run: () => props.onFoldSections?.(true),
          },
          {
            id: 'unfold-worktrees',
            label: t('projects.unfoldWorktrees'),
            can: anyFolded,
            run: () => props.onFoldSections?.(false),
          },
        ]
      : []),
    ...(props.moveItems ?? []).map((item, i) => (i === 0 ? { ...item, divider: true } : item)),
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
    {
      id: 'remove',
      label: t('projects.remove'),
      can: true,
      divider: hiddenCount === 0,
      run: props.onRemove,
    },
  ];

  const isGoing = (folder: string): boolean => props.removing?.has(pathKey(folder)) === true;
  const statsFor = (folder: string) => props.stats?.worktrees.find((w) => pathKey(w.path) === pathKey(folder));
  // before the numbers arrive: the project's own base (#1709), else main
  const baseName = props.stats?.base
    ? baseBranchName(props.stats.base)
    : project.baseRef
      ? baseBranchName(project.baseRef)
      : 'main';

  /** Update / PR / local merge / remove (#1638): only for a worktree on a branch git can see. */
  const finishItems = (s: ProjectWorktreeRows<RailSession>): RailGroupMenuItem[] => {
    const info = s.info;
    if (!info || !props.onUpdateWorktree) return [];
    const going = isGoing(s.path);
    const onBranch = !!info.branch && !info.prunable && !going;
    const behind = statsFor(s.path)?.behind;
    const noRemote = props.stats?.hasRemote === false;
    return [
      {
        id: 'update',
        divider: true,
        label: t('worktrees.finish.menu.update', { base: baseName }),
        ...(behind ? { hint: t('worktrees.finish.menu.behind', { n: behind }) } : {}),
        // the primary checkout is on main itself: nothing to update it from
        can: onBranch && !(info.primary && info.branch === baseName),
        run: () => props.onUpdateWorktree?.(s.path),
      },
      ...(props.onOpenPr && !noRemote
        ? [
            {
              id: 'pr',
              label: t('worktrees.finish.menu.pr'),
              can: onBranch && !info.primary,
              run: () => props.onOpenPr?.(s.path),
            },
          ]
        : []),
      ...(props.onMergeLocal && noRemote
        ? [
            {
              id: 'merge-local',
              label: t('worktrees.finish.menu.mergeLocal', { base: baseName }),
              hint: t('worktrees.finish.menu.mergeLocalHint'),
              can: onBranch && !info.primary,
              run: () => props.onMergeLocal?.(s.path),
            },
          ]
        : []),
      ...(props.onRemoveWorktree && !info.primary
        ? [
            {
              id: 'remove-worktree',
              divider: true,
              danger: true,
              label: t('worktrees.finish.menu.remove'),
              can: !going,
              run: () => props.onRemoveWorktree?.(s.path),
            },
          ]
        : []),
    ];
  };

  const worktreeItems = (s: ProjectWorktreeRows<RailSession>): RailGroupMenuItem[] => [
    {
      id: 'new-session',
      label: t('projects.newSessionHere'),
      // git says a prunable worktree's folder is gone: nothing to start in
      can: !s.info?.prunable && !isGoing(s.path),
      run: () => props.onNewSessionIn(s.path),
    },
    {
      id: 'open-editor',
      label: t('worktrees.menu.openInEditor'),
      can: !!props.onOpenInEditor && !s.info?.prunable,
      run: () => props.onOpenInEditor?.(s.path),
    },
    {
      id: 'hide',
      label: t('projects.hide'),
      // the primary checkout is the project; a worktree with sessions in it
      // would only reappear, because a session is never hidden
      can: !!s.info && !s.info.primary && s.members.length === 0,
      run: () =>
        props.onSetHidden([...new Set([...project.hiddenWorktrees, pathKey(s.path)])]),
    },
    ...sectionMoveItems(s),
    ...finishItems(s),
  ];

  /** the ⋯ of a worktree that has no box, for the row of the session in it (issue 2144) */
  const menuOfLeftOut = (at: NonNullable<UnderPm['section']>, s: RailSession): WorktreeMenuOpener | undefined => {
    if (at.projectId !== project.id) return undefined;
    const name = at.info.branch ?? leaf(at.path);
    const section: ProjectWorktreeRows<RailSession> = { path: at.path, info: at.info, bucket: '', members: [s], placed: true };
    return {
      label: t('projects.worktreeMenuLabel', { name }),
      hint: `${name}\n${at.path}`,
      open: (e) => openMenuAt(e, t('projects.worktreeMenuLabel', { name }), worktreeItems(section)),
    };
  };

  const newPm = props.onNewPm && (
    <button
      type="button"
      className="rail-add-group"
      data-project-new-pm
      aria-haspopup="dialog"
      title={t('pmJob.addHere', { project: project.name })}
      aria-label={t('pmJob.addHere', { project: project.name })}
      // the header folds on a click and is a drag handle: this is neither
      onClick={(e) => {
        e.stopPropagation();
        props.onNewPm?.();
      }}
      draggable
      onDragStart={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      style={{
        fontFamily: 'var(--font-ui)',
        fontSize: 10,
        lineHeight: '14px',
        color: 'var(--text)',
        background: 'transparent',
        // the top + PM's edge
        border: '1px solid color-mix(in srgb, var(--accent-violet) 55%, var(--control-edge))',
        borderRadius: 5,
        padding: '1px 4px',
        cursor: 'pointer',
        whiteSpace: 'nowrap',
        flexShrink: 0,
        // beside the name it takes a little of the gaps: every pixel is the name's
        ...(props.narrow ? { marginInlineStart: 'auto' } : { marginInline: -3 }),
      }}
    >
      {t('pmJob.add')}
    </button>
  );

  const commitRename = (): void => {
    setEditing(false);
    const name = draft.trim();
    if (name && name !== project.name) props.onRename(name);
  };

  return (
    <div
      data-project-card={project.id}
      onDragOver={reorder?.onDragOver}
      onDragLeave={reorder?.onDragLeave}
      onDrop={reorder?.onDrop}
      style={{
        // the project's colour, for its worktree boxes' start edge (tokens.css)
        ['--p' as string]: color,
        background: SURFACE,
        // issue 2062: the outermost box in the list, so the strongest line in
        // it. The boxes inside keep their 1px frame (tokens.css, --project-frame)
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
        {...approvalAttrs(cardApproval)}
        title={cardApproval.active ? approvalHint(t, cardApproval) : undefined}
        draggable={!!reorder?.draggable && !editing}
        onDragStart={reorder?.onDragStart}
        onDragEnd={reorder?.onDragEnd}
        onClick={props.onToggle}
        onContextMenu={(e) => openMenuAt(e, t('projects.menuLabel', { name: project.name }), projectItems())}
        style={{
          display: 'grid',
          gridTemplateColumns: `auto auto minmax(0, 1fr) ${newPm && !props.narrow ? 'auto ' : ''}auto auto`,
          alignItems: 'center',
          columnGap: 7,
          rowGap: 2,
          padding: '7px 9px',
          cursor: 'pointer',
          borderBlockEnd: props.collapsed ? undefined : '1px solid var(--border)',
          background: `color-mix(in srgb, ${color} 9%, ${SURFACE})`,
          // the card's 8px corner less its 2px end edge (issue 2062)
          borderStartEndRadius: 6,
          borderEndEndRadius: props.collapsed ? 6 : 0,
        }}
      >
        <button
          className="rail-x"
          // where the keyboard lands after a Move up / Move down (#1714)
          data-project-toggle={project.id}
          aria-expanded={!props.collapsed}
          aria-controls={bodyId}
          aria-label={project.name}
          onClick={(e) => {
            e.stopPropagation();
            props.onToggle();
          }}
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
          style={{ width: 12, display: 'grid', placeItems: 'center' }}
        >
          <span style={{ width: 9, height: 9, borderRadius: '50%', background: color }} />
        </button>
        {editing ? (
          <input
            autoFocus
            data-project-rename
            value={draft}
            maxLength={60}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitRename();
              if (e.key === 'Escape') setEditing(false);
            }}
            style={{ font: 'inherit', fontWeight: 600, minWidth: 0 }}
          />
        ) : (
          <span
            data-project-name
            title={t('projects.renameHint', { name: project.name })}
            onDoubleClick={(e) => {
              e.stopPropagation();
              setDraft(project.name);
              setEditing(true);
            }}
            style={{
              fontWeight: 600,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {project.name}
          </span>
        )}
        {!props.narrow && newPm}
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
        {/* under the colour dot, where nothing else is: in the line of counts it
            would cost that line a second one in a narrow list (issue 2252) */}
        <span style={{ gridColumn: 2, gridRow: 2, display: 'grid', justifyItems: 'center' }}>
          <ShowingMark projects={[project.id]} />
        </span>
        <span
          style={{
            gridColumn: '3 / -1',
            gridRow: 2,
            fontSize: 10.5,
            color: 'var(--muted)',
            display: 'flex',
            // what does not fit goes onto a line of its own rather than running
            // out of the card (issues 1982, 2188)
            flexWrap: 'wrap',
            columnGap: 8,
            rowGap: 2,
            minWidth: 0,
          }}
        >
          <span>{t('projects.counts', { worktrees: worktreeCount, sessions: members.length })}</span>
          {needHere > 0 && (
            <span data-project-need style={{ color: 'var(--status-needs-input-ink)' }}>
              {t('urgency.needYou', { n: needHere })}
            </span>
          )}
          {projectNotes && <NotesBadge {...projectNotes} />}
          {/* what the sessions it hides are doing (issue 1982): "3 working",
              else "calm", in the folded group header's words. Folded only:
              open, the rows are on screen and say it themselves, as an open
              group leaves it to its rows. */}
          {props.collapsed && (
            <FoldedRollup
              of="project"
              members={members}
              needing={props.needing}
              finished={props.finished}
              workersWorking={workersWorking}
            />
          )}
          {/* the run in one line, for a card that is folded up (#1776).
              Folded, its running workers are in the "N working" above
              (issue 2043): one working count, so this line says how many
              workers and how the others ended, and no colon when that is
              nothing. */}
          {workers.rows.length > 0 && (
            <span data-project-workers style={{ display: 'flex', flexWrap: 'wrap', columnGap: 6, minWidth: 0 }}>
              <span>
                {t(
                  props.collapsed && workersWorking === workers.rows.length ? 'workers.rollupBare' : 'workers.rollup',
                  { n: workers.rows.length }
                )}
              </span>
              <WorkerCountsLine workers={workers.rows.map((r) => r.worker)} withoutWorking={props.collapsed} />
            </span>
          )}
          {props.narrow && newPm}
        </span>
      </div>

      {/* The look of the boxes below is CSS (tokens.css, "worktree boxes"),
          keyed on these data attributes and on the rail's group style
          (issue 1730), so a box and a group cannot drift apart. */}
      <div id={bodyId} ref={bodyRef} hidden={props.collapsed} data-project-body>
        {project.worktrees === null && (
          <div style={{ padding: '4px 7px', fontSize: 11, color: 'var(--muted)' }}>
            {t('projects.unreadable')}
          </div>
        )}
        {props.sections.map((s, i) => {
          // a detached worktree leads with its folder (issue 1884): a pool
          // folder such as orch-docs is known by that name, not by a commit
          const name = s.info ? worktreeName(s.info) : t('projects.unplaced');
          const isFolded = folded(s.path);
          const rowsId = `${bodyId}-wt-${i}`;
          // what a FOLDED section's header carries for the rows it hides
          // (issue 1725): how many, how many need you, and the approval ring.
          // Open, the rows say it themselves.
          const needInside = isFolded ? s.members.filter((m) => props.needing.has(m.id)).length : 0;
          const approval =
            isFolded && props.approvalOf
              ? props.approvalOf(waitingOnApproval(s.members, props.needing))
              : NO_APPROVAL;
          const toggle = props.onToggleSection ? () => props.onToggleSection?.(s.path) : undefined;
          // the workers IN this worktree, then the ones its own sessions
          // started that have no worktree to be drawn in
          const sectionWorkers = [
            ...(s.path ? (workers.placed.get(pathKey(s.path)) ?? []) : []),
            // a session under a PM session says its own count on its row
            ...s.members.filter((m) => !props.underPm?.has(m.id)).flatMap((m) => workers.loose.get(m.id) ?? []),
          ];
          const movable = canMoveSections && !fixedSection(s);
          const dropEdge = sectionDropAt && pathKey(sectionDropAt.path) === pathKey(s.path) ? sectionDropAt.edge : null;
          // issue 1868: a worker's section hangs off its starter's, indented
          // and joined by a line (tokens.css); the last of them ends the line
          const under = s.under !== undefined;
          const later = (of: string | undefined): boolean => props.sections.slice(i + 1).some((x) => x.under === of);
          const underEnd = under && !later(s.under);
          const headOf = (x: ProjectWorktreeRows<RailSession> | undefined): ProjectWorktreeRows<RailSession> | undefined =>
            x?.under === undefined ? undefined : props.sections.find((y) => pathKey(y.path) === pathKey(x.under ?? ''));
          const head = headOf(s);
          // issue 2183: the lines of the sections above it that go on below it
          const guides: number[] = [];
          for (let up = head; up?.under !== undefined; up = headOf(up)) {
            if (later(up.under) && stepsIn(up.underDepth) < stepsIn(s.underDepth)) guides.push(stepsIn(up.underDepth));
          }
          const headName = head?.info ? head.info.branch ?? leaf(head.path) : undefined;
          const pathHint = s.info
            ? headName !== undefined
              ? `${s.path}\n${t('projects.underHint', { name: headName })}`
              : s.path
            : t('projects.unplacedHint');
          // issue 1893: folded with sessions in it, the box leads with whose
          // it is, and the branch moves to a quieter second line where it may
          // shorten; the tooltip carries it whole, and every session's name
          const twoLine = isFolded && s.members.length > 0;
          const folder =
            s.info && !s.info.primary && s.info.branch && leaf(s.path) !== s.info.branch
              ? t('projects.folderSuffix', { folder: leaf(s.path) })
              : '';
          const branchWhole = `${name}${folder}`;
          const headHint = twoLine
            ? [
                ...(s.members.length > 1 ? s.members.map((m) => m.title) : []),
                ...(s.info ? [branchWhole] : []),
                pathHint,
              ].join('\n')
            : pathHint;
          const caret = toggle && (
            <button
              className="rail-x"
              data-worktree-toggle={s.path || 'unplaced'}
              aria-expanded={!isFolded}
              aria-controls={rowsId}
              aria-label={t('projects.worktreeToggle', { name })}
              onClick={(e) => {
                e.stopPropagation();
                toggle();
              }}
              style={{
                fontSize: 7,
                width: 10,
                flexShrink: 0,
                transform: isFolded ? 'rotate(-90deg)' : undefined,
              }}
            >
              {t('projects.caret')}
            </button>
          );
          const branch = (
            <span
              data-worktree-branch
              // for its room (pm-board.css): the branch has a least width, and
              // the folder after it has none
              data-name={name}
              data-whole={branchWhole}
              style={{
                fontFamily: s.info ? 'var(--font-mono)' : 'var(--font-ui)',
                flex: 1,
                minWidth: 0,
                color: s.info && (!twoLine || plain) ? undefined : 'var(--muted)',
              }}
            >
              <span data-worktree-name>
                {name}
                {folder && <span style={{ color: 'var(--muted)' }}>{folder}</span>}
              </span>
            </span>
          );
          const notes = badgeOf(boxPlace(s.path), t('worktrees.notes.label', { name }));
          // the mark of a folded section: whoever inside it needs the user most
          const need = plain && isFolded ? props.needOf?.(s.members) : undefined;
          const needMark = need && <NeedMark kind={need} />;
          // the sections that hang off this one go on below its own rows
          const carries = later(s.path);
          const numbers = <WorktreeNumbers stats={statsFor(s.path)} base={props.stats?.base ?? null} />;
          // One piece: what does not fit beside the name goes to the next line
          // together, so nothing of it stands there alone. In the boxes the
          // numbers are not in it: they may be on either line
          const end = s.info && (
            <span data-worktree-end>
              {plain && numbers}
              {s.info.branch && props.pullRequests && (
                <WorktreePrLabel
                  branch={s.info.branch}
                  pr={
                    Object.prototype.hasOwnProperty.call(props.pullRequests.branches, s.info.branch)
                      ? props.pullRequests.branches[s.info.branch]
                      : undefined
                  }
                  unpushed={statsFor(s.path)?.unpushed}
                  {...(props.onOpenPullRequest ? { onOpen: props.onOpenPullRequest } : {})}
                />
              )}
              {s.info.primary && (
                <span data-worktree-primary title={t('projects.primaryHint')} style={plain ? undefined : tagStyle(false)}>
                  {t('projects.primary')}
                </span>
              )}
              {!s.info.primary && !made.has(pathKey(s.path)) && (
                // made outside Switchboard: the ones the app made are
                // recorded on the project (#1506) and go without the tag
                <span data-worktree-found title={t('projects.foundHint')} style={plain ? undefined : tagStyle(true)}>
                  {t('projects.found')}
                </span>
              )}
              {/* one piece: in a narrow list they go to the next line together */}
              <span data-worktree-buttons style={plain ? undefined : { display: 'flex', gap: 6, flexShrink: 0, marginInlineStart: 'auto' }}>
                <button
                  className="rail-x"
                  data-worktree-new-session
                  title={t('projects.newSessionHere')}
                  aria-label={t('projects.newSessionHere')}
                  disabled={!!s.info.prunable || isGoing(s.path)}
                  onClick={(e) => {
                    // the header folds on a click; this button only starts a session
                    e.stopPropagation();
                    props.onNewSessionIn(s.path);
                  }}
                  style={{ fontSize: 10 }}
                >
                  {t('projects.newSessionHereIcon')}
                </button>
                <button
                  className="rail-x"
                  data-worktree-menu
                  title={t('projects.worktreeMenuButton')}
                  aria-label={t('projects.worktreeMenuButton')}
                  aria-haspopup="menu"
                  onClick={(e) => openMenuAt(e, t('projects.worktreeMenuLabel', { name }), worktreeItems(s))}
                  style={{ fontSize: 11 }}
                >
                  {t('projects.moreIcon')}
                </button>
              </span>
            </span>
          );
          const rest = (
            <>
              {!plain && s.info && numbers}
              {end}
            </>
          );
          return (
            <div
              key={s.bucket}
              data-project-worktree={s.path || 'unplaced'}
              data-worktree-kind={!s.info ? 'unplaced' : s.info.primary ? 'primary' : 'linked'}
              data-collapsed={isFolded ? 'true' : undefined}
              data-worktree-placed={s.placed ? 'true' : undefined}
              data-worktree-under={under ? s.under : undefined}
              data-worktree-under-end={underEnd ? 'true' : undefined}
              data-worktree-under-depth={under ? s.underDepth : undefined}
              data-worktree-carries={carries ? 'true' : undefined}
              data-dragging={plain && draggingSection === s.path ? 'true' : undefined}
              {...(canMoveSections ? sectionDropZone(s) : {})}
              // for the drop line, which sits in the gap between boxes
              style={{
                ...(canMoveSections ? { position: 'relative' } : {}),
                ...(under ? { ['--tree-depth' as string]: stepsIn(s.underDepth) } : {}),
              }}
            >
              {guides.map((at) => (
                <span
                  key={at}
                  aria-hidden
                  data-worktree-guide
                  style={plain ? { ['--at' as string]: at } : {
                    position: 'absolute',
                    insetBlock: '-6px',
                    // from this box's padding edge (past its 3px start border) to that line's place
                    insetInlineStart: `calc(var(--tree-step) * ${at - stepsIn(s.underDepth) - 0.5} - 4px)`,
                    borderInlineStart: '1px solid var(--wt-edge)',
                    pointerEvents: 'none',
                  }}
                />
              ))}
              {dropEdge && (
                <span
                  aria-hidden
                  data-worktree-drop-line={dropEdge}
                  style={plain ? undefined : {
                    position: 'absolute',
                    // after a starter's last worker (issue 1868): out to the
                    // starter's edge, or it reads as "join the workers"
                    insetInlineStart: under ? `calc(var(--tree-step) * ${-stepsIn(s.underDepth)})` : 0,
                    insetInlineEnd: 0,
                    [dropEdge === 'before' ? 'insetBlockStart' : 'insetBlockEnd']: -4,
                    blockSize: 2,
                    borderRadius: 1,
                    background: 'var(--status-working-ink)',
                    pointerEvents: 'none',
                  }}
                />
              )}
              <div
                data-worktree-head
                {...approvalAttrs(approval)}
                draggable={movable}
                {...(movable
                  ? {
                      onDragStart: (e: React.DragEvent<HTMLElement>) => {
                        // its own type: rows, project cards and groups never read it
                        e.stopPropagation();
                        e.dataTransfer.setData(WORKTREE_DND_TYPE, s.path);
                        e.dataTransfer.effectAllowed = 'move';
                        dragSection.current = s.path;
                        // a beat late: the picture under the pointer is taken now
                        if (plain) setTimeout(() => dragSection.current === s.path && setDraggingSection(s.path), 0);
                      },
                      onDragEnd: () => {
                        dragSection.current = null;
                        setSectionDropAt(null);
                      },
                    }
                  : {})}
                onClick={toggle}
                onContextMenu={(e) =>
                  s.info
                    ? openMenuAt(e, t('projects.worktreeMenuLabel', { name }), worktreeItems(s))
                    : undefined
                }
                title={approval.active ? `${headHint}\n${approvalHint(t, approval)}` : headHint}
                style={{ cursor: toggle ? 'pointer' : undefined, position: twoLine ? 'relative' : undefined }}
              >
                {look === 'column' && needMark}
                {/* the caret stays the same element folded and open, so a
                    keyboard user's focus survives the fold */}
                <div data-worktree-line data-worktree-title-line={twoLine && !plain ? 'true' : undefined}>
                  {caret}
                  {look === 'tree' && <BranchGlyph />}
                  {plain ? (
                    <>
                      {branch}
                      {look === 'column' && <i aria-hidden data-look-rule />}
                      {rest}
                    </>
                  ) : twoLine ? (
                    // LINE 1, folded: whose box it is, the whole width (issue 1893)
                    <FoldedTitle members={s.members} needing={props.needing} finished={props.finished} />
                  ) : (
                    <>
                      {branch}
                      {rest}
                    </>
                  )}
                </div>
                {plain && twoLine && (
                  // no boxes: the branch keeps line 1, and whose it is comes under it
                  <div data-worktree-folded-line>
                    <FoldedTitle members={s.members} needing={props.needing} finished={props.finished} />
                  </div>
                )}
                {!plain && twoLine && (
                  // LINE 2: everything else, quieter
                  <div data-worktree-folded-line data-worktree-detail-line>
                    {branch}
                    {rest}
                  </div>
                )}
                {isFolded && !twoLine && (
                  // a line of its own, so it never takes the branch name's room
                  <div data-worktree-folded-line>
                    <span data-worktree-count>{t('projects.sessionCount', { count: s.members.length })}</span>
                    {needInside > 0 && (
                      <span data-worktree-need style={{ color: 'var(--status-needs-input-ink)' }}>
                        {t('urgency.needYou', { n: needInside })}
                      </span>
                    )}
                  </div>
                )}
                {notes && (
                  // a line of its own (issue 2175): on the branch's, a narrow
                  // list has no room left for the ⊕ and ⋯. A press on it is
                  // for the button: it neither folds the box nor drags it
                  <div
                    data-worktree-notes-line
                    onClick={(e) => e.stopPropagation()}
                    draggable={movable}
                    onDragStart={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                  >
                    <NotesBadge {...notes} />
                  </div>
                )}
                {look === 'tree' && needMark}
              </div>
              <div id={rowsId} hidden={isFolded} data-worktree-rows>
                {isGoing(s.path) ? (
                  <div data-worktree-removing data-worktree-says style={plain ? plainWorktreeLine : worktreeLine}>
                    {t('projects.removing')}
                  </div>
                ) : s.info?.halfRemoved ? (
                  // what it is, and the one thing that works on it (issue 2184)
                  <div data-worktree-half data-worktree-says style={plain ? plainWorktreeLine : worktreeLine}>
                    {t('projects.halfRemoved')}
                  </div>
                ) : null}
                {s.members.length > 0 ? (
                  // the box names its surface (tokens.css), so a pinned block
                  // paints what is really behind the rows in every group style
                  props.renderRows(s.members, s.bucket, 'var(--rail-surface, var(--rail-card))', menuOfLeftOut, rowNotes)
                ) : sectionWorkers.length > 0 || s.info?.halfRemoved || isGoing(s.path) ? null : (
                  <EmptyLine
                    known={
                      s.info
                        ? {
                            maker: ((): { cardId: string; name: string; at: number } | null => {
                              const m = makerOf(s.info, project.worktrees ?? [], claimCards, pathKey(project.commonDir));
                              const title = m ? props.sessionOf?.(m.cardId)?.title : undefined;
                              return m && title !== undefined ? { ...m, name: title } : null;
                            })(),
                            lastTouched: statsFor(s.path)?.lastTouched ?? null,
                            found: !s.info.primary && !made.has(pathKey(s.path)),
                          }
                        : null
                    }
                    {...(props.onGoToSession ? { onGoTo: props.onGoToSession } : {})}
                  />
                )}
                {sectionWorkers.map((row) => (
                  <WorkerRow
                    key={`${row.cardId}:${row.worker.id}`}
                    row={row}
                    now={workerNow}
                    {...(props.onOpenWorker ? { onOpen: props.onOpenWorker } : {})}
                  />
                ))}
              </div>
            </div>
          );
        })}
        {sorted.cards.map((j) => (
          <JobRow
            key={j.id}
            job={j}
            onStart={() => props.onStartJob?.(j.id)}
            // a noted one says only its own notes here: the shared ones are on the header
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

/** In front of a branch in Tree lines, where the sessions have their AI's icon. */
function BranchGlyph(): React.JSX.Element {
  return (
    <svg aria-hidden data-branch-glyph className="branch-glyph" width="12" height="13" viewBox="0 0 12 13">
      <circle cx="3" cy="2.6" r="1.6" />
      <circle cx="3" cy="10.4" r="1.6" />
      <circle cx="9.2" cy="4.2" r="1.6" />
      <path d="M3 4.2v4.6M9.2 5.8c0 2.2-6.2 1-6.2 3" />
    </svg>
  );
}

/** "4 min ago", "3 days ago", "on 2026-11-30" (issue 1884). */
function useAgoWords(): (when: Ago) => string {
  const { t } = useTranslation();
  return (when) =>
    when.unit === 'now'
      ? t('projects.maker.ago.now')
      : when.unit === 'date'
        ? t('projects.maker.ago.date', { date: localDate(new Date(when.at)) })
        : t(`projects.maker.ago.${when.unit}`, { count: when.count });
}

/**
 * What an empty worktree box says (issue 1884): who made it, else how long
 * since it was used, else the old words. Read-only: the one thing to click is
 * the maker's name, which goes to that session.
 */
function EmptyLine(props: {
  /** what is known about the worktree; null for the "could not tell" section */
  known: Omit<Parameters<typeof emptyWorktreeLine>[0], 'now'> | null;
  onGoTo?: (cardId: string) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const ago = useAgoWords();
  const { plain } = useListLook();
  const { known } = props;
  // its own clock, so "4 min ago" moves on without redrawing the whole card
  const now = useMinuteNow(!!known && (!!known.maker || typeof known.lastTouched === 'number'));
  const line: EmptyWorktreeLine = known ? emptyWorktreeLine({ ...known, now }) : { kind: 'empty' };
  return (
    <div
      data-worktree-empty={line.kind}
      data-worktree-says
      style={plain ? { fontSize: 10.5, color: 'var(--muted)', fontStyle: 'italic' } : {
        paddingBlock: '2px 3px',
        paddingInline: '9px 7px',
        fontSize: 11,
        color: 'var(--muted)',
        fontStyle: 'italic',
      }}
    >
      {line.kind === 'maker' ? (
        // ONE sentence for a translator to reorder (issue 1901): "Made by
        // <maker/>, {when}", the name its own component. Self-closing, so the
        // name is never parsed as markup (a name can hold a `<`).
        <Trans
          i18nKey="projects.maker.madeBy"
          values={{ when: ago(line.when) }}
          components={{
            maker: props.onGoTo ? (
              <button
                type="button"
                data-worktree-maker={line.cardId}
                title={t('projects.maker.goTo', { name: line.name })}
                onClick={(e) => {
                  // the box's own clicks (fold, drag) are not this one's
                  e.stopPropagation();
                  props.onGoTo?.(line.cardId);
                }}
                style={{
                  font: 'inherit',
                  fontStyle: 'normal',
                  color: 'var(--text)',
                  textDecoration: 'underline',
                  background: 'transparent',
                  border: 'none',
                  padding: 0,
                  cursor: 'pointer',
                }}
              >
                {line.name}
              </button>
            ) : (
              <span data-worktree-maker={line.cardId} style={{ fontStyle: 'normal' }}>
                {line.name}
              </span>
            ),
          }}
        />
      ) : line.kind === 'idle' ? (
        t(line.found ? 'projects.maker.idleFound' : 'projects.maker.idle', { when: ago(line.when) })
      ) : (
        t('projects.emptyWorktree')
      )}
    </div>
  );
}

/**
 * Line 1 of a folded box with sessions in it (issue 1893): whose box it is.
 *
 * One session: its full name, and its state as the row's ONE SHORT WORD at the
 * right, read through the row's own rules (`useShownStatus`, `presentStatus`,
 * `attentionPaint`) so the two can never say different things. Lit as the
 * row would be: a bar in the state's hue at the start edge, the name in bold
 * and the word in its ink, so a folded worker that needs you still shows it.
 *
 * Several: "2 sessions" in place of a name (the names are in the box's
 * tooltip), and how many need you, lit by the first of them that is; then
 * what the others are doing ("1 working", "calm"), as a folded project card
 * says it (issue 1982, `FoldedRollup`).
 *
 * Issue 1898's "run by an orchestrator" mark, when it comes, goes before the
 * name.
 */
function FoldedTitle(props: {
  members: readonly RailSession[];
  needing: ReadonlySet<string>;
  finished: ReadonlySet<string> | undefined;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { plain } = useListLook();
  const { members, needing, finished } = props;
  const one = members.length === 1 ? members[0] : undefined;
  // a hook, so called for a box of several too; it reads nothing then
  const shown = useShownStatus(one?.id, one?.status);
  const paints = members.map((m) =>
    attentionPaint(m === one ? shown : m.status, needing.has(m.id), !!finished?.has(m.id))
  );
  const litPaint = paints.find((p) => p.lit);
  const paint = one ? paints[0] : litPaint;
  const needs = members.filter((m) => needing.has(m.id)).length;
  const lit = !!litPaint;
  return (
    <span
      data-worktree-title
      data-needs-you={lit ? 'true' : undefined}
      style={{ display: 'flex', alignItems: 'baseline', gap: 6, flex: 1, minWidth: 0 }}
    >
      {lit && paint && !plain && (
        // the row's 4px status bar, at the box's start edge
        <span
          aria-hidden
          data-worktree-attention={paint.token}
          style={{
            position: 'absolute',
            insetBlock: 2,
            insetInlineStart: 0,
            inlineSize: 3,
            borderRadius: 2,
            background: `var(--status-${paint.token})`,
            pointerEvents: 'none',
          }}
        />
      )}
      {one ? (
        <>
          <span
            data-worktree-session-name={one.id}
            style={{
              flex: 1,
              minWidth: 0,
              fontWeight: lit ? 700 : 600,
              color: 'var(--text)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {one.title}
          </span>
          <span
            data-worktree-state={one.id}
            style={{
              flexShrink: 0,
              fontSize: 9,
              fontWeight: 700,
              whiteSpace: 'nowrap',
              color: paint?.stateInk ? `var(--status-${paint.token}-ink)` : 'var(--muted)',
            }}
          >
            {t(presentStatus(shown).shortKey)}
          </span>
        </>
      ) : (
        <>
          <span
            data-worktree-count
            style={{
              flex: 1,
              minWidth: 0,
              fontWeight: lit ? 700 : 600,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {t('projects.sessionCount', { count: members.length })}
          </span>
          {needs > 0 && (
            <span
              data-worktree-need
              style={{ flexShrink: 0, fontSize: 9, fontWeight: 700, color: 'var(--status-needs-input-ink)' }}
            >
              {t('urgency.needYou', { n: needs })}
            </span>
          )}
          {/* ...and what the rest are doing, as a folded project says it
              (issue 1982). One session's box needs none: its state word is
              already at the right. */}
          <FoldedRollup
            of="worktree"
            members={members}
            needing={needing}
            finished={finished}
            style={{ flexShrink: 1, fontSize: 9 }}
          />
        </>
      )}
    </span>
  );
}

/**
 * `↑2 ↓3 +120 −8` beside a worktree's branch (#1638). Zeros are left out, and
 * so is anything git could not say: no number beats a wrong one.
 */
function WorktreeNumbers(props: {
  stats: ProjectStats['worktrees'][number] | undefined;
  base: string | null;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const s = props.stats;
  if (!s || !props.base) return null;
  const ab = (s.ahead ?? 0) > 0 || (s.behind ?? 0) > 0;
  const lines = (s.added ?? 0) > 0 || (s.removed ?? 0) > 0;
  if (!ab && !lines) return null;
  return (
    <span
      data-worktree-numbers
      title={t('worktrees.finish.stats.hint', {
        ahead: s.ahead ?? 0,
        behind: s.behind ?? 0,
        added: s.added ?? 0,
        removed: s.removed ?? 0,
        base: props.base,
      })}
      style={{
        fontFamily: 'var(--font-mono)',
        fontSize: 10,
        color: 'var(--muted)',
        whiteSpace: 'nowrap',
        flexShrink: 0,
        display: 'inline-flex',
        gap: 5,
      }}
    >
      {ab && <span data-worktree-ahead-behind>{t('worktrees.finish.stats.aheadBehind', { ahead: s.ahead ?? 0, behind: s.behind ?? 0 })}</span>}
      {lines && <span data-worktree-lines>{t('worktrees.finish.stats.lines', { added: s.added ?? 0, removed: s.removed ?? 0 })}</span>}
    </span>
  );
}

/**
 * The quiet pull-request label on a worktree's row (issue 1667): `no PR`,
 * `PR draft`, `PR open`, `PR merged` or `PR closed`, and a dot when commits
 * are not pushed. Nothing at all when `gh` could not say for this branch
 * (missing, signed out, slow), so there is never an error to read here. A PR
 * opens in the browser on a click, and only a GitHub PR page ever does.
 */
export function WorktreePrLabel(props: {
  branch: string;
  /** undefined: gh could not say; null: no PR */
  pr: PullRequestInfo | null | undefined;
  unpushed: number | null | undefined;
  onOpen?: (url: string) => void;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const { pr } = props;
  if (pr === undefined) return null;
  const state = !pr ? 'none' : pr.state === 'OPEN' ? (pr.draft ? 'draft' : 'open') : pr.state === 'MERGED' ? 'merged' : 'closed';
  const unpushed = (props.unpushed ?? 0) > 0 ? (props.unpushed ?? 0) : 0;
  const hintLines = [
    pr
      ? t('worktrees.finish.prLabel.hint', { number: pr.number, branch: props.branch, state: t(`worktrees.finish.prLabel.${state}`) })
      : t('worktrees.finish.prLabel.hintNone', { branch: props.branch }),
    ...(unpushed > 0 ? [t('worktrees.finish.prLabel.unpushedHint', { count: unpushed })] : []),
  ];
  const hint = hintLines.join('\n');
  const words = (
    <>
      {t(`worktrees.finish.prLabel.${state}`)}
      {unpushed > 0 && (
        <span data-worktree-pr-unpushed aria-hidden style={{ marginInlineStart: 3 }}>
          {t('worktrees.finish.prLabel.unpushedMark')}
        </span>
      )}
    </>
  );
  const style: React.CSSProperties = {
    fontFamily: 'var(--font-ui)',
    fontSize: 9.5,
    lineHeight: 1,
    color: 'var(--muted)',
    whiteSpace: 'nowrap',
    flexShrink: 0,
    background: 'transparent',
    border: 'none',
    padding: '2px 0',
  };
  const url = pr && isPullRequestUrl(pr.url) ? pr.url : null;
  if (!url || !props.onOpen) {
    return (
      <span data-worktree-pr={state} title={hint} style={style}>
        {words}
      </span>
    );
  }
  const open = props.onOpen;
  return (
    <button
      type="button"
      className="worktree-pr-label"
      data-worktree-pr={state}
      title={hint}
      aria-label={hintLines.join(' ')}
      onClick={(e) => {
        // the box folds on a click; this only opens the PR
        e.stopPropagation();
        open(url);
      }}
      style={{ ...style, cursor: 'pointer' }}
    >
      {words}
    </button>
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
