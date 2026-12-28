// The one automatic upgrade to the simpler session model, as a function from the
// state 0.8.167 left to the state this version wants (issues 2260 and 2356; the
// table is DESIGN 5.40 part J). PURE, but for the ids of what it makes: it reads no
// file and writes none, so it can be asked again after a kill and answer the same.
// A file of 0.9.0 is `give-back.ts`'s.
//
// NOTHING IS LET GO HERE. A session keeps its card, its conversation, its name
// and its place; a PM keeps its role and its board; words nobody was given go into
// a message box, unsent. What cannot be read is carried along as it was found.
import { CLAUDE_PROVIDER_ID } from '../../shared/claude-extra-args';
import { MAX_DRAFT_CHARS, draftKeyOf } from '../../shared/composer-draft-keys';
import { GROUP_PALETTE } from '../../shared/group-palette';
import { allJobs, defaultTemplateOf, openJobs, type Job, type PmRecord } from '../../shared/pm';
import type { ProjectGroupRecord } from '../../shared/project-groups';
import { pathKey, type ProjectRecord } from '../../shared/projects';
import type { UnreadRecord, UpgradeKind, UpgradeSummary } from '../../shared/upgrade';
import { projectFor } from '../pm/phone-name';
import { pmCardFor } from '../pm/project-pm';
import { baseName } from '../workspace/project-ipc';
import { storedProjectGroupsOf } from '../workspace/stored-groups';
import { CURRENT_VERSION, type PersistedSession, type WorkspaceState } from '../workspace/store';
import type { Repos } from './facts';
import { onClaudeFirst, orderFromOfState, pmsAsDrawn } from './order-from';
import { owedInFile, owedWords, type Owed } from './words';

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

export type Ui = Record<string, unknown>;
export const isUi = (v: unknown): v is Ui => typeof v === 'object' && v !== null && !Array.isArray(v);

/** What a list that is gone remembered (issues 2256 and 2257): its folds, its looks. */
function withoutOldLists(ui: Ui): Ui {
  const next = { ...ui };
  delete next.groupStyle;
  delete next.projectGroupStyle;
  if (Array.isArray(next.railCollapsed)) {
    next.railCollapsed = next.railCollapsed.filter(
      (k): k is string => typeof k === 'string' && (/^(project|pm):[^:]+$/.test(k) || k.startsWith('helpers-open:'))
    );
  }
  return next;
}

/** The window's blob with this in a card's message box, behind what the user was typing: that is theirs, and it stays the start of the message. */
export function withWords(ui: Ui | undefined, cardId: string, text: string): Ui {
  const held = ui?.[draftKeyOf(cardId)];
  return { ...ui, [draftKeyOf(cardId)]: [...(typeof held === 'string' && held.trim() !== '' ? [held] : []), text].join('\n\n') };
}

/**
 * The same, and in a file when it is more than a box keeps: the box then says where.
 * When there is no room for that either, the box is left as it is, because the window
 * drops the whole text of one that is too long.
 */
export function intoBox(
  ui: Ui | undefined,
  cardId: string,
  text: string,
  fileFor: (cardId: string) => string,
  inFile: (file: string) => string,
  files: Upgraded['files']
): Ui | undefined {
  const held = ui?.[draftKeyOf(cardId)];
  const room = MAX_DRAFT_CHARS - (typeof held === 'string' ? held.length : 0) - 100;
  if (text.length <= room) return withWords(ui, cardId, text);
  const file = fileFor(cardId);
  const there = files.find((f) => f.file === file);
  if (there) there.text += `\n${text}\n`;
  else files.push({ file, text: `${text}\n` });
  const short = inFile(file);
  return short.length <= room && !(typeof held === 'string' && held.includes(file)) ? withWords(ui, cardId, short) : ui;
}

export function upgradeState(from: WorkspaceState, repos: Repos, how: UpgradeWith): Upgraded {
  const state = structuredClone(from);
  const counts = new Map<UpgradeKind, number>();
  const add = (kind: UpgradeKind, n = 1): void => void counts.set(kind, (counts.get(kind) ?? 0) + n);
  const unread: UnreadRecord[] = [...how.unread];
  const files: Upgraded['files'] = [];
  const oldOrder = orderFromOfState(from);
  const byId = new Map(state.sessions.map((s) => [s.id, s]));
  const records = new Map<string, PmRecord>(state.pmRecords.map((r) => [r.cardId, r]));
  const jobsOf = (cardId: string): Job[] => allJobs(records.get(cardId));
  const nameOf = (s: PersistedSession | undefined): string => s?.identity.title ?? '';

  // ── which project each PM is in ───────────────────────────────────────────
  const known = [...state.projects];
  const pmsOf = new Map<string, PersistedSession[]>();
  for (const card of pmsAsDrawn(from).map((id) => byId.get(id)!)) {
    let project = projectFor(state.projects, card.identity.folder, jobsOf(card.id).at(-1)?.project);
    const repo = repos.get(card.id);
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
    // in no repository, or nobody can say: a PM as before, of no project
    if (project) pmsOf.set(project.id, [...(pmsOf.get(project.id) ?? []), card]);
    else add('pmsLeft');
  }

  // ── the PMs of each project ───────────────────────────────────────────────
  for (const project of state.projects) {
    const mine = pmsOf.get(project.id) ?? [];
    project.pms = onClaudeFirst(mine);
    delete project.pm;
    add('pms', mine.length);
    // one on another AI cannot start work yet, so there is one on Claude beside it (`ProjectPms.ensure`)
    if (!mine.some((c) => c.identity.providerId === CLAUDE_PROVIDER_ID)) {
      const made = pmCardFor(project, how.newId());
      state.sessions.push(made);
      byId.set(made.id, made);
      project.pms.unshift(made.id);
      add(mine.length > 0 ? 'pmsOtherAi' : 'pmsNew');
    }

    // the stages of its last job, when Settings would give the next one others
    const last = mine
      .flatMap((c) => jobsOf(c.id))
      .reduce<Job | undefined>((best, j) => (best && best.startedAt > j.startedAt ? best : j), undefined);
    const named = (name: string | undefined): string | undefined => name?.toLowerCase();
    const there = state.pmSettings.stageTemplates.find((t) => named(t.name) === named(last?.template.name));
    if (there && named(there.name) !== named(defaultTemplateOf(state.pmSettings).name)) {
      project.template = there.name;
      add('templates');
    }
  }

  // ── who started whom ──────────────────────────────────────────────────────
  // Only a PM has sessions that report to it; one of a plain session reports to nobody.
  const owed = new Map<string, Owed>();
  const owedTo = (cardId: string): Owed => {
    const o = owed.get(cardId) ?? { reports: [], unreported: [], closed: [] };
    owed.set(cardId, o);
    return o;
  };
  for (const s of state.sessions) {
    const link = s.startedBy;
    if (!link || (s.pm !== true && byId.get(link.cardId)?.pm === true)) continue;
    delete s.startedBy;
    add('unlinked');
    if (link.untold !== undefined) {
      if (byId.has(link.cardId)) owedTo(link.cardId).reports.push({ name: nameOf(s), ...(link.reported ? { reported: link.reported } : {}), text: link.untold });
      // its own conversation has it, and there is nobody else to give it to
      else add('reportsLeft');
    } else if (link.reported === undefined) {
      add('unreported');
      if (byId.has(link.cardId)) owedTo(link.cardId).unreported.push({ name: nameOf(s) });
    }
  }
  for (const s of state.sessions) {
    if (!s.keptNews || s.pm === true) continue;
    for (const k of s.keptNews) {
      if (k.untold === undefined) owedTo(s.id).closed.push({ name: k.name, ...(k.byUser ? { byUser: true } : {}) });
      else owedTo(s.id).reports.push({ name: k.name, ...(k.reported ? { reported: k.reported } : {}), text: k.untold });
    }
    delete s.keptNews;
  }

  // ── the message boxes ─────────────────────────────────────────────────────
  let ui: Ui | undefined = isUi(state.ui) ? withoutOldLists(state.ui) : undefined;
  for (const [cardId, o] of owed) {
    add('reports', o.reports.length);
    ui = intoBox(ui, cardId, owedWords(o), (id) => how.reportsFile(id), (file) => owedInFile(file, o), files);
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
  for (const j of state.pmRecords.flatMap((r) => openJobs(r))) {
    if (j.state === 'paused') add(j.paused?.why === 'week' ? 'jobsPausedWeek' : 'jobsPaused');
    else add('jobsOpen');
  }
  add('jobsPast', state.pmRecords.reduce((n, r) => n + r.past.length, 0));
  // the window splits it, at its first start (issue 2252), and a pin has meant this since 0.8.167 (issue 2253)
  if (state.workspaces === null && state.layout !== null) add('workspaces', known.length);
  const pins: unknown = ui?.[PINS_KEY];
  add('pinned', Array.isArray(pins) ? new Set(pins.filter((id) => typeof id === 'string' && byId.has(id))).size : 0);
  add('unread', unread.length);

  state.version = CURRENT_VERSION;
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
