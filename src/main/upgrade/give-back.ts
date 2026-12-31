// From the state 0.9.0 left to the state this version wants (issue 2356, DESIGN
// 5.40 part J). That version had one PM for each project: with several, one stayed
// and got the jobs of the others, which became plain sessions. Here they are PMs
// again, with their jobs AS THEY STAND NOW. PURE, as `change.ts` is.
//
// WHO WAS A PM, AND WHOSE EACH JOB WAS, is in the copy 0.9.0 made of the file in
// its first start, by id. That copy is only asked who and whose, never how a job
// stood then. The one thing taken out of it are finished jobs that fell out of the
// one list the PMs shared: those do not change any more.
//
// WHAT IS NOT GIVEN BACK STAYS WHERE IT IS: a job begun since, one of a session
// that is closed, one that is not finished of a PM on another AI (which cannot go on
// with it yet, and the PM that has it can), and everything when there is no copy.
import { CLAUDE_PROVIDER_ID } from '../../shared/claude-extra-args';
import { draftKeyOf } from '../../shared/composer-draft-keys';
import { allJobs, currentJobs, jobOf, openJobs, PAST_JOBS_READ_MAX, projectAtOnce, withJobs, type Job, type JobItem, type PmRecord } from '../../shared/pm';
import { pathKey, type ProjectRecord } from '../../shared/projects';
import { MAX_KEPT_NEWS } from '../../shared/started-sessions';
import type { UpgradeKind, UpgradeSummary } from '../../shared/upgrade';
import { isOver } from '../pm/job-ends';
import { itemIn } from '../pm/job-record';
import { projectFor } from '../pm/phone-name';
import { BEFORE_UPGRADE, CURRENT_VERSION, type PersistedSession, type WorkspaceState } from '../workspace/store';
import { intoBox, isUi, type Upgraded } from './change';
import type { Repos } from './facts';
import { onClaudeFirst, pmsAsDrawn } from './order-from';
import { givenBackWords, handedOverWords, leftThereWords, wordsInFile, withoutInherited } from './words';

/** The copy, as far as it is asked. */
export type OldCopy = Pick<WorkspaceState, 'version' | 'sessions' | 'projects' | 'pmRecords' | 'ui'>;

/** 0.9.0 made plain sessions of PMs of this file: there is something to give back. */
export function hasSteppedBack(state: Pick<WorkspaceState, 'upgrade'>): boolean {
  return steppedBack(state) > 0;
}
const steppedBack = ({ upgrade }: Pick<WorkspaceState, 'upgrade'>): number => (upgrade?.counts.pmsPlain ?? 0) + (upgrade?.counts.pmsNewAi ?? 0);

/** The sessions that were PMs in the copy and are none now, whether they are there or not. */
const steppedIn = (state: Pick<WorkspaceState, 'sessions'>, copy: OldCopy): PersistedSession[] => {
  const now = new Set(state.sessions.flatMap((s) => (s.pm === true ? [s.id] : [])));
  return copy.sessions.filter((s) => s.pm === true && !now.has(s.id));
};

/**
 * Does this copy know what 0.9.0 did? That version's summary says how many PMs it
 * stepped back and how many jobs it moved, so a file that can be read and has fewer
 * of them is damaged, or of another moment. To believe it would lose them for good:
 * this upgrade is done once.
 */
export function saysWhoWas(state: Pick<WorkspaceState, 'sessions' | 'pmRecords' | 'upgrade'>, copy: OldCopy): boolean {
  if (copy.version > BEFORE_UPGRADE) return false;
  const stepped = steppedIn(state, copy);
  if (stepped.length < Math.max(1, steppedBack(state))) return false;
  const were = new Set(stepped.map((s) => s.id));
  const theirs = copy.pmRecords.filter((r) => were.has(r.cardId)).flatMap((r) => currentJobs(r).filter((j) => !isOver(j)));
  if (theirs.length < (state.upgrade?.counts.jobsMoved ?? 0)) return false;
  // finished jobs were not counted: it has to know some of what there was before
  const at = state.upgrade?.at ?? '';
  return copy.pmRecords.some((r) => allJobs(r).length > 0) || !state.pmRecords.some((r) => allJobs(r).some((j) => j.startedAt < at));
}

/** The cards that are PMs now, or are to be: whose folder may have to be looked up. */
export function pmsToBe(state: Pick<WorkspaceState, 'sessions'>, copy: OldCopy | undefined): PersistedSession[] {
  const were = new Set(copy?.sessions.filter((s) => s.pm === true).map((s) => s.id));
  return state.sessions.filter((s) => s.pm === true || were.has(s.id));
}

const timeOf = (j: Job): string => j.finishedAt ?? j.startedAt;

/**
 * A job of a board that several PMs shared. That board had one pause for the whole
 * project, so it was given to all of them, and Resume all ends it (`pausedAlone`).
 */
function shared(job: Job): Job {
  return job.paused && job.paused.why !== 'week' ? { ...job, paused: { ...job.paused, all: true } } : job;
}

/** A job as it leaves the PM that had it: what was about that session's own turn stays behind. */
function leaving(job: Job): Job {
  const next = { ...shared(job) };
  delete next.turn;
  delete next.editedFrom;
  // asked for by a session that will not write it now: its PM is asked, as if nobody had been
  if (next.report === 'asked') next.report = 'owed';
  return next;
}

/**
 * What the restart does by itself for a job that is running (`pm/resume-plan`).
 * `news`: its PM is given a report, a failure, a quiet session or a cut-off start
 * that nobody has heard of, and is told then to go on with ALL of its board.
 * `goes-on`: a worker session that was cut off is brought back, and nobody is told.
 * `stands-still`: neither, so nobody goes on with it before its PM does. One
 * without items does too.
 */
function afterTheRestart(job: Job, card: (id: string) => PersistedSession | undefined): 'news' | 'goes-on' | 'stands-still' {
  let found: 'goes-on' | 'stands-still' = 'stands-still';
  for (const i of job.items) {
    if (i.ending) continue;
    if (i.starting) return 'news';
    for (const purpose of ['work', 'review'] as const) {
      const s = i.sessions.filter((x) => x.purpose === purpose).at(-1);
      const link = s && card(s.cardId)?.startedBy;
      if (!link) continue;
      if (link.reported ? link.untold !== undefined : !link.toldEnded && s.failed === 'died') return 'news';
      if (link.reported || link.toldEnded || s.youAt !== undefined) continue;
      if (s.working) found = 'goes-on';
      else if (!link.toldIdle) return 'news';
    }
  }
  return found;
}

/** What goes back to one session. */
interface Back {
  card: PersistedSession;
  jobs: Job[];
  past: Job[];
  /** the PMs that had something of it */
  by: Set<string>;
  /** ...in the middle of a turn on a job of it */
  cutOff: Set<string>;
  reports: number;
  /** its jobs that are not finished and stay where they are: it runs on another AI */
  left: Job[];
  /** ...and the PMs that have them */
  leftWith: Set<string>;
}

/**
 * A job goes back to a PM on Claude alone. When 0.9.1 wrote this no other could work on
 * one; since issue 2345 any can, and the job is still better left with the PM that has
 * been working on it since 0.9.0.
 */
const canWork = (card: PersistedSession): boolean => card.identity.providerId === CLAUDE_PROVIDER_ID;

export interface GiveBackWith {
  at: string;
  /** the backup, for the summary */
  backup: string;
  /** where the words for this card go that are too long for its message box */
  reportsFile(cardId: string): string;
}

export function giveBack(from: WorkspaceState, copy: OldCopy | undefined, repos: Repos, how: GiveBackWith): Upgraded {
  const state = structuredClone(from);
  const counts = new Map<UpgradeKind, number>();
  const add = (kind: UpgradeKind, n = 1): void => void counts.set(kind, (counts.get(kind) ?? 0) + n);
  const byId = new Map(state.sessions.map((s) => [s.id, s]));
  const nameOf = (cardId: string): string => byId.get(cardId)?.identity.title ?? '';
  const old = copy && saysWhoWas(from, copy) ? copy : undefined;

  // ── who is a PM again ─────────────────────────────────────────────────────
  const stepped = old ? steppedIn(state, old) : [];
  const back = new Map<string, Back>();
  for (const { id } of stepped) {
    const card = byId.get(id);
    if (card) back.set(id, { card, jobs: [], past: [], by: new Set(), cutOff: new Set(), reports: 0, left: [], leftWith: new Set() });
  }
  if (!old) add('pmsNoCopy', steppedBack(from));
  add('pmsBack', back.size);
  add('pmsGone', stepped.length - back.size);

  // ── their jobs, wherever they are ─────────────────────────────────────────
  const oldRecords = new Map(old?.pmRecords.map((r) => [r.cardId, r]));
  const oldJobs = new Map([...oldRecords.values()].flatMap((r) => allJobs(r).map((job) => [job.id, { job, cardId: r.cardId }] as const)));
  const found = new Set<string>();
  const records = new Map<string, PmRecord>();
  for (const r of state.pmRecords) {
    const goes = (j: Job): boolean => {
      found.add(j.id);
      const to = back.get(oldJobs.get(j.id)?.cardId ?? '');
      if (!to || to.card.id === r.cardId) return false;
      if (!canWork(to.card) && !isOver(j)) {
        to.left.push(j);
        to.leftWith.add(r.cardId);
        return false;
      }
      to.by.add(r.cardId);
      if (j.turn) to.cutOff.add(r.cardId);
      (isOver(j) ? to.past : to.jobs).push(leaving(j));
      return true;
    };
    const past = r.past.filter((j) => !goes(j));
    const stay = currentJobs(r).filter((j) => !goes(j));
    records.set(r.cardId, withJobs({ ...r, past }, stay.length < currentJobs(r).length ? stay.map(shared) : stay));
  }
  // finished ones the one list had no room for: 0.9.0 kept them in the file, with nobody
  const unread = (state.unread ?? []).filter((u) => {
    const job = u.what === 'finished-job' ? jobOf((u.record as { job?: unknown } | null)?.job) : undefined;
    const owner = job && oldJobs.get(job.id)?.cardId;
    if (!job || owner === undefined || byId.get(owner) === undefined) return true;
    found.add(job.id);
    const to = back.get(owner);
    if (to) to.past.push(job);
    else {
      const r = records.get(owner) ?? { cardId: owner, past: [] };
      records.set(owner, { ...r, past: [...r.past, job] });
    }
    return false;
  });
  if (unread.length > 0) state.unread = unread;
  else delete state.unread;
  // ...and the ones that fell out of it since
  for (const [id, { job, cardId }] of oldJobs) if (!found.has(id) && isOver(job)) back.get(cardId)?.past.push(job);

  const byTime = (jobs: readonly Job[]): Job[] => [...jobs].sort((a, b) => timeOf(a).localeCompare(timeOf(b))).slice(-PAST_JOBS_READ_MAX);
  for (const [cardId, b] of back) {
    const own = records.get(cardId) ?? { cardId, past: [] };
    const target = [...currentJobs(own), ...b.jobs];
    const itsIds = (job: Job, beside: readonly Job[]): Job => withOldIds(job, oldJobs.get(job.id)?.job, beside, () => add('itemsBack'));
    b.jobs = b.jobs.map((job) => itsIds(job, target));
    // a finished one has its items to itself
    b.past = b.past.map((job) => itsIds(job, []));
    const oldRecord = oldRecords.get(cardId);
    const record: PmRecord = { ...withJobs(own, [...currentJobs(own), ...b.jobs]), past: byTime([...own.past, ...b.past]) };
    // what its board showed: the number of its job then, which counts only for a job without a number
    if (openJobs(oldRecord).length > 0) record.atOnce ??= projectAtOnce(oldRecord, state.pmSettings);
    if (allJobs(record).length > 0 || record.atOnce !== undefined) records.set(cardId, record);
    // one that has finished can still have its report to come: it is on the board, and is no work to go on with
    const finished = b.jobs.filter((j) => j.state === 'finished').length;
    add('jobsBack', b.jobs.length - finished);
    add('jobsPastBack', b.past.length + finished);
    add('jobsLeft', b.left.length);
  }

  // ── the role, and whose PM each is ────────────────────────────────────────
  for (const { card } of back.values()) card.pm = true;
  const projectOf = (card: PersistedSession): ProjectRecord | undefined => {
    const repo = repos.get(card.id);
    return (
      projectFor(state.projects, card.identity.folder, allJobs(records.get(card.id)).at(-1)?.project) ??
      (repo?.kind === 'repo' ? state.projects.find((p) => pathKey(p.commonDir) === pathKey(repo.commonDir)) : undefined)
    );
  };
  const drawn = old ? pmsAsDrawn(old) : [];
  const place = (id: string): number => (drawn.includes(id) ? drawn.indexOf(id) : drawn.length);
  const pms = state.sessions.filter((s) => s.pm === true);
  const listed = new Map(state.projects.flatMap((p) => (p.pms ?? (p.pm === undefined ? [] : [p.pm])).map((id) => [id, p.id] as const)));
  const whose = new Map(pms.map((c) => [c.id, listed.get(c.id) ?? projectOf(c)?.id]));
  for (const p of state.projects) {
    const had = p.pm;
    delete p.pm;
    const its = onClaudeFirst(pms.filter((c) => whose.get(c.id) === p.id).sort((a, b) => place(a.id) - place(b.id)));
    // one that has none, and did not say so, gets one when the app opens (`ProjectPms.ensure`)
    if (its.length > 0 || p.pms !== undefined) p.pms = its;
    if (had !== undefined) giveOwnNumber(records, had, its.flatMap((id) => back.get(id) ?? []), oldRecords, state.pmSettings);
  }
  add('pmsLeft', [...back.keys()].filter((id) => whose.get(id) === undefined).length);
  state.pmRecords = [...records.values()].filter((r) => allJobs(r).length > 0 || r.atOnce !== undefined || r.standing || r.plain);

  // ── who reports to them ───────────────────────────────────────────────────
  // the item says it, also of a session that was started since; for one that is on none, the copy does
  const onItem = new Map(state.pmRecords.flatMap((r) => allJobs(r).flatMap((j) => j.items.flatMap((i) => i.sessions.map((s) => [s.cardId, r.cardId] as const)))));
  const oldStarter = new Map(old?.sessions.flatMap((s) => (s.startedBy ? [[s.id, s.startedBy.cardId] as const] : [])));
  /** the one that is given back what this session says; nobody can say it to a PM on another AI */
  const hears = (pm: string | undefined): Back | undefined => {
    const b = back.get(pm ?? '');
    return b && canWork(b.card) ? b : undefined;
  };
  const startedFor = (cardId: string): Back | undefined => hears(onItem.get(cardId) ?? oldStarter.get(cardId));
  for (const s of state.sessions) {
    const link = s.startedBy;
    // a PM has nobody it reports to; what it had not been read stays in its own conversation
    if (!link) continue;
    if (s.pm === true) {
      delete s.startedBy;
      continue;
    }
    const to = startedFor(s.id);
    if (!to || to.card.id === link.cardId || byId.get(link.cardId)?.pm !== true) continue;
    to.by.add(link.cardId);
    s.startedBy = { ...link, cardId: to.card.id, name: nameOf(to.card.id) };
    if (link.untold !== undefined) to.reports++;
  }
  const oldNews = new Map(old?.sessions.flatMap((s) => (s.keptNews ?? []).map((k) => [k.cardId, s.id] as const)));
  for (const s of pms) {
    if (back.has(s.id) || !s.keptNews) continue;
    const stays = s.keptNews.filter((k) => {
      const to = startedFor(k.cardId) ?? hears(oldNews.get(k.cardId));
      if (!to) return true;
      to.by.add(s.id);
      to.card.keptNews = [...(to.card.keptNews ?? []), k].slice(-MAX_KEPT_NEWS);
      if (k.untold !== undefined) to.reports++;
      return false;
    });
    if (stays.length > 0) s.keptNews = stays;
    else delete s.keptNews;
  }

  // ── the message boxes, and how the jobs stand that went back ──────────────
  let ui = isUi(state.ui) ? state.ui : undefined;
  const files: Upgraded['files'] = [];
  const say = (cardId: string, text: string): void => {
    ui = intoBox(ui, cardId, text, (id) => how.reportsFile(id), wordsInFile, files);
  };
  const card = (id: string): PersistedSession | undefined => byId.get(id);
  for (const [cardId, b] of back) {
    const open = b.jobs.filter((j) => !isOver(j));
    const running = open.filter((j) => j.state === 'running').map((job) => ({ job, how: afterTheRestart(job, card) }));
    const told = b.reports > 0 || running.some(({ how }) => how === 'news');
    const waiting = told ? [] : running.filter(({ how }) => how === 'stands-still').map(({ job }) => job);
    add('jobsWaiting', waiting.length);
    for (const j of open) if (j.state === 'paused') add(j.paused?.why === 'week' ? 'jobsPausedWeek' : 'jobsPaused');
    const project = state.projects.find((p) => p.id === whose.get(cardId))?.name;
    if (b.left.length > 0) say(cardId, leftThereWords({ ...(project === undefined ? {} : { project }), by: [...b.leftWith].map(nameOf), jobs: b.left }));
    if (open.length + b.reports === 0) continue;
    say(cardId, givenBackWords({
      ...(project === undefined ? {} : { project }),
      by: [...b.by].map(nameOf), cutOff: [...b.cutOff].map(nameOf), jobs: open, waiting, reports: b.reports,
    }));
  }
  const gone = new Set(stepped.map((s) => s.id).filter((id) => !back.has(id)));
  for (const { id } of old ? pms.filter((c) => !back.has(c.id)) : []) {
    const to = [...back.values()].filter((b) => b.by.has(id));
    const from090 = (whoseIs: (cardId: string) => boolean): Job[] =>
      currentJobs(records.get(id)).filter((j) => whoseIs(oldJobs.get(j.id)?.cardId ?? '') && !isOver(j));
    const held = ui?.[draftKeyOf(id)];
    const without = typeof held === 'string' ? withoutInherited(held) : undefined;
    if (ui && without !== undefined) {
      ui = { ...ui, [draftKeyOf(id)]: without };
      if (without === '') delete ui[draftKeyOf(id)];
    }
    const text = handedOverWords({
      to: to.map((b) => ({ name: nameOf(b.card.id), jobs: b.jobs, past: b.past.length })),
      // it knows of these already, unless the text that said so was only taken out just now
      stays: without === undefined ? [] : from090((c) => gone.has(c)),
      otherAi: without === undefined ? [] : from090((c) => back.has(c)),
      unsaid: without !== undefined,
    });
    if (text !== undefined) say(id, text);
  }
  if (ui) state.ui = ui;

  state.version = CURRENT_VERSION;
  const said = [...counts].filter(([, n]) => n > 0);
  // with nothing given back there is nothing to say, and what 0.9.0 said stays under Help
  const summary: UpgradeSummary | undefined =
    said.length === 0 ? undefined : { at: how.at, backup: how.backup, from: '0.9.0', counts: Object.fromEntries(said) };
  if (summary) state.upgrade = summary;
  return { state, ...(summary ? { summary } : {}), productGroups: [], files };
}

/** A job with the ids its items had before 0.9.0 put it on a board that had those already ("12.2" was "12"), where they are free now. */
function withOldIds(job: Job, before: Job | undefined, board: readonly Job[], renamed: () => void): Job {
  const items = [...job.items];
  for (const [i, item] of items.entries()) {
    const { was } = item;
    if (was === undefined || !before?.items.some((x) => x.id === was && x.was === undefined)) continue;
    if (board.some((j) => itemIn(j.id === job.id ? { items } : j, was) !== undefined)) continue;
    const next: JobItem = { ...item, id: was };
    delete next.was;
    items[i] = next;
    renamed();
  }
  return { ...job, items };
}

/**
 * How many worker sessions at once the PM has that stayed: its own number again,
 * unless somebody has set another one since. 0.9.0 gave a board that open jobs came
 * to the highest number of all of them. One that none came to lost its own instead:
 * that was its job's, and does not count on a job with a number.
 */
function giveOwnNumber(
  records: Map<string, PmRecord>,
  cardId: string,
  others: readonly Back[],
  old: ReadonlyMap<string, PmRecord>,
  settings: WorkspaceState['pmSettings']
): void {
  const record = records.get(cardId);
  if (!record) return;
  const numberOf = (id: string): number | undefined =>
    openJobs(old.get(id)).length > 0 ? projectAtOnce(old.get(id), settings) : undefined;
  const own = numberOf(cardId);
  if (record.atOnce === undefined) {
    if (own !== undefined && own !== projectAtOnce(record, settings)) records.set(cardId, { ...record, atOnce: own });
    return;
  }
  const came = others.map((b) => b.card.id).filter((id) => currentJobs(old.get(id)).some((j) => !isOver(j)));
  if (came.length === 0) return;
  const all = [cardId, ...others.map((b) => b.card.id)].map((id) => old.get(id)).filter((r) => currentJobs(r).length > 0);
  if (record.atOnce !== Math.max(...all.map((r) => projectAtOnce(r, settings)))) return;
  const next = { ...record };
  delete next.atOnce;
  // one that 0.9.0 made has none of its own: it goes by the jobs that stay with it
  const stay = others.filter((b) => b.leftWith.has(cardId)).flatMap((b) => numberOf(b.card.id) ?? []);
  const number = own ?? (stay.length > 0 ? Math.max(...stay) : undefined);
  if (number !== undefined) next.atOnce = number;
  records.set(cardId, next);
}
