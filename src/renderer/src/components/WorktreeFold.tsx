// A project's worktrees in the Sessions list, under one fold at the end of the
// project (issue 2256).
//
// FOR ONE STEP ONLY. The sessions that used to stand in these boxes have their
// one place in the list by who they work for, not by the folder they are in
// (DESIGN 5.40 part D). What is left is the worktree itself: its branch and
// numbers, its pull request, a new session in it, and the end of its life. The
// next step (issue 2257) puts those on the board and takes this file out.
//
// It starts folded, because it is not what the list is for. Everything a box
// had is in it: made by whom (issue 1884), what was skipped when it was made
// (issue 2175), the order the user drags them into (issue 1869), and the menu.
import React from 'react';
import { Trans, useTranslation } from 'react-i18next';
import type { RailProject, RailSession } from '../model/types';
import {
  baseBranchName,
  isPullRequestUrl,
  pathKey,
  type ProjectPullRequests,
  type ProjectStats,
  type PullRequestInfo,
  type WorktreeInfo,
} from '../../../shared/projects';
import {
  dropSection,
  moveSection,
  shownSectionSpot,
  stepSection,
  type SectionDropSpot,
  type SectionMoveTarget,
} from '../../../shared/worktree-order';
import { emptyWorktreeLine, makerOf, type Ago, type CardClaims, type EmptyWorktreeLine } from '../../../shared/worktree-maker';
import { WORKTREE_DND_TYPE } from '../lib/rail-dnd';
import { edgeAtY } from '../lib/strip-drag';
import { localDate } from '../lib/git-log-dto';
import { useListLook } from '../lib/list-look';
import { useMinuteNow } from '../lib/session-workers';
import { useWorktreeClaims } from '../lib/worktree-claims';
import type { RailGroupMenuItem } from './RailGroupMenu';
import { NotesBadge, type NotesBadgeProps } from './WorktreeNotes';

/** "C:/Projects/sb-wt-1" → "sb-wt-1" */
function leaf(p: string): string {
  return p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p;
}

/** A worktree by the name its box has: a detached one leads with its folder (issue 1884). */
export function worktreeName(t: (key: string, vars?: Record<string, unknown>) => string, info: WorktreeInfo): string {
  return info.branch ?? t('projects.detachedIn', { folder: leaf(info.path), head: (info.head ?? '').slice(0, 7) });
}

/** Every worktree is the user's to move: no session decides where one stands any more. */
const NONE_PLACED = (): boolean => false;

export interface WorktreeFoldProps {
  project: RailProject;
  /** the ones that are not hidden, in the order they are drawn */
  worktrees: readonly WorktreeInfo[];
  /** is the fold open? */
  open: boolean;
  onToggle: () => void;
  /** the sessions at work in this folder, by name */
  sessionsIn: (folder: string) => readonly RailSession[];
  /** the notes a worktree's box is the place for, and those said on the fold's own line while it is folded */
  notesOf: (info: WorktreeInfo) => NotesBadgeProps | undefined;
  foldedNotes: NotesBadgeProps | undefined;
  openMenuAt: (e: React.MouseEvent<HTMLElement>, label: string, items: RailGroupMenuItem[]) => void;
  onNewSessionIn: (folder: string) => void;
  onSetHidden: (hiddenWorktrees: string[]) => void;
  onOpenInEditor?: (folder: string) => void;
  stats?: ProjectStats | null;
  onUpdateWorktree?: (folder: string) => void;
  onOpenPr?: (folder: string) => void;
  onMergeLocal?: (folder: string) => void;
  onRemoveWorktree?: (folder: string) => void;
  removing?: ReadonlySet<string>;
  pullRequests?: ProjectPullRequests | null;
  onOpenPullRequest?: (url: string) => void;
  onMoveWorktrees?: (order: string[]) => void;
  sessionOf?: (cardId: string) => { title: string; repoKey?: string } | undefined;
  onGoToSession?: (cardId: string) => void;
}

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

export function WorktreeFold(props: WorktreeFoldProps): React.JSX.Element | null {
  const { t } = useTranslation();
  const { look, plain } = useListLook();
  const { project, worktrees } = props;
  const listId = React.useId();
  const bodyRef = React.useRef<HTMLDivElement | null>(null);
  const made = new Set(project.made ?? []);
  // issue 1884: the worktrees the open sessions said they made, as the rule reads them
  const claims = useWorktreeClaims();
  const claimCards: CardClaims[] = [];
  if (props.sessionOf) {
    for (const [cardId, list] of claims) {
      const card = props.sessionOf(cardId);
      if (card) claimCards.push({ cardId, ...(card.repoKey ? { repoKey: card.repoKey } : {}), claims: list });
    }
  }
  const isGoing = (folder: string): boolean => props.removing?.has(pathKey(folder)) === true;

  // ── moving the sections (issue 1869) ──
  const canMoveSections = !!props.onMoveWorktrees && worktrees.length > 1;
  const dragSection = React.useRef<string | null>(null);
  const [sectionDropAt, setSectionDropAt] = React.useState<SectionDropSpot | null>(null);
  // the section in flight, faded in the looks with no boxes (as a row is, `useDragFade`)
  const [draggingSection, setDraggingSection] = React.useState<string | null>(null);
  // a keyboard move: where focus goes back to once the new order is drawn
  const pendingSectionFocus = React.useRef<{ path: string; from: string; expect: string } | null>(null);
  const sectionOrderNow = worktrees.map((s) => pathKey(s.path)).join('|');
  const moveSectionTo = (path: string, to: SectionMoveTarget | null, fromKeyboard: boolean): void => {
    const order = to ? moveSection(worktrees, NONE_PLACED, path, to, project.worktreeOrder) : null;
    if (!order || !props.onMoveWorktrees) return;
    const drawnNow = new Set(worktrees.map((s) => pathKey(s.path)));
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
    if (sectionOrderNow !== p.expect) return;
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
  const none = worktrees.length === 0;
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
    // with none there is nothing drawn, and so no window to listen to
  }, [none]);
  const sectionMoveItems = (s: WorktreeInfo): RailGroupMenuItem[] =>
    canMoveSections
      ? (['up', 'down'] as const).map((direction, i) => {
          const to = stepSection(worktrees, NONE_PLACED, s.path, direction);
          return {
            id: `move-worktree-${direction}`,
            ...(i === 0 ? { divider: true } : {}),
            label: t(direction === 'up' ? 'projects.moveWorktreeUp' : 'projects.moveWorktreeDown'),
            can: to !== null,
            run: () => moveSectionTo(s.path, to, true),
          };
        })
      : [];
  /** a worktree's box as a drop zone: it takes the drags of this project's worktrees only */
  const sectionDropZone = (s: WorktreeInfo) => {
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
        if (!dragged || !dropSection(worktrees, NONE_PLACED, dragged, spot)) {
          setSectionDropAt(null);
          return;
        }
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        // the line goes where it will LAND: past any placed sections that follow
        const shown = shownSectionSpot(worktrees, NONE_PLACED, spot);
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
        if (dragged) moveSectionTo(dragged, dropSection(worktrees, NONE_PLACED, dragged, spotAt(e)), false);
      },
    };
  };

  const statsFor = (folder: string) => props.stats?.worktrees.find((w) => pathKey(w.path) === pathKey(folder));
  // before the numbers arrive: the project's own base (#1709), else main
  const baseName = props.stats?.base
    ? baseBranchName(props.stats.base)
    : project.baseRef
      ? baseBranchName(project.baseRef)
      : 'main';

  /** Update / PR / local merge / remove (#1638): only for a worktree on a branch git can see. */
  const finishItems = (info: WorktreeInfo): RailGroupMenuItem[] => {
    if (!props.onUpdateWorktree) return [];
    const going = isGoing(info.path);
    const onBranch = !!info.branch && !info.prunable && !going;
    const behind = statsFor(info.path)?.behind;
    const noRemote = props.stats?.hasRemote === false;
    return [
      {
        id: 'update',
        divider: true,
        label: t('worktrees.finish.menu.update', { base: baseName }),
        ...(behind ? { hint: t('worktrees.finish.menu.behind', { n: behind }) } : {}),
        // the primary checkout is on main itself: nothing to update it from
        can: onBranch && !(info.primary && info.branch === baseName),
        run: () => props.onUpdateWorktree?.(info.path),
      },
      ...(props.onOpenPr && !noRemote
        ? [
            {
              id: 'pr',
              label: t('worktrees.finish.menu.pr'),
              can: onBranch && !info.primary,
              run: () => props.onOpenPr?.(info.path),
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
              run: () => props.onMergeLocal?.(info.path),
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
              run: () => props.onRemoveWorktree?.(info.path),
            },
          ]
        : []),
    ];
  };

  const worktreeItems = (s: WorktreeInfo): RailGroupMenuItem[] => [
    {
      id: 'new-session',
      label: t('projects.newSessionHere'),
      // git says a prunable worktree's folder is gone: nothing to start in
      can: !s.prunable && !isGoing(s.path),
      run: () => props.onNewSessionIn(s.path),
    },
    {
      id: 'open-editor',
      label: t('worktrees.menu.openInEditor'),
      can: !!props.onOpenInEditor && !s.prunable,
      run: () => props.onOpenInEditor?.(s.path),
    },
    {
      id: 'hide',
      label: t('projects.hide'),
      // the primary checkout is the project
      can: !s.primary,
      run: () =>
        props.onSetHidden([...new Set([...project.hiddenWorktrees, pathKey(s.path)])]),
    },
    ...sectionMoveItems(s),
    ...finishItems(s),
  ];

  if (none) return null;
  return (
    <div data-worktrees={project.id} data-open={props.open ? 'true' : undefined}>
      <div data-worktrees-line>
        <button
          type="button"
          data-worktrees-toggle={project.id}
          aria-expanded={props.open}
          aria-controls={listId}
          title={t('projects.worktreesHint')}
          onClick={props.onToggle}
        >
          <span aria-hidden data-worktrees-caret>
            {t('projects.caret')}
          </span>
          {t('projects.worktreesHeading', { count: worktrees.length })}
        </button>
        {!props.open && props.foldedNotes && <NotesBadge {...props.foldedNotes} />}
      </div>
      <div
        id={listId}
        ref={bodyRef}
        hidden={!props.open}
        role="group"
        aria-label={t('projects.worktreesOf', { name: project.name })}
        data-worktrees-body
      >
        {props.open &&
          worktrees.map((s) => {
            const name = worktreeName(t, s);
            const notes = props.notesOf(s);
            const dropEdge = sectionDropAt && pathKey(sectionDropAt.path) === pathKey(s.path) ? sectionDropAt.edge : null;
            const folder = !s.primary && s.branch && leaf(s.path) !== s.branch ? t('projects.folderSuffix', { folder: leaf(s.path) }) : '';
            const inIt = props.sessionsIn(s.path);
            const branch = (
              <span
                data-worktree-branch
                // for its room (pm-board.css): the branch has a least width, and
                // the folder after it has none
                data-name={name}
                data-whole={`${name}${folder}`}
                style={{ fontFamily: 'var(--font-mono)', flex: 1, minWidth: 0 }}
              >
                <span data-worktree-name>
                  {name}
                  {folder && <span style={{ color: 'var(--muted)' }}>{folder}</span>}
                </span>
              </span>
            );
            const numbers = <WorktreeNumbers stats={statsFor(s.path)} base={props.stats?.base ?? null} />;
            return (
              <div
                key={s.path}
                data-project-worktree={s.path}
                data-worktree-kind={s.primary ? 'primary' : 'linked'}
                data-dragging={plain && draggingSection === s.path ? 'true' : undefined}
                {...(canMoveSections ? sectionDropZone(s) : {})}
                // for the drop line, which sits in the gap between boxes
                style={canMoveSections ? { position: 'relative' } : undefined}
              >
                {dropEdge && (
                  <span
                    aria-hidden
                    data-worktree-drop-line={dropEdge}
                    style={plain ? undefined : {
                      position: 'absolute',
                      insetInline: 0,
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
                  draggable={canMoveSections}
                  {...(canMoveSections
                    ? {
                        onDragStart: (e: React.DragEvent<HTMLElement>) => {
                          // its own type: rows, projects and groups never read it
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
                  onContextMenu={(e) => props.openMenuAt(e, t('projects.worktreeMenuLabel', { name }), worktreeItems(s))}
                  title={s.path}
                >
                  <div data-worktree-line>
                    {look === 'tree' && <BranchGlyph />}
                    {branch}
                    {look === 'column' && <i aria-hidden data-look-rule />}
                    {!plain && numbers}
                    {/* One piece: what does not fit beside the name goes to the next
                        line together. In the boxes the numbers are not in it: they
                        may be on either line */}
                    <span data-worktree-end>
                      {plain && numbers}
                      {s.branch && props.pullRequests && (
                        <WorktreePrLabel
                          branch={s.branch}
                          pr={
                            Object.prototype.hasOwnProperty.call(props.pullRequests.branches, s.branch)
                              ? props.pullRequests.branches[s.branch]
                              : undefined
                          }
                          unpushed={statsFor(s.path)?.unpushed}
                          {...(props.onOpenPullRequest ? { onOpen: props.onOpenPullRequest } : {})}
                        />
                      )}
                      {s.primary && (
                        <span data-worktree-primary title={t('projects.primaryHint')} style={plain ? undefined : tagStyle(false)}>
                          {t('projects.primary')}
                        </span>
                      )}
                      {!s.primary && !made.has(pathKey(s.path)) && (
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
                          disabled={!!s.prunable || isGoing(s.path)}
                          onClick={() => props.onNewSessionIn(s.path)}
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
                          onClick={(e) => props.openMenuAt(e, t('projects.worktreeMenuLabel', { name }), worktreeItems(s))}
                          style={{ fontSize: 11 }}
                        >
                          {t('projects.moreIcon')}
                        </button>
                      </span>
                    </span>
                  </div>
                  {notes && (
                    // a line of its own (issue 2175): on the branch's, a narrow list
                    // has no room left for the ⊕ and ⋯. A press on it is for the
                    // button: it does not drag the box
                    <div
                      data-worktree-notes-line
                      draggable={canMoveSections}
                      onDragStart={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                    >
                      <NotesBadge {...notes} />
                    </div>
                  )}
                </div>
                <div data-worktree-rows>
                  {isGoing(s.path) ? (
                    <div data-worktree-removing data-worktree-says style={plain ? plainWorktreeLine : worktreeLine}>
                      {t('projects.removing')}
                    </div>
                  ) : s.halfRemoved ? (
                    // what it is, and the one thing that works on it (issue 2184)
                    <div data-worktree-half data-worktree-says style={plain ? plainWorktreeLine : worktreeLine}>
                      {t('projects.halfRemoved')}
                    </div>
                  ) : inIt.length > 0 ? (
                    <div
                      data-worktree-sessions={inIt.length}
                      data-worktree-says
                      title={inIt.map((x) => x.title).join('\n')}
                      style={plain ? plainWorktreeLine : worktreeLine}
                    >
                      {t('projects.worktreeSessions', { count: inIt.length, name: inIt[0].title })}
                    </div>
                  ) : (
                    <EmptyLine
                      known={{
                        maker: ((): { cardId: string; name: string; at: number } | null => {
                          const m = makerOf(s, project.worktrees ?? [], claimCards, pathKey(project.commonDir));
                          const title = m ? props.sessionOf?.(m.cardId)?.title : undefined;
                          return m && title !== undefined ? { ...m, name: title } : null;
                        })(),
                        lastTouched: statsFor(s.path)?.lastTouched ?? null,
                        found: !s.primary && !made.has(pathKey(s.path)),
                      }}
                      {...(props.onGoToSession ? { onGoTo: props.onGoToSession } : {})}
                    />
                  )}
                </div>
              </div>
            );
          })}
      </div>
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
  known: Omit<Parameters<typeof emptyWorktreeLine>[0], 'now'>;
  onGoTo?: (cardId: string) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const ago = useAgoWords();
  const { plain } = useListLook();
  const { known } = props;
  // its own clock, so "4 min ago" moves on without redrawing the whole card
  const now = useMinuteNow(!!known.maker || typeof known.lastTouched === 'number');
  const line: EmptyWorktreeLine = emptyWorktreeLine({ ...known, now });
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
