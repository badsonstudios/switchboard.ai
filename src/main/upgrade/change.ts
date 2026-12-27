// The one automatic upgrade to the simpler session model, as a function from the
// state 0.8.167 left to the state this version wants (issue 2260; the table is
// DESIGN 5.40 part J). PURE, but for the ids of what it makes: it reads no file
// and writes none, so it can be asked again after a kill and answer the same.
//
// NOTHING IS LET GO HERE. A session keeps its card, its conversation, its name
// and its place; a job keeps everything it had; words nobody was given go into a
// message box, unsent. What cannot be read is carried along as it was found.
import { CLAUDE_PROVIDER_ID } from '../../shared/claude-extra-args';
import { MAX_DRAFT_CHARS, draftKeyOf } from '../../shared/composer-draft-keys';
import { GROUP_PALETTE } from '../../shared/group-palette';
import { allJobs, currentJobs, defaultTemplateOf, openJobs, type Job, type PmRecord } from '../../shared/pm';
import type { ProjectGroupRecord } from '../../shared/project-groups';
import { pathKey, type ProjectRecord } from '../../shared/projects';
import { MAX_KEPT_NEWS, type KeptNews } from '../../shared/started-sessions';
import type { UnreadRecord, UpgradeKind, UpgradeSummary } from '../../shared/upgrade';
import { projectFor } from '../pm/phone-name';
import { pmCardFor } from '../pm/project-pm';
import { baseName } from '../workspace/project-ipc';
import { storedProjectGroupsOf } from '../workspace/stored-groups';
import type { PersistedSession, WorkspaceState } from '../workspace/store';
import { mergeBoards } from './boards';
import type { RepoLook } from './git-dirs';
import { orderFromOfState } from './order-from';
import { inheritedWords, owedInFile, owedWords, type Owed } from './words';

/** What the disk had to say, asked before (`facts.ts`). */
export interface UpgradeFacts {
  /** PM card -> the repository its folder is in */
  repos: ReadonlyMap<string, RepoLook>;
  /** PM card -> when it was last used, ISO; '' = nobody can say */
  used: ReadonlyMap<string, string>;
}

export interface UpgradeWith {
  at: string;
  /** the backup, for the summary */
  backup: string;
  /** where the project groups go, for the summary */
  products: string;
  newId(): string;
  /** the records of the file that this state is not made of */
  unread: readonly UnreadRecord[];
  /** where the reports for this card go that are too long for its message box */
  reportsFile(cardId: string): string;
}

export interface Upgraded {
  state: WorkspaceState;
  /** absent = there was nothing to tell */
  summary?: UpgradeSummary;
  /** the project groups, for `products.md` */
  productGroups: { name: string; projects: ProjectRecord[] }[];
  /** to be written before the state is */
  files: { file: string; text: string }[];
}

/** the pinned cards, in the ui blob (`lib/pinning`) */
const PINS_KEY = 'pinned';

type Ui = Record<string, unknown>;
const isUi = (v: unknown): v is Ui => typeof v === 'object' && v !== null && !Array.isArray(v);

/** What a list that is gone remembered (issues 2256 and 2257): its folds, its looks. */
function withoutOldLists(ui: Ui): Ui {
  const next = { ...ui };
  delete next.groupStyle;
  delete next.projectGroupStyle;
  if (Array.isArray(next.railCollapsed)) {
    next.railCollapsed = next.railCollapsed.filter(
      (k): k is string => typeof k === 'string' && (/^project:[^:]+$/.test(k) || k.startsWith('helpers-open:'))
    );
  }
  return next;
}

/**
 * Nobody goes on with this job before its PM does: a restart (`pm/resume-plan`)
 * brings back a worker session that was cut off, and gives a PM the reports, the
 * failures, the quiet sessions and the cut-off starts it has not heard of. With none of those the job
 * stands still, one without items too.
 */
function waitsForThePm(job: Job, card: (id: string) => PersistedSession | undefined): boolean {
  if (job.state !== 'running') return false;
  return !job.items.some((i) => {
    if (i.ending) return false;
    if (i.starting) return true;
    return (['work', 'review'] as const).some((purpose) => {
      const s = i.sessions.filter((x) => x.purpose === purpose).at(-1);
      const link = s && card(s.cardId)?.startedBy;
      if (!link) return false;
      if (link.reported) return link.untold !== undefined;
      if (s.failed === 'died' || link.toldEnded) return !link.toldEnded;
      return s.youAt === undefined && (s.working === true || !link.toldIdle);
    });
  });
}

export function upgradeState(from: WorkspaceState, facts: UpgradeFacts, how: UpgradeWith): Upgraded {
  const state = structuredClone(from);
  const counts = new Map<UpgradeKind, number>();
  const add = (kind: UpgradeKind, n = 1): void => void counts.set(kind, (counts.get(kind) ?? 0) + n);
  const unread: UnreadRecord[] = [...how.unread];
  const files: Upgraded['files'] = [];
  const oldOrder = orderFromOfState(from);
  const byId = new Map(state.sessions.map((s) => [s.id, s]));
  const records = new Map<string, PmRecord>(state.pmRecords.map((r) => [r.cardId, r]));
  const recordOf = (cardId: string): PmRecord => records.get(cardId) ?? { cardId, past: [] };
  const nameOf = (s: PersistedSession | undefined): string => s?.identity.title ?? '';

  // ── which project each PM is in ───────────────────────────────────────────
  const known = [...state.projects];
  const pmsOf = new Map<string, PersistedSession[]>();
  /** `told`: another line of the summary says so already */
  const step = (s: PersistedSession, told = false): void => {
    delete s.pm;
    if (!told) add('pmsPlain');
  };
  for (const card of state.sessions.filter((s) => s.pm === true)) {
    const last = allJobs(recordOf(card.id)).at(-1);
    let project = projectFor(state.projects, card.identity.folder, last?.project);
    const repo = facts.repos.get(card.id);
    if (!project && repo?.kind === 'repo') {
      project = state.projects.find((p) => pathKey(p.commonDir) === pathKey(repo.commonDir));
      if (!project) {
        const taken = new Set(state.projects.map((p) => p.color.toLowerCase()));
        project = {
          id: how.newId(),
          name: baseName(repo.primaryPath),
          color: GROUP_PALETTE.find((c) => !taken.has(c)) ?? GROUP_PALETTE[state.projects.length % GROUP_PALETTE.length],
          commonDir: repo.commonDir,
          primaryPath: repo.primaryPath,
          hiddenWorktrees: [],
        };
        state.projects.push(project);
        add('projectsOpened');
      }
    }
    if (project) pmsOf.set(project.id, [...(pmsOf.get(project.id) ?? []), card]);
    // in no repository, and it never had a job: there is nothing it is the PM of
    else if (repo?.kind === 'none' && !records.has(card.id)) step(card);
    else add('pmsLeft');
  }

  // ── one PM for each project ───────────────────────────────────────────────
  /** a PM that steps back -> the one that has its work now */
  const heirOf = new Map<string, string>();
  const boxes = new Map<string, string[]>();
  const say = (cardId: string, text: string): void => void boxes.set(cardId, [...(boxes.get(cardId) ?? []), text]);
  const inherited: (() => void)[] = [];
  /** the open jobs that came to another PM: it has not heard of them */
  const moved = new Set<string>();
  for (const project of state.projects) {
    const mine = pmsOf.get(project.id) ?? [];
    // used last; on a tie the one further down the list, which was made later
    const pm = mine
      .filter((c) => c.identity.providerId === CLAUDE_PROVIDER_ID)
      .reduce<PersistedSession | undefined>((best, c) => (best && (facts.used.get(best.id) ?? '') > (facts.used.get(c.id) ?? '') ? best : c), undefined);
    const others = mine.filter((c) => c !== pm);
    let its = pm;
    if (its) add('pms');
    else {
      its = pmCardFor(project, how.newId());
      state.sessions.push(its);
      byId.set(its.id, its);
      // the only ones it has run on another AI, which a PM cannot do yet
      add(mine.length > 0 ? 'pmsNewAi' : 'pmsNew');
    }
    project.pm = its.id;

    // the stages of its last job, when Settings would give the next one others
    const last = mine
      .flatMap((c) => allJobs(recordOf(c.id)))
      .reduce<Job | undefined>((best, j) => (best && best.startedAt > j.startedAt ? best : j), undefined);
    const named = (name: string | undefined): string | undefined => name?.toLowerCase();
    const there = state.pmSettings.stageTemplates.find((t) => named(t.name) === named(last?.template.name));
    if (there && named(there.name) !== named(defaultTemplateOf(state.pmSettings).name)) {
      project.template = there.name;
      add('templates');
    }

    if (others.length === 0) continue;
    const cutOff = others.filter((c) => currentJobs(recordOf(c.id)).some((j) => j.turn === true));
    add('pmsCutOff', cutOff.length);
    const merged = mergeBoards(recordOf(its.id), others.map((c) => recordOf(c.id)), project, state.pmSettings);
    for (const c of others) {
      records.delete(c.id);
      heirOf.set(c.id, its.id);
      step(c, pm === undefined);
    }
    if (merged.moved.length > 0 || merged.past > 0) records.set(its.id, merged.record);
    add('jobsMoved', merged.moved.length);
    for (const m of merged.moved) moved.add(m.job.id);
    add('itemsRenamed', merged.moved.reduce((n, m) => n + m.renamed.length, 0));
    add('jobsPastKept', merged.over.length);
    unread.push(...merged.over.map((job) => ({ what: 'finished-job', record: { projectId: project.id, job } })));
    const heir = its;
    const held = openJobs(merged.record).find((j) => j.state === 'paused');
    // said once the reports for them have been counted, below
    inherited.push(() => {
      const reports = reportsFor.get(heir.id) ?? 0;
      if (merged.moved.length + merged.past + reports === 0) return;
      const text = inheritedWords({
        project: project.name,
        from: new Map(others.map((c) => [c.id, nameOf(c)])),
        jobs: merged.moved,
        past: merged.past,
        cutOff: cutOff.map((c) => nameOf(c)),
        waiting: merged.moved.map((m) => m.job).filter((j) => waitsForThePm(j, (id) => byId.get(id))),
        stopped: merged.stopped,
        ...(held?.paused ? { paused: held.paused } : {}),
        reports,
      });
      boxes.set(heir.id, [text, ...(boxes.get(heir.id) ?? [])]);
    });
  }

  // ── who started whom ──────────────────────────────────────────────────────
  // Only a PM has sessions that report to it. One of a PM that stepped back
  // reports to the one that has its job; one of a plain session to nobody.
  const reportsFor = new Map<string, number>();
  const owed = new Map<string, Owed>();
  const owedTo = (cardId: string): Owed => {
    const o = owed.get(cardId) ?? { reports: [], unreported: [], closed: [] };
    owed.set(cardId, o);
    return o;
  };
  const isPm = (cardId: string): boolean => byId.get(cardId)?.pm === true;
  for (const s of state.sessions) {
    const link = s.startedBy;
    if (!link) continue;
    const heir = heirOf.get(link.cardId);
    if (heir !== undefined && s.pm !== true) {
      s.startedBy = { ...link, cardId: heir, name: nameOf(byId.get(heir)) };
      if (link.untold !== undefined) reportsFor.set(heir, (reportsFor.get(heir) ?? 0) + 1);
      continue;
    }
    if (s.pm !== true && isPm(link.cardId)) continue;
    delete s.startedBy;
    add('unlinked');
    const starter = heir ?? link.cardId;
    if (link.untold !== undefined) {
      if (byId.has(starter)) owedTo(starter).reports.push({ name: nameOf(s), ...(link.reported ? { reported: link.reported } : {}), text: link.untold });
      // its own conversation has it, and there is nobody else to give it to
      else add('reportsLeft');
    } else if (link.reported === undefined) {
      add('unreported');
      if (byId.has(starter)) owedTo(starter).unreported.push({ name: nameOf(s) });
    }
  }
  /** kept news as what is owed, for a box */
  const newsTo = (cardId: string, news: readonly KeptNews[]): void => {
    for (const k of news) {
      if (k.untold === undefined) owedTo(cardId).closed.push({ name: k.name, ...(k.byUser ? { byUser: true } : {}) });
      else owedTo(cardId).reports.push({ name: k.name, ...(k.reported ? { reported: k.reported } : {}), text: k.untold });
    }
  };
  for (const s of [...state.sessions]) {
    if (!s.keptNews || s.pm === true) continue;
    const news = s.keptNews;
    delete s.keptNews;
    const heir = byId.get(heirOf.get(s.id) ?? '');
    if (!heir) newsTo(s.id, news);
    else {
      const all = [...(heir.keptNews ?? []), ...news];
      heir.keptNews = all.slice(-MAX_KEPT_NEWS);
      reportsFor.set(heir.id, (reportsFor.get(heir.id) ?? 0) + news.length);
      newsTo(heir.id, all.slice(0, -MAX_KEPT_NEWS));
    }
  }
  for (const tell of inherited) tell();

  // ── the message boxes ─────────────────────────────────────────────────────
  let ui: Ui | undefined = isUi(state.ui) ? withoutOldLists(state.ui) : undefined;
  for (const [cardId, o] of owed) {
    add('reports', o.reports.length);
    const text = owedWords(o);
    const held = ui?.[draftKeyOf(cardId)];
    // what a box keeps, with room for what is in it already and for what comes in front of this
    const room = MAX_DRAFT_CHARS - (typeof held === 'string' ? held.length : 0) - (boxes.get(cardId) ?? []).join('').length - 100;
    if (text.length <= room) say(cardId, text);
    else {
      const file = how.reportsFile(cardId);
      files.push({ file, text: `${text}\n` });
      say(cardId, owedInFile(file, o));
    }
  }
  for (const [cardId, texts] of boxes) {
    ui ??= {};
    const held = ui[draftKeyOf(cardId)];
    // behind what the user was typing: that is theirs, and it stays the start of the message
    ui[draftKeyOf(cardId)] = [...(typeof held === 'string' && held.trim() !== '' ? [held] : []), ...texts].join('\n\n');
  }
  if (ui) state.ui = ui;

  // ── groups ────────────────────────────────────────────────────────────────
  const filed = new Set(Object.values(oldOrder.groupOf));
  add('groups', oldOrder.groups.filter((id) => filed.has(id)).length);
  add('groupsEmpty', oldOrder.groups.filter((id) => !filed.has(id)).length);
  for (const s of state.sessions) delete s.groupId;
  state.groups = [];
  const groups: ProjectGroupRecord[] = storedProjectGroupsOf(from.projectGroups, known.map((p) => p.id));
  add('products', groups.length);
  state.projectGroups = [];

  // ── what is only counted ──────────────────────────────────────────────────
  state.pmRecords = [...records.values()];
  for (const j of state.pmRecords.flatMap((r) => openJobs(r))) {
    if (j.state === 'paused') add(j.paused?.why === 'week' ? 'jobsPausedWeek' : 'jobsPaused');
    else add(moved.has(j.id) && waitsForThePm(j, (id) => byId.get(id)) ? 'jobsWaiting' : 'jobsOpen');
  }
  add('jobsPast', state.pmRecords.reduce((n, r) => n + r.past.length, 0));
  // the window splits it, at its first start (issue 2252), and a pin has meant this since 0.8.167 (issue 2253)
  if (state.workspaces === null && state.layout !== null) add('workspaces', known.length);
  const pins: unknown = ui?.[PINS_KEY];
  add('pinned', Array.isArray(pins) ? new Set(pins.filter((id) => typeof id === 'string' && byId.has(id))).size : 0);
  add('unread', unread.filter((r) => r.what !== 'finished-job').length);

  state.version = 5;
  // an order that is on record already is the user's: there is no first one to make
  if (!ui || ui.plainOrder === undefined || ui.plainOrder === null) state.orderFrom = oldOrder;
  if (unread.length > 0) state.unread = unread;
  const said = [...counts].filter(([, n]) => n > 0);
  // these are told beside what changed, and are no change by themselves
  const asBefore: readonly UpgradeKind[] = ['jobsOpen', 'jobsPaused', 'jobsPausedWeek', 'jobsPast', ...(typeof ui?.pinsOnScreen === 'number' ? (['pinned'] as const) : [])];
  const summary: UpgradeSummary | undefined =
    said.every(([kind]) => asBefore.includes(kind))
      ? undefined
      : { at: how.at, backup: how.backup, counts: Object.fromEntries(said), ...(groups.length > 0 ? { products: how.products } : {}) };
  if (summary) state.upgrade = summary;
  else delete state.upgrade;
  return {
    state,
    ...(summary ? { summary } : {}),
    productGroups: groups.map((g) => ({ name: g.name, projects: g.projectIds.flatMap((id) => state.projects.find((p) => p.id === id) ?? []) })),
    files,
  };
}
