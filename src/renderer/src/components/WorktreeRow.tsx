// One worktree of a project: its branch, how it stands, and what can be done with
// it (issue 2257). In the Manage worktrees window, and in the details of the item that is
// worked on in it. The Sessions list has none.
import { pmsOf } from '../../../shared/project-pms';
import React from 'react';
import { createPortal } from 'react-dom';
import { Trans, useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { RailProject, RailSession } from '../model/types';
import {
  baseBranchName,
  isPullRequestUrl,
  pathKey,
  type ProjectStats,
  type PullRequestInfo,
  type WorktreeInfo,
} from '../../../shared/projects';
import { emptyWorktreeLine, makerOf, type Ago, type CardClaims, type EmptyWorktreeLine } from '../../../shared/worktree-maker';
import { prStateOf } from '../lib/item-worktree';
import { localDate } from '../lib/git-log-dto';
import { useMinuteNow } from '../lib/session-workers';
import { useWorktreeClaims } from '../lib/worktree-claims';
import { useWorktreeFacts, worktreeActions, type WorktreeFacts } from '../lib/worktree-facts';
import { sessionsInWorktree } from '../lib/worktree-finish';
import { sessionStore } from '../store/session-store';
import { refusalWords } from './FinishWorktreeDialogs';
import { RailGroupMenu, type RailGroupMenuItem } from './RailGroupMenu';
import '../theme/worktrees.css';

/** "C:/Projects/sb-wt-1" → "sb-wt-1" */
function leaf(p: string): string {
  return p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p;
}

/** A worktree by its branch; a detached one by its folder (issue 1884). */
export function worktreeName(t: (key: string, vars?: Record<string, unknown>) => string, info: WorktreeInfo): string {
  return info.branch ?? t('projects.detachedIn', { folder: leaf(info.path), head: (info.head ?? '').slice(0, 7) });
}

/** The app's own steps ask their questions in the main window, which can be behind the one that was clicked in. */
const inMainWindow = (from: Document, run: () => void) => (): void => {
  if (from !== document) {
    window.focus();
    void window.switchboard?.raiseMain?.()?.catch?.(() => undefined);
  }
  run();
};

/** Everything that can be done with one worktree: the same in both places. */
export function worktreeItems(
  t: TFunction,
  project: RailProject,
  info: WorktreeInfo,
  facts: WorktreeFacts,
  from: Document
): RailGroupMenuItem[] {
  const does = worktreeActions();
  const stats = facts.stats.get(project.id);
  const going = facts.removing.has(pathKey(info.path));
  const onBranch = !!info.branch && !info.prunable && !going;
  const its = statsFor(stats, info.path);
  const behind = its?.behind;
  const noRemote = stats?.hasRemote === false;
  const base = its?.into ?? baseOf(project, stats);
  const main = (run: ((projectId: string, folder: string) => void) | undefined): (() => void) =>
    inMainWindow(from, () => run?.(project.id, info.path));
  return [
    ...(does.newSession
      ? [
          {
            id: 'new-session',
            label: t('projects.newSessionHere'),
            // git says a prunable worktree's folder is gone: nothing to start in
            can: !info.prunable && !going,
            run: inMainWindow(from, () => does.newSession?.(info.path)),
          },
        ]
      : []),
    {
      id: 'open-editor',
      label: t('worktrees.menu.openInEditor'),
      can: !!does.openInEditor && !info.prunable,
      run: () => does.openInEditor?.(project.id, info.path),
    },
    ...(does.setHidden && !project.hiddenWorktrees.includes(pathKey(info.path))
      ? [
          {
            id: 'hide',
            label: t('projects.hide'),
            // the primary checkout is the project
            can: !info.primary,
            run: () => does.setHidden?.(project.id, [...project.hiddenWorktrees, pathKey(info.path)]),
          },
        ]
      : []),
    ...(does.update
      ? [
          {
            id: 'update',
            divider: true,
            label: t('worktrees.finish.menu.update', { base }),
            ...(behind ? { hint: t('worktrees.finish.menu.behind', { n: behind }) } : {}),
            // the primary checkout is on main itself: nothing to update it from
            can: onBranch && !(info.primary && info.branch === base),
            run: main(does.update),
          },
        ]
      : []),
    ...(does.openPr && !noRemote
      ? [{ id: 'pr', label: t('worktrees.finish.menu.pr'), can: onBranch && !info.primary, run: main(does.openPr) }]
      : []),
    ...(does.mergeLocal && noRemote
      ? [
          {
            id: 'merge-local',
            label: t('worktrees.finish.menu.mergeLocal', { base }),
            hint: t('worktrees.finish.menu.mergeLocalHint'),
            can: onBranch && !info.primary && !its?.mergeBlocked,
            ...(its?.mergeBlocked ? { title: refusalWords(t, its.mergeBlocked, its.into) } : {}),
            run: main(does.mergeLocal),
          },
        ]
      : []),
    ...(does.remove && !info.primary
      ? [
          {
            id: 'remove-worktree',
            divider: true,
            danger: true,
            label: t('worktrees.finish.menu.remove'),
            can: !going,
            run: main(does.remove),
          },
        ]
      : []),
  ];
}

const statsFor = (stats: ProjectStats | undefined, folder: string): ProjectStats['worktrees'][number] | undefined =>
  stats?.worktrees.find((w) => pathKey(w.path) === pathKey(folder));

/** Before the numbers arrive: the project's own base (#1709), else main. */
function baseOf(project: RailProject, stats: ProjectStats | undefined): string {
  const ref = stats?.base ?? project.baseRef;
  return ref ? baseBranchName(ref) : 'main';
}

const subscribe = (l: () => void): (() => void) => sessionStore.subscribe(l);

export function WorktreeRow(props: { project: RailProject; info: WorktreeInfo }): React.JSX.Element {
  const { t } = useTranslation();
  const { project, info } = props;
  const facts = useWorktreeFacts();
  const sessions = React.useSyncExternalStore(subscribe, () => sessionStore.getState().sessions);
  const [menu, setMenu] = React.useState<{ x: number; y: number; from: HTMLElement } | null>(null);
  const stats = facts.stats.get(project.id);
  const branches = facts.prs.get(project.id)?.branches;
  const name = worktreeName(t, info);
  const going = facts.removing.has(pathKey(info.path));
  // a PM in the main folder says nothing about it; one that was put in a worktree is in there
  const pms = info.primary ? pmsOf(project) : [];
  const inIt = sessionsInWorktree(sessions, project.worktrees, info.path).filter((s) => !pms.includes(s.id));
  const openMenu = (e: React.MouseEvent<HTMLElement>, from: HTMLElement): void => {
    e.preventDefault();
    e.stopPropagation();
    const box = from.getBoundingClientRect();
    // opened from the keyboard it carries no pointer: beside the button
    const kb = e.clientX === 0 && e.clientY === 0;
    setMenu({ x: kb ? box.left : e.clientX, y: kb ? box.bottom : e.clientY, from });
  };
  const button = React.useRef<HTMLButtonElement | null>(null);

  return (
    <div
      className="wt-row"
      data-worktree={info.path}
      data-worktree-kind={info.primary ? 'primary' : 'linked'}
      onContextMenu={(e) => button.current && openMenu(e, button.current)}
    >
      <div className="wt-line">
        <span className="wt-branch" data-worktree-branch>
          {name}
        </span>
        <WorktreeNumbers stats={statsFor(stats, info.path)} base={statsFor(stats, info.path)?.into ?? stats?.base ?? null} />
        {info.branch && branches && (
          <WorktreePrLabel
            branch={info.branch}
            pr={Object.prototype.hasOwnProperty.call(branches, info.branch) ? branches[info.branch] : undefined}
            unpushed={statsFor(stats, info.path)?.unpushed}
          />
        )}
        <button
          ref={button}
          type="button"
          className="wt-menu"
          data-worktree-menu
          title={t('projects.worktreeMenuButton')}
          aria-label={t('projects.worktreeMenuLabel', { name })}
          aria-haspopup="menu"
          aria-expanded={menu !== null}
          onClick={(e) => openMenu(e, e.currentTarget)}
        >
          {t('projects.moreIcon')}
        </button>
      </div>
      <div className="wt-path" data-worktree-path>
        {info.path}
      </div>
      <div className="wt-says">
        {info.primary && <span data-worktree-primary>{t('projects.primary')}</span>}
        {/* the ones the app made are recorded on the project (#1506) */}
        {!info.primary && !(project.made ?? []).includes(pathKey(info.path)) && (
          <span data-worktree-found>{t('projects.found')}</span>
        )}
        {going ? (
          <span data-worktree-removing>{t('projects.removing')}</span>
        ) : info.halfRemoved ? (
          // what it is, and the one thing that works on it (issue 2184)
          <span data-worktree-half>{t('projects.halfRemoved')}</span>
        ) : inIt.length > 0 ? (
          <span data-worktree-sessions={inIt.length} title={inIt.map((x) => x.title).join('\n')}>
            {t('projects.worktreeSessions', { count: inIt.length, name: inIt[0].title })}
          </span>
        ) : (
          <NobodyIn project={project} info={info} sessions={sessions} lastTouched={statsFor(stats, info.path)?.lastTouched ?? null} />
        )}
      </div>
      {menu &&
        createPortal(
          // a click in it is not one on the item's row under it; Escape is not the window's
          <div
            className="wt-menu-layer"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key !== 'Escape') return;
              setMenu(null);
              menu.from.focus();
            }}
          >
            <RailGroupMenu
              x={menu.x}
              y={menu.y}
              label={t('projects.worktreeMenuLabel', { name })}
              // the keyboard goes back to the button first: what is chosen may open a
              // dialog, and that one gives it back to where it was
              items={worktreeItems(t, project, info, facts, menu.from.ownerDocument).map((item) => ({
                ...item,
                run: () => {
                  menu.from.focus();
                  item.run();
                },
              }))}
              testId="worktree-menu"
              onClose={() => setMenu(null)}
            />
          </div>,
          // over the dialog it is in; else out of the board, which is a layer of its own
          menu.from.closest('[data-testid="worktrees-dialog"]') ?? menu.from.ownerDocument.body
        )}
    </div>
  );
}

/** With no session in it: who made it (issue 1884), else how long since it was used. */
function NobodyIn(props: {
  project: RailProject;
  info: WorktreeInfo;
  sessions: readonly RailSession[];
  lastTouched: number | null;
}): React.JSX.Element {
  const { project, info, sessions } = props;
  const claims = useWorktreeClaims();
  const cards: CardClaims[] = [...claims].flatMap(([cardId, list]) => {
    const card = sessions.find((s) => s.id === cardId);
    return card ? [{ cardId, ...(card.repoKey ? { repoKey: card.repoKey } : {}), claims: list }] : [];
  });
  const m = makerOf(info, project.worktrees ?? [], cards, pathKey(project.commonDir));
  const title = m ? sessions.find((s) => s.id === m.cardId)?.title : undefined;
  return <EmptyLine known={{ maker: m && title !== undefined ? { ...m, name: title } : null, lastTouched: props.lastTouched }} />;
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
 * What an empty worktree says (issue 1884): who made it, else how long
 * since it was used, else the old words. Read-only: the one thing to click is
 * the maker's name, which goes to that session.
 */
function EmptyLine(props: { known: Omit<Parameters<typeof emptyWorktreeLine>[0], 'now'> }): React.JSX.Element {
  const { t } = useTranslation();
  const ago = useAgoWords();
  const { known } = props;
  // its own clock, so "4 min ago" moves on without redrawing the whole card
  const now = useMinuteNow(!!known.maker || typeof known.lastTouched === 'number');
  const line: EmptyWorktreeLine = emptyWorktreeLine({ ...known, now });
  return (
    <span data-worktree-empty={line.kind}>
      {line.kind === 'maker' ? (
        // ONE sentence for a translator to reorder (issue 1901): "Made by
        // <maker/>, {when}", the name its own component. Self-closing, so the
        // name is never parsed as markup (a name can hold a `<`).
        <Trans
          i18nKey="projects.maker.madeBy"
          values={{ when: ago(line.when) }}
          components={{
            maker: (
              <button
                type="button"
                className="wt-maker"
                data-worktree-maker={line.cardId}
                title={t('projects.maker.goTo', { name: line.name })}
                onClick={(e) => {
                  e.stopPropagation();
                  worktreeActions().goToSession?.(line.cardId);
                }}
              >
                {line.name}
              </button>
            ),
          }}
        />
      ) : line.kind === 'idle' ? (
        t('projects.maker.idle', { when: ago(line.when) })
      ) : (
        t('projects.emptyWorktree')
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
      className="wt-numbers"
    >
      {ab && <span data-worktree-ahead-behind>{t('worktrees.finish.stats.aheadBehind', { ahead: s.ahead ?? 0, behind: s.behind ?? 0 })}</span>}
      {lines && <span data-worktree-lines>{t('worktrees.finish.stats.lines', { added: s.added ?? 0, removed: s.removed ?? 0 })}</span>}
    </span>
  );
}

/**
 * The quiet pull-request label of a worktree (issue 1667): `no PR`,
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
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const { pr } = props;
  if (pr === undefined) return null;
  const state = prStateOf(pr);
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
        <span data-worktree-pr-unpushed aria-hidden>
          {t('worktrees.finish.prLabel.unpushedMark')}
        </span>
      )}
    </>
  );
  const url = pr && isPullRequestUrl(pr.url) ? pr.url : null;
  if (!url) {
    return (
      <span className="wt-pr" data-worktree-pr={state} title={hint}>
        {words}
      </span>
    );
  }
  return (
    <button
      type="button"
      className="wt-pr"
      data-worktree-pr={state}
      title={hint}
      aria-label={hintLines.join(' ')}
      onClick={(e) => {
        // the item's row opens its session on a click; this only opens the PR
        e.stopPropagation();
        void window.switchboard?.files?.openExternal?.(url)?.catch(() => false);
      }}
    >
      {words}
    </button>
  );
}
