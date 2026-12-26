// The board (issue 2144): what the items of a project's jobs are doing, one row
// or one card each, under the job they belong to (issue 2254: several can be
// open). Read-only for the items: the PM moves them, and the user talks to a
// worker session by opening it, which is what a click does. What the user does
// decide here is whether the work goes on, for the whole project (`PmBoardJob`).
//
// Two drawings of ONE record. `shared/pm-board` decides the order, what needs
// the user and what each item counts as; the list and the columns only place
// it. The columns are the JOB'S stages, never the template setting: "needs
// you" is a flag on an item, not a stage, so there is no column for it and the
// item stands first in its own.
//
// COST. The board reads one record and one "who is waiting" string. The live
// part, "Now", is a cell with its own subscription: a stream frame redraws at
// most that cell, and only when its words change.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { answered } from '../../../shared/ipc/refusal';
import {
  AT_ONCE_MAX,
  AT_ONCE_MIN,
  BOARD_LAYOUTS,
  atOnceOf,
  currentJobs,
  effectivePolicy,
  projectAtOnce,
  roundOf,
  wentBack,
  type BoardLayout,
  type Job,
  type PmRecord,
} from '../../../shared/pm';
import { boardColumns, boardRows, type BoardRow, type WaitingOf } from '../../../shared/pm-board';
import { weekOf, type PlanLimitReport } from '../../../shared/plan-limit';
import { useActivity } from '../lib/live-activity';
import { boardLayoutKey, usePmRecord, usePmSettings, useWaiting } from '../lib/pm-records';
import { nowOf, sessionOnItem } from '../lib/pm-now';
import { chipSaysStage, prLabel, stageAndRound, weekWords } from '../lib/pm-view';
import { asPlanLimitReport, resetWhen } from '../lib/plan-limit-view';
import { useMinuteNow } from '../lib/session-workers';
import { openSessionLink, sessionExited } from '../lib/session-link';
import { useStartedBy, useStartedCounts } from '../lib/started-sessions';
import { uiGet, uiSet } from '../lib/ui-state';
import { useShownStatus } from '../lib/use-shown-status';
import { sessionStore } from '../store/session-store';
import type { RailSession } from '../model/types';
import { JobButtons, LeftOpen, PastJobs, PausedLine } from './PmBoardJob';
import { StageChip } from './PmStageChip';
import { StatusMark } from './StatusMark';
import { WorkerAsks } from './WorkerAsks';
import '../theme/pm-board.css';

const subscribeStore = (l: () => void): (() => void) => sessionStore.subscribe(l);

/** The open card of a worker session, kept current; undefined once it is closed. */
function useCard(cardId: string | undefined): RailSession | undefined {
  return React.useSyncExternalStore(subscribeStore, () => sessionStore.getState().sessions.find((s) => s.id === cardId));
}

const openWeb = (url: string): void => {
  void window.switchboard?.files?.openExternal?.(url)?.catch(() => false);
};

export function PmBoard(props: {
  cardId: string;
  title?: string;
  /** is its card on screen? */
  visible?: boolean;
  /** for the diff in a worker session's request; absent = the plain panes */
  colorScheme?: 'light' | 'dark';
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
  const now = useMinuteNow(true);
  /** the item in whose row the user is answering, whichever job it is of */
  const [inside, setInside] = React.useState<string | null>(null);
  const asks = { pmCardId: props.cardId, visible: props.visible ?? true, colorScheme: props.colorScheme };

  const open = (row: BoardRow): void => {
    // the session that is asking, when that is why the item needs the user
    const asking = row.needsYou && row.needsYou.why !== 'said' ? row.needsYou.cardId : undefined;
    const on = [asking, sessionOnItem(row)?.cardId, row.worker?.cardId].filter((c): c is string => c !== undefined);
    if (on.some((cardId) => openSessionLink(cardId, 'pm-board'))) return setSaid('');
    setSaid(t(on.length === 0 ? 'pmBoard.openNone' : 'pmBoard.openClosed', { item: row.item.id }));
  };

  return (
    <section className="pmb" data-pm-board={props.cardId} data-layout={layout} aria-label={t('pmBoard.label', { name: props.title ?? '' })}>
      {!record || jobs.length === 0 ? (
        <p className="pmb-empty" data-pm-empty="no-job">
          {t('pmBoard.noJob')}
        </p>
      ) : (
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
          {/* a column can be too narrow to read a request in */}
          {layout === 'columns' && jobs.some((j) => j.items.length > 0) && <WorkerAsks {...asks} place="columns" />}
          {jobs.map((job) => (
            <section key={job.id} className="pmb-one" data-pm-job={job.id} aria-label={job.text}>
              <JobHead job={job} />
              {job.items.length === 0 ? (
                <p className="pmb-empty" data-pm-empty="no-items">
                  {t(job.state === 'finished' ? 'pmBoard.past.empty' : 'pmBoard.noItems')}
                </p>
              ) : layout === 'columns' ? (
                <Columns job={job} waiting={waiting} onOpen={open} />
              ) : (
                <List job={job} waiting={waiting} onOpen={open} asks={{ ...asks, inside, setInside }} />
              )}
              <LeftOpen job={job} />
            </section>
          ))}
        </>
      )}
      <PastJobs past={record?.past ?? []} waiting={waiting} now={now}>
        {(past) => <List job={past} waiting={waiting} onOpen={open} />}
      </PastJobs>
    </section>
  );
}

// ── the header ──────────────────────────────────────────────────────────────

/** What goes for the whole project: Pause and Stop, how many at once, and the plan's week. */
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
  return (
    <header className="pmb-head">
      <div className="pmb-job-line">
        <dl className="pmb-facts">
          <Fact name={t('pmBoard.atOnce.label')} fact="at-once" hint={t('pmBoard.atOnce.hint')}>
            <AtOnce record={record} />
          </Fact>
          <Fact name={t('pmBoard.week.label')} fact="week" hint={week.hint}>
            {week.text}
          </Fact>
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

/** One job: its number and its words, what was said about it alone, and what it goes by. */
function JobHead(props: { job: Job }): React.JSX.Element {
  const { t } = useTranslation();
  const { job } = props;
  const policy = effectivePolicy(usePmSettings(), job);
  const now = useMinuteNow(true);
  const merge = t(`pmBoard.merge.${policy.mergePolicy}`);
  return (
    <div className="pmb-job-head">
      <h2 className="pmb-job" title={job.text}>
        {job.no !== undefined && (
          <span className="pmb-job-no" data-pm-job-no={job.no}>
            {t('pmBoard.jobNo', { n: job.no })}
          </span>
        )}
        {job.text}
      </h2>
      {job.instruction && (
        <p className="pmb-instruction" data-pm-instruction>
          {t('pmBoard.instruction', { text: job.instruction })}
        </p>
      )}
      <dl className="pmb-facts">
        <Fact name={t('pmBoard.template')} fact="template">
          {job.template.name}
        </Fact>
        <Fact name={t('pmBoard.merge.label')} fact="merge" hint={policy.mergeFellBack ? t('pmBoard.merge.fellBackHint') : undefined}>
          {policy.mergeFellBack ? t('pmBoard.merge.fellBack', { merge }) : merge}
        </Fact>
        {job.start && job.start.command !== '' && (
          <Fact name={t('pmBoard.command')} fact="command">
            <code>{job.start.command}</code>
          </Fact>
        )}
        {job.state === 'finished' && job.finishedAt && (
          <Fact name={t('pmBoard.state')} fact="state">
            {t('pmBoard.finishedAt', { when: resetWhen(Date.parse(job.finishedAt), now) })}
          </Fact>
        )}
      </dl>
    </div>
  );
}

function Fact(props: { name: string; fact: string; hint?: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div data-pm-fact={props.fact} title={props.hint}>
      <dt>{props.name}</dt>
      <dd>{props.children}</dd>
    </div>
  );
}

/** "3 of [5]": how many worker sessions are running, and how many may be, in the project. */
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
  job: Job;
  waiting: WaitingOf;
  onOpen: (row: BoardRow) => void;
}

const LIST_HEADS = ['item', 'stage', 'worker', 'now', 'pr'] as const;

/**
 * The rows, in the order they had for as long as `hold`: the user is answering
 * in one of them, and another item that needs him must not push it away.
 */
function useHeldOrder(rows: BoardRow[], hold: boolean): BoardRow[] {
  const was = React.useRef<string[]>([]);
  const place = (r: BoardRow): number => {
    const at = was.current.indexOf(r.item.id);
    return at < 0 ? was.current.length : at;
  };
  const out = hold ? [...rows].sort((a, b) => place(a) - place(b)) : rows;
  React.useEffect(() => {
    was.current = out.map((r) => r.item.id);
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

/** `asks`: a job on the board, whose worker sessions can be answered in their item's row. */
function List(props: LayoutProps & { asks?: RowAsks }): React.JSX.Element {
  const { t } = useTranslation();
  const { inside, setInside, ...asks } = props.asks ?? { inside: null, setInside: () => undefined, pmCardId: '', visible: false };
  const rows = useHeldOrder(boardRows(props.job, props.waiting), inside !== null);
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
        <div
          key={row.item.id}
          role="row"
          className="pmb-row pmb-item"
          data-pm-row={row.item.id}
          data-tone={row.tone}
          data-needs-you={row.needsYou ? 'true' : undefined}
          onClick={() => props.onOpen(row)}
        >
          <div role="cell" className="pmb-cell-item">
            <Title row={row} onOpen={props.onOpen} />
            <Sub row={row} />
          </div>
          <div role="cell" className="pmb-cell-stage">
            <StageChip row={row} />
            <StageStrip row={row} stages={props.job.template.stages} />
          </div>
          <div role="cell" className="pmb-cell-worker">
            <Who row={row} />
          </div>
          <div role="cell" className="pmb-cell-now">
            <Now row={row} />
          </div>
          <div role="cell" className="pmb-cell-pr">
            <PrLink row={row} />
          </div>
          {props.asks && (
            <div role="cell" className="pmb-cell-asks">
              <WorkerAsks
                {...asks}
                place="row"
                itemId={row.item.id}
                wait={inside !== null && inside !== row.item.id}
                onInside={(yes) => setInside((was) => (yes ? row.item.id : was === row.item.id ? null : was))}
              />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function Columns(props: LayoutProps): React.JSX.Element {
  const cols = boardColumns(props.job, props.waiting);
  return (
    <div className="pmb-cols" data-pm-columns>
      {cols.map((c) => (
        <section key={c.stage} className="pmb-col" data-pm-column={c.stage} aria-label={c.stage}>
          <h3 data-tone={c.tone}>
            <span>{c.stage}</span>
            <span data-pm-column-count>{c.rows.length}</span>
          </h3>
          {c.rows.map((row) => (
            <div
              key={row.item.id}
              className="pmb-card pmb-item"
              data-pm-row={row.item.id}
              data-tone={row.tone}
              data-needs-you={row.needsYou ? 'true' : undefined}
              onClick={() => props.onOpen(row)}
            >
              <Title row={row} onOpen={props.onOpen} />
              <Sub row={row} withPr />
              {/* the column says the stage; only what it does not say needs a chip, and that it went back is such a thing */}
              {(!chipSaysStage(row) || wentBack(row.item)) && <StageChip row={row} />}
              {!chipSaysStage(row) && roundOf(row.item) > 1 && <StageAt row={row} />}
              <div className="pmb-card-now">
                <Now row={row} />
              </div>
              {sessionOnItem(row) && <Who row={row} />}
            </div>
          ))}
        </section>
      ))}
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

function Sub(props: { row: BoardRow; withPr?: boolean }): React.JSX.Element {
  const { id, link, pr } = props.row.item;
  return (
    <div className="pmb-sub">
      {link ? <WebLink url={link}>{id}</WebLink> : <span>{id}</span>}
      {props.withPr && pr && <PrLink row={props.row} worded />}
    </div>
  );
}

function PrLink(props: { row: BoardRow; worded?: boolean }): React.JSX.Element | null {
  const { t } = useTranslation();
  const url = props.row.item.pr;
  if (!url) return null;
  const label = prLabel(t, url);
  return (
    <WebLink url={url} className="pmb-pr">
      {props.worded && label.startsWith('#') ? t('pmBoard.prNumber', { number: label }) : label}
    </WebLink>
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

/** The session the item is with, how that session is, and whether the user is the one in it. */
function Who(props: { row: BoardRow }): React.JSX.Element | null {
  const { t } = useTranslation();
  const on = sessionOnItem(props.row);
  const card = useCard(on?.cardId);
  const status = useShownStatus(on?.cardId, card?.status);
  const reported = useStartedBy(on?.cardId)?.reported;
  if (!on) return null;
  if (!card) {
    return (
      <span className="pmb-who" data-pm-who="closed" title={t('pmBoard.closedHint', { name: on.name })}>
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
        <StatusMark status={status} needsYou={!!props.row.needsYou} />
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
