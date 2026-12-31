// The board of a PM (issue 2144): what the items of its jobs are doing, one row or
// one card each. A project has one for each of its PMs (issue 2353), and each shows
// that PM's jobs and nothing of another's. ONE board for every job (issue 2255): the strip at the
// top has the jobs, each item says which one it came from, and a click on a job
// leaves only its items. A job goes to Finished jobs, under the items, when it
// has been reported. Read-only for the items: the PM moves them, and the user
// talks to a worker session by opening it, which is what a click does. What the
// user does decide here is whether this PM's work goes on.
//
// It is drawn whether or not the PM is running.
//
// Two drawings of ONE record. `shared/pm-board` decides the order, what needs
// the user and what each item counts as; the list and the columns only place
// it. The columns are the stages of the JOBS on it, never the template setting:
// "needs you" is a flag on an item, not a stage, so there is no column for it
// and the item stands first in its own.
//
// COST. The board reads one record and one "who is waiting" string. The live
// part, "Now", is a cell with its own subscription: a stream frame redraws at
// most that cell, and only when its words change.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { CLAUDE_AI_ID } from '../../../shared/ais';
import { answered } from '../../../shared/ipc/refusal';
import {
  AT_ONCE_MAX,
  AT_ONCE_MIN,
  BOARD_LAYOUTS,
  atOnceOf,
  currentJobs,
  projectAtOnce,
  roundOf,
  wentBack,
  type BoardLayout,
  type Job,
  type PmRecord,
} from '../../../shared/pm';
import { boardColumns, boardRows, jobStands, rowKey, type BoardRow, type WaitingOf } from '../../../shared/pm-board';
import { weekOf, type PlanLimitReport } from '../../../shared/plan-limit';
import { useAisInUse, useWeeksOnAis } from '../lib/pm-ai-week';
import type { PmAway } from '../extensibility/contributions';
import { aiLook, getAisState, subscribeAis } from '../lib/ais-store';
import { useActivity } from '../lib/live-activity';
import { boardLayoutKey, usePmRecord, usePmSettings, useWaiting } from '../lib/pm-records';
import { itemBranches, itemPr, prStateOf, useBoardProject, useItemPlace, type ItemPlace, type ItemPr } from '../lib/item-worktree';
import { nowOf, sessionOnItem } from '../lib/pm-now';
import { chipSaysStage, prLabel, stageAndRound, weekWords } from '../lib/pm-view';
import { asPlanLimitReport, resetWhen } from '../lib/plan-limit-view';
import { useMinuteNow } from '../lib/session-workers';
import { openSessionLink, sessionExited } from '../lib/session-link';
import { useStartedBy, useStartedCounts } from '../lib/started-sessions';
import { uiGet, uiSet } from '../lib/ui-state';
import { useShownStatus } from '../lib/use-shown-status';
import { sessionStore } from '../store/session-store';
import { useWorktreeFacts } from '../lib/worktree-facts';
import { pathKey, type WorktreeInfo } from '../../../shared/projects';
import type { RailProject, RailSession } from '../model/types';
import { AiIcon } from './AiIcon';
import { Fact, FilterBar, FinishedJobs, JobButtons, JobFacts, JobsStrip, jobLabel, LeftOpen, PausedLine } from './PmBoardJob';
import { StageChip } from './PmStageChip';
import { StatusMark } from './StatusMark';
import { WorkerAsks } from './WorkerAsks';
import { WorktreeRow } from './WorktreeRow';
import { revealed, useWish } from '../lib/board-reveal';
import '../theme/pm-board.css';

const subscribeStore = (l: () => void): (() => void) => sessionStore.subscribe(l);

/** The open card of a worker session, kept current; undefined once it is closed. */
function useCard(cardId: string | undefined): RailSession | undefined {
  return React.useSyncExternalStore(subscribeStore, () => sessionStore.getState().sessions.find((s) => s.id === cardId));
}

const openWeb = (url: string): void => {
  void window.switchboard?.files?.openExternal?.(url)?.catch(() => false);
};

/**
 * Brings the item that a count in the Sessions list stands for into view (issue
 * 2298), and marks it for a moment. `clear`: may that job's items be seen? If not
 * it ends the filter, and the next drawing has them.
 */
function useReveal(root: React.RefObject<HTMLElement | null>, pm: string, visible: boolean, clear: (jobId: string) => boolean): void {
  const wish = useWish(pm);
  const [lit, setLit] = React.useState<HTMLElement | null>(null);
  React.useEffect(() => {
    if (!wish || !visible || !clear(wish.jobId)) return;
    const row = [...(root.current?.querySelectorAll<HTMLElement>('[data-pm-row]') ?? [])].find(
      (r) => r.dataset.pmRow === wish.itemId && r.dataset.pmRowJob === wish.jobId
    );
    if (!row) return;
    row.scrollIntoView?.({ block: 'center' });
    row.querySelector<HTMLElement>('[data-pm-open]')?.focus({ preventScroll: true });
    setLit(row);
    revealed(wish);
  });
  React.useEffect(() => {
    if (!lit) return;
    lit.dataset.revealed = 'true';
    const done = setTimeout(() => setLit(null), REVEALED_MS);
    return () => {
      clearTimeout(done);
      delete lit.dataset.revealed;
    };
  }, [lit]);
}
const REVEALED_MS = 1_800;

export function PmBoard(props: {
  cardId: string;
  title?: string;
  /** is its card on screen? */
  visible?: boolean;
  /** for the diff in a worker session's request; absent = the plain panes */
  colorScheme?: 'light' | 'dark';
  /** its PM is not running: the board says so, with the way to it */
  away?: PmAway;
}): React.JSX.Element {
  const { t } = useTranslation();
  const record = usePmRecord(props.cardId);
  const settings = usePmSettings();
  const waiting = useWaiting();
  const [picked, setPicked] = React.useState<BoardLayout | undefined>(() => {
    const kept = uiGet<unknown>(boardLayoutKey(props.cardId), undefined);
    return BOARD_LAYOUTS.find((l) => l === kept);
  });
  // what a click could not do, said where the click was made
  const [said, setSaid] = React.useState('');
  const layout = picked ?? settings.boardLayout;
  const jobs = currentJobs(record);
  const project = useBoardProject(props.cardId, (jobs[0] ?? record?.past[0])?.project?.id);
  const now = useMinuteNow(true);
  /** the job whose items alone are shown. It ends with the job's time on the board */
  const [only, setOnly] = React.useState<string | null>(null);
  // one job is all there is to see: nothing to leave out
  const one = jobs.length > 1 ? jobs.find((j) => j.id === only) : undefined;
  const shown = one ? [one] : jobs;
  const hidden = one ? jobs.filter((j) => j !== one) : [];
  React.useEffect(() => {
    if (only !== null && !one) setOnly(null);
  }, [only, one]);
  /** the item in whose row the user is answering, whichever job it is of */
  const [inside, setInside] = React.useState<string | null>(null);
  const pick = (jobId: string | null): void => {
    setOnly(jobId);
    // the row the user was in may be out of sight now, and must not hold the others back
    setInside(null);
  };
  const root = React.useRef<HTMLElement>(null);
  const showAll = (): void => {
    // the button that was pressed goes away with the filter: on to that job in the strip
    root.current?.querySelector<HTMLElement>('[data-pm-job-pick][aria-pressed="true"]')?.focus();
    pick(null);
  };
  useReveal(root, props.cardId, props.visible ?? true, (jobId) => {
    if (!one || one.id === jobId) return true;
    pick(null);
    return false;
  });
  const asks = { pmCardId: props.cardId, visible: props.visible ?? true, colorScheme: props.colorScheme };

  const open = (row: BoardRow): void => {
    // the session that is asking, when that is why the item needs the user
    const asking = row.move?.tone === 'needs' ? row.move.cardId : undefined;
    const on = [asking, sessionOnItem(row)?.cardId, row.worker?.cardId].filter((c): c is string => c !== undefined);
    if (on.some((cardId) => openSessionLink(cardId, 'pm-board'))) return setSaid('');
    setSaid(t(on.length === 0 ? 'pmBoard.openNone' : 'pmBoard.openClosed', { item: row.item.id }));
  };

  return (
    <section ref={root} className="pmb" data-pm-board={props.cardId} data-layout={layout} aria-label={t('pmBoard.label', { name: props.title ?? '' })}>
      {props.away && (
        <div className="pmb-filter pmb-away" data-pm-away={props.away.why}>
          <span>{t(`pmBoard.away.${props.away.why}`)}</span>
          <button type="button" data-pm-away-go onClick={props.away.run}>
            {props.away.label}
          </button>
        </div>
      )}
      {record && (
        <>
          <Head
            record={record}
            layout={layout}
            onSaid={setSaid}
            onLayout={(l) => {
              setPicked(l);
              uiSet(boardLayoutKey(props.cardId), l);
            }}
          />
          <p role="status" className="pmb-said" data-pm-said>
            {said}
          </p>
          <JobsStrip jobs={jobs} waiting={waiting} only={one?.id} onOnly={pick} />
        </>
      )}
      {jobs.length === 0 ? (
        <p className="pmb-empty" data-pm-empty="no-job">
          {t(record?.past.length ? 'pmBoard.allFinished' : 'pmBoard.noJob')}
        </p>
      ) : (
        <>
          <FilterBar job={one} moves={hidden.map((j) => jobStands(j, waiting))} onAll={showAll} />
          {shown.length === 1 && <JobFacts job={shown[0]} />}
          {/* a column can be too narrow to read a request in. Of every job: a filter hides no request */}
          {layout === 'columns' && jobs.some((j) => j.items.length > 0) && <WorkerAsks {...asks} place="columns" />}
          {shown.every((j) => j.items.length === 0) ? (
            <p className="pmb-empty" data-pm-empty="no-items">
              {t(shown.every((j) => j.state === 'finished') ? 'pmBoard.finished.empty' : 'pmBoard.noItems')}
            </p>
          ) : layout === 'columns' ? (
            <Columns project={project} jobs={shown} waiting={waiting} onOpen={open} labels />
          ) : (
            <List project={project} jobs={shown} waiting={waiting} onOpen={open} labels asks={{ ...asks, inside, setInside }} />
          )}
          <LeftOpen jobs={shown} />
        </>
      )}
      <FinishedJobs past={record?.past ?? []} waiting={waiting} now={now}>
        {(past) => <List project={project} jobs={[past]} waiting={waiting} onOpen={open} />}
      </FinishedJobs>
    </section>
  );
}

// ── the header ──────────────────────────────────────────────────────────────

/** What goes for every job of this PM: Pause and Stop, how many at once, and the plan's week. */
function Head(props: {
  record: PmRecord;
  layout: BoardLayout;
  onLayout: (l: BoardLayout) => void;
  onSaid: (words: string) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { record } = props;
  const now = useMinuteNow(true);
  const week = weekWords(t, weekOf(usePlanReports(), now), now);
  // the weeks that can pause this work: those of the AIs in use on the board (issue 2345)
  const inUse = useAisInUse(record);
  const others = useWeeksOnAis(inUse, now);
  const ais = React.useSyncExternalStore(subscribeAis, getAisState);
  const weekOn = (id: string): string => t('pmBoard.week.of', { ai: aiLook(ais, id, '').name });
  return (
    <header className="pmb-head">
      <div className="pmb-job-line">
        <dl className="pmb-facts">
          <Fact name={t('pmBoard.atOnce.label')} fact="at-once" hint={t('pmBoard.atOnce.hint')}>
            <AtOnce record={record} />
          </Fact>
          {inUse.includes(CLAUDE_AI_ID) && (
            <Fact name={others.length > 0 ? weekOn(CLAUDE_AI_ID) : t('pmBoard.week.label')} fact="week" hint={week.hint}>
              {week.text}
            </Fact>
          )}
          {others.map((o) => (
            <Fact key={o.id} name={weekOn(o.id)} fact={`week-${o.id}`} hint={o.hint}>
              {o.text}
            </Fact>
          ))}
        </dl>
        <JobButtons record={record} onSaid={props.onSaid} />
        <div role="group" aria-label={t('pmBoard.layout.label')} className="pmb-switch">
          {BOARD_LAYOUTS.map((l) => (
            <button key={l} type="button" data-board-layout={l} aria-pressed={props.layout === l} onClick={() => props.onLayout(l)}>
              {t(`pmBoard.layout.${l}`)}
            </button>
          ))}
        </div>
      </div>
      <PausedLine record={record} now={now} />
    </header>
  );
}

/** "3 of [5]": how many worker sessions of this PM are running, and how many may be. */
function AtOnce(props: { record: PmRecord }): React.JSX.Element {
  const { t } = useTranslation();
  const { cardId } = props.record;
  const running = useStartedCounts(cardId).open;
  const held = projectAtOnce(props.record, usePmSettings());
  const [draft, setDraft] = React.useState<string | null>(null);
  const commit = (raw: string): void => {
    setDraft(null);
    const n = raw.trim() === '' ? undefined : atOnceOf(Number(raw));
    // main's push brings the number back; a refusal leaves the one it holds
    if (n !== undefined && n !== held) void window.switchboard?.pm?.setAtOnce?.(cardId, n)?.catch(() => undefined);
  };
  return (
    <>
      <span data-pm-running>{t('pmBoard.atOnce.running', { n: running })}</span>{' '}
      <input
        type="number"
        data-pm-at-once
        aria-label={t('pmBoard.atOnce.input')}
        min={AT_ONCE_MIN}
        max={AT_ONCE_MAX}
        value={draft ?? String(held)}
        onChange={(e) => {
          setDraft(e.target.value);
          // the little arrows and the arrow keys are whole choices; typing is not one yet
          if (!(e.nativeEvent as InputEvent).inputType) commit(e.target.value);
        }}
        onBlur={(e) => draft !== null && commit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit(e.currentTarget.value);
          if (e.key === 'Escape') setDraft(null);
        }}
      />
    </>
  );
}

/** What each session last said about the plan's limits: the reading the card's own limit line uses. */
function usePlanReports(): PlanLimitReport[] {
  const [by, setBy] = React.useState<ReadonlyMap<string, PlanLimitReport>>(new Map());
  React.useEffect(() => {
    let alive = true;
    const api = window.switchboard?.sessions;
    const hold = (liveId: string, raw: unknown, pulled: boolean): void => {
      const r = asPlanLimitReport(raw);
      if (!alive || !r) return;
      // a push that landed first is newer than the pull
      setBy((prev) => (pulled && prev.has(liveId) ? prev : new Map(prev).set(liveId, r)));
    };
    const off = api?.onPlanLimit?.((m) => hold(m.sessionId, m.report, false));
    for (const s of sessionStore.getState().sessions) {
      if (!s.liveId) continue;
      const liveId = s.liveId;
      void api?.currentPlanLimit?.(liveId)?.then(
        (raw) => hold(liveId, answered(raw), true),
        () => undefined
      );
    }
    return () => {
      alive = false;
      off?.();
    };
  }, []);
  return React.useMemo(() => [...by.values()], [by]);
}

// ── the two layouts ─────────────────────────────────────────────────────────

interface LayoutProps {
  /** whose worktrees the items are worked on in */
  project: RailProject | undefined;
  jobs: readonly Job[];
  waiting: WaitingOf;
  onOpen: (row: BoardRow) => void;
  /** each item says which job it came from; not where they all stand under the job's own name */
  labels?: boolean;
}

const LIST_HEADS = ['item', 'stage', 'worker', 'now', 'pr'] as const;

/**
 * The rows, in the order they had for as long as `hold`: the user is answering
 * in one of them, and another item that needs him must not push it away.
 */
function useHeldOrder(rows: BoardRow[], hold: boolean): BoardRow[] {
  const was = React.useRef<string[]>([]);
  const place = (r: BoardRow): number => {
    const at = was.current.indexOf(rowKey(r));
    return at < 0 ? was.current.length : at;
  };
  const out = hold ? [...rows].sort((a, b) => place(a) - place(b)) : rows;
  React.useEffect(() => {
    was.current = out.map(rowKey);
  });
  return out;
}

interface RowAsks {
  pmCardId: string;
  visible: boolean;
  colorScheme?: 'light' | 'dark';
  inside: string | null;
  setInside: React.Dispatch<React.SetStateAction<string | null>>;
}

/** `asks`: jobs on the board, whose worker sessions can be answered in their item's row. */
function List(props: LayoutProps & { asks?: RowAsks }): React.JSX.Element {
  const { t } = useTranslation();
  const { inside, setInside, ...asks } = props.asks ?? { inside: null, setInside: () => undefined, pmCardId: '', visible: false };
  const rows = useHeldOrder(boardRows(props.jobs, props.waiting), inside !== null);
  return (
    // roles, not a <table>: a narrow card stacks the cells, and a table drawn
    // as a grid stops being one to a screen reader
    <div role="table" aria-label={t('pmBoard.layout.list')} className="pmb-list" data-pm-list>
      <div role="row" className="pmb-row pmb-heads">
        {LIST_HEADS.map((h) => (
          <span key={h} role="columnheader">
            {t(`pmBoard.head.${h}`)}
          </span>
        ))}
      </div>
      {rows.map((row) => (
        <ListRow
          key={rowKey(row)}
          row={row}
          project={props.project}
          onOpen={props.onOpen}
          labels={props.labels}
          asks={
            props.asks && (
              <WorkerAsks
                {...asks}
                place="row"
                itemId={row.item.id}
                wait={inside !== null && inside !== row.item.id}
                onInside={(yes) => setInside((was) => (yes ? row.item.id : was === row.item.id ? null : was))}
              />
            )
          }
        />
      ))}
    </div>
  );
}

function ListRow(props: {
  row: BoardRow;
  project: RailProject | undefined;
  onOpen: (row: BoardRow) => void;
  labels?: boolean;
  asks?: React.ReactNode;
}): React.JSX.Element {
  const { row } = props;
  const place = useWhere(row, props.project);
  return (
    <div
      role="row"
      className="pmb-row pmb-item"
      data-pm-row={row.item.id}
      data-pm-row-job={row.job.id}
      data-tone={row.tone}
      data-needs-you={row.move?.tone === 'needs' ? 'true' : undefined}
      data-call={row.move?.tone}
      onClick={() => props.onOpen(row)}
    >
      <div role="cell" className="pmb-cell-item">
        <Title row={row} onOpen={props.onOpen} />
        <Sub row={row} label={props.labels} where={place} />
      </div>
      <div role="cell" className="pmb-cell-stage">
        <StageChip row={row} />
        <StageStrip row={row} stages={row.job.template.stages} />
      </div>
      <div role="cell" className="pmb-cell-worker">
        <Who row={row} />
      </div>
      <div role="cell" className="pmb-cell-now">
        <Now row={row} />
      </div>
      <div role="cell" className="pmb-cell-pr">
        <BranchAndPr where={place} />
      </div>
      {place.open && (
        <div role="cell" className="pmb-cell-details">
          <Details row={row} project={props.project} where={place} />
        </div>
      )}
      {props.asks && (
        <div role="cell" className="pmb-cell-asks">
          {props.asks}
        </div>
      )}
    </div>
  );
}

function Columns(props: LayoutProps): React.JSX.Element {
  const cols = boardColumns(props.jobs, props.waiting);
  return (
    <div className="pmb-cols" data-pm-columns>
      {cols.map((c) => (
        <section key={c.stage} className="pmb-col" data-pm-column={c.stage} aria-label={c.stage}>
          <h3 data-tone={c.tone}>
            <span>{c.stage}</span>
            <span data-pm-column-count>{c.rows.length}</span>
          </h3>
          {c.rows.map((row) => (
            <ColumnCard key={rowKey(row)} row={row} project={props.project} onOpen={props.onOpen} labels={props.labels} />
          ))}
        </section>
      ))}
    </div>
  );
}

function ColumnCard(props: {
  row: BoardRow;
  project: RailProject | undefined;
  onOpen: (row: BoardRow) => void;
  labels?: boolean;
}): React.JSX.Element {
  const { row } = props;
  const place = useWhere(row, props.project);
  return (
    <div
      className="pmb-card pmb-item"
      data-pm-row={row.item.id}
      data-pm-row-job={row.job.id}
      data-tone={row.tone}
      data-needs-you={row.move?.tone === 'needs' ? 'true' : undefined}
      data-call={row.move?.tone}
      onClick={() => props.onOpen(row)}
    >
      <Title row={row} onOpen={props.onOpen} />
      <Sub row={row} label={props.labels} where={place} />
      <BranchAndPr where={place} worded />
      {/* the column says the stage; only what it does not say needs a chip, and that it went back is such a thing */}
      {(!chipSaysStage(row) || wentBack(row.item)) && <StageChip row={row} />}
      {!chipSaysStage(row) && roundOf(row.item) > 1 && <StageAt row={row} />}
      <div className="pmb-card-now">
        <Now row={row} />
      </div>
      {sessionOnItem(row) && <Who row={row} />}
      {place.open && <Details row={row} project={props.project} where={place} />}
    </div>
  );
}

// ── the pieces both are made of ─────────────────────────────────────────────

function Title(props: { row: BoardRow; onOpen: (row: BoardRow) => void }): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className="pmb-title"
      data-pm-open={props.row.item.id}
      title={t('pmBoard.openHint', { title: props.row.item.title })}
      onClick={(e) => {
        // the row opens it too, for the mouse; once is enough
        e.stopPropagation();
        props.onOpen(props.row);
      }}
    >
      {props.row.item.title}
    </button>
  );
}

function WebLink(props: { url: string; className?: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <button
      type="button"
      className={`pmb-link${props.className ? ` ${props.className}` : ''}`}
      title={props.url}
      data-pm-link={props.url}
      onClick={(e) => {
        e.stopPropagation();
        openWeb(props.url);
      }}
    >
      {props.children}
    </button>
  );
}

function Sub(props: { row: BoardRow; label?: boolean; where: Where }): React.JSX.Element {
  const { t } = useTranslation();
  const { id, link } = props.row.item;
  // a job from before they had numbers has none, and was alone on its board
  const label = props.label ? jobLabel(t, props.row.job) : undefined;
  return (
    <div className="pmb-sub">
      {label && (
        <span className="pmb-job-no" data-pm-item-job={props.row.job.id} title={props.row.job.text}>
          {label}
        </span>
      )}
      {link ? <WebLink url={link}>{id}</WebLink> : <span>{id}</span>}
      {/* with nobody started on it there is nothing to say yet */}
      {props.where.place.at !== 'none' && (
        <button
          type="button"
          className="pmb-details-button"
          data-pm-details={id}
          aria-expanded={props.where.open}
          aria-controls={props.where.open ? props.where.id : undefined}
          title={t('pmBoard.details.hint')}
          onClick={(e) => {
            // the row opens its worker session
            e.stopPropagation();
            props.where.toggle();
          }}
        >
          {t('pmBoard.details.label')}
        </button>
      )}
    </div>
  );
}

// ── where an item is worked on (issue 2257) ─────────────────────────────────

/** What a row says about its item's branch, pull request and worktree, and whether its details are open. */
interface Where {
  place: ItemPlace;
  info: WorktreeInfo | undefined;
  /** the branch, when what stands in the worktree is this item's */
  branch: string | undefined;
  pr: ItemPr;
  open: boolean;
  toggle: () => void;
  /** of the details, for the button that opens them */
  id: string;
}

function useWhere(row: BoardRow, project: RailProject | undefined): Where {
  const [open, setOpen] = React.useState(false);
  const id = React.useId();
  const place = useItemPlace(row.item, project);
  const { prs } = useWorktreeFacts();
  const info = place.at === 'worktree' ? project?.worktrees?.find((w) => pathKey(w.path) === pathKey(place.path)) : undefined;
  const its = place.at === 'worktree' && place.sure ? info : undefined;
  return {
    place,
    info,
    branch: its?.branch ?? undefined,
    pr: itemPr(row.item, its, project && prs.get(project.id)),
    open: open && place.at !== 'none',
    toggle: () => setOpen((was) => !was),
    id,
  };
}

/** `worded`: in a column nothing over it says that a number is a pull request's. */
function BranchAndPr(props: { where: Where; worded?: boolean }): React.JSX.Element | null {
  const { t } = useTranslation();
  const { branch, pr } = props.where;
  const state = pr.pr === undefined ? undefined : prStateOf(pr.pr);
  if (!branch && !pr.url && !state) return null;
  const label = pr.url && prLabel(t, pr.url);
  return (
    <div className="pmb-place">
      {branch && (
        <span className="pmb-branch" data-pm-branch title={branch}>
          {branch}
        </span>
      )}
      {(label || state) && (
        <span className="pmb-pr-line">
          {pr.url && label && (
            <WebLink url={pr.url} className="pmb-pr">
              {props.worded && label.startsWith('#') ? t('pmBoard.prNumber', { number: label }) : label}
            </WebLink>
          )}
          {state && (
            <span data-pm-pr-state={state} title={t(`pmBoard.prState.${state}Hint`)}>
              {t(`pmBoard.prState.${state}`)}
            </span>
          )}
        </span>
      )}
    </div>
  );
}

/** The item's worktree, with what can be done with it. */
function Details(props: { row: BoardRow; project: RailProject | undefined; where: Where }): React.JSX.Element {
  const { t } = useTranslation();
  const { place, info, id, pr } = props.where;
  const { base, into, landed } = itemBranches(props.row.item, pr.pr);
  return (
    <div
      id={id}
      role="group"
      aria-label={t('pmBoard.details.of', { item: props.row.item.id })}
      className="pmb-details"
      data-pm-details-of={props.row.item.id}
      // reading, copying and pressing in here is not "open its worker session"
      onClick={(e) => e.stopPropagation()}
    >
      {(base || into) && (
        <>
          <h4>{t('pmBoard.details.branch')}</h4>
          {base && <p data-pm-details-from={base}>{t('pmBoard.details.startedFrom', { base })}</p>}
          {into && <p data-pm-details-into={into}>{t(landed ? 'pmBoard.details.wentInto' : 'pmBoard.details.goesInto', { into })}</p>}
        </>
      )}
      <h4>{t('pmBoard.details.worktree')}</h4>
      {props.project && info ? (
        <WorktreeRow project={props.project} info={info} />
      ) : (
        <p data-pm-details-worktree={place.at}>
          {place.at === 'gone'
            ? t('pmBoard.details.gone', { folder: place.folder })
            : t(place.at === 'unknown' ? 'pmBoard.details.unknown' : 'projects.unreadable')}
        </p>
      )}
    </div>
  );
}

/** "at PR · round 2", under a chip that says something other than the stage. */
function StageAt(props: { row: BoardRow }): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <span className="pmb-at" data-pm-at>
      {t('pmBoard.at', { stage: stageAndRound(t, props.row.item) })}
    </span>
  );
}

/** How far through the stages it is; and which one, in words, when the chip says something else. */
function StageStrip(props: { row: BoardRow; stages: readonly string[] }): React.JSX.Element {
  const { t } = useTranslation();
  const { stageIndex, item } = props.row;
  const at = t('pmBoard.stageAt', { stage: item.stage, n: stageIndex + 1, total: props.stages.length });
  return (
    <>
      <span role="img" aria-label={at} title={at} className="pmb-strip" data-tone={props.row.tone}>
        {props.stages.map((s, i) => (
          <i key={s} data-on={i <= stageIndex ? 'true' : undefined} />
        ))}
      </span>
      {!chipSaysStage(props.row) && <StageAt row={props.row} />}
    </>
  );
}

/** Which AI the session on an item is on (issue 2344): its icon, and its name for whoever does not see that. */
function OnAi(props: { ai: string }): React.JSX.Element {
  const { t } = useTranslation();
  const look = aiLook(React.useSyncExternalStore(subscribeAis, getAisState), props.ai, '');
  const label = t('pmBoard.onAi', { ai: look.name });
  return (
    <span role="img" aria-label={label} title={label} className="pmb-ai" data-pm-ai={props.ai}>
      <AiIcon look={look} size={12} />
    </span>
  );
}

/** The session the item is with, on which AI, how that session is, and whether the user is the one in it. */
function Who(props: { row: BoardRow }): React.JSX.Element | null {
  const { t } = useTranslation();
  const on = sessionOnItem(props.row);
  const card = useCard(on?.cardId);
  const status = useShownStatus(on?.cardId, card?.status);
  const reported = useStartedBy(on?.cardId)?.reported;
  if (!on) return null;
  // its card knows first, when the user has moved it; the job's record outlives the card
  const ai = <OnAi ai={card?.providerId ?? on.ai ?? CLAUDE_AI_ID} />;
  if (!card) {
    return (
      <span className="pmb-who" data-pm-who="closed" title={t('pmBoard.closedHint', { name: on.name })}>
        {ai}
        {t('pmBoard.closed')}
      </span>
    );
  }
  // `read_job`'s own rule: nobody is in a session that is gone, and one that has
  // reported may never report again, so "until it reports" would be for ever
  const yours =
    !props.row.item.ending && !reported && !sessionExited(card) && props.row.item.sessions.some((s) => s.cardId === on.cardId && s.youAt);
  return (
    <>
      <span className="pmb-who" data-pm-who={on.cardId}>
        <StatusMark status={status} call={props.row.move?.tone === 'needs' ? 'needs' : undefined} />
        {ai}
        <span className="pmb-who-name" title={card.title}>
          {props.row.reviewer ? t('pmBoard.reviewer', { name: card.title }) : card.title}
        </span>
      </span>
      {yours && (
        <span className="pmb-yours" data-pm-yours title={t('pmBoard.yoursHint')}>
          {t('pmBoard.yours')}
        </span>
      )}
    </>
  );
}

/**
 * What is happening on the item this moment. The one part of the board that
 * moves with a session's stream, so it subscribes for itself.
 */
function Now(props: { row: BoardRow }): React.JSX.Element {
  const { t } = useTranslation();
  const on = sessionOnItem(props.row);
  const card = useCard(on?.cardId);
  const status = useShownStatus(on?.cardId, card?.status);
  const reported = useStartedBy(on?.cardId)?.reported;
  // watched for as long as its item is open, not only while it works: starting
  // over each turn would read its whole conversation again each turn
  const activity = useActivity(props.row.item.ending ? undefined : card?.liveId);
  const line = nowOf(
    props.row,
    on && {
      open: card !== undefined,
      running: card !== undefined && !sessionExited(card),
      ...(status ? { status } : {}),
      ...(reported ? { reported } : {}),
      ...(activity ? { activity } : {}),
    }
  );
  const text = t(`pmBoard.now.${line.key}`, {
    what: line.what ?? '',
    when: line.at ? resetWhen(Date.parse(line.at), Date.now()) : '',
  });
  return (
    <span className="pmb-now" data-pm-now={line.key} title={text}>
      {text}
    </span>
  );
}
