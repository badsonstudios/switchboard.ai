// What the one automatic upgrade to the simpler session model did (issue 2260,
// DESIGN 5.40 part J), as the user reads it: counts and folders, never a name.
//
// PURE: no Electron, no Node, no window. Main writes it into the workspace file
// in the same write as the upgrade itself; the window shows it until it is read.

/**
 * The release that does it, for the words and the backup folder's name only. Whether
 * a file is upgraded is decided by the version number in that file, never by this or
 * by the app's own.
 */
export const UPGRADE_RELEASE = '0.9.0';

/**
 * Each kind of change, in the order the summary says them. A kind with nothing
 * to count is not in the file and is not said.
 */
export const UPGRADE_KINDS = [
  /** sessions that are their project's PM now */
  'pms',
  /** projects that had none and have one waiting */
  'pmsNew',
  /** ...and that had only PM sessions on another AI, which a PM cannot run on yet */
  'pmsNewAi',
  /** repositories opened as a project because a PM worked there */
  'projectsOpened',
  /** old PMs that are plain sessions now */
  'pmsPlain',
  /** of those, in the middle of a turn that nobody goes on with */
  'pmsCutOff',
  /** jobs that moved to another PM's board with them */
  'jobsMoved',
  /** items that got another id there, because the board had that one */
  'itemsRenamed',
  /** jobs that are not over, and stand as any restart finds them */
  'jobsOpen',
  /** jobs that moved, and that nobody goes on with until the PM has been told of them */
  'jobsWaiting',
  /** jobs that are paused, by the user or because one beside it was */
  'jobsPaused',
  /** ...until the weekly limit has reset */
  'jobsPausedWeek',
  /** finished jobs, now in their project's list */
  'jobsPast',
  /** ...of which the list does not hold this many: kept in the file */
  'jobsPastKept',
  /** projects whose next jobs go through the stages of their last one, not the ones in Settings */
  'templates',
  /** sessions a plain session had started, standing by themselves now */
  'unlinked',
  /** of those, still without a report: they are named in the starter's message box */
  'unreported',
  /** reports that were waiting for their starter, now in its message box */
  'reports',
  /** ...of a session that is not there any more */
  'reportsLeft',
  /** session groups that are gone */
  'groups',
  /** ...that had nobody in them */
  'groupsEmpty',
  /** project groups that are in `products.md` now */
  'products',
  /** projects with a workspace of their own, out of the one there was */
  'workspaces',
  /** pinned sessions, on screen in every project */
  'pinned',
  /** old PMs whose folder could not be read, left as they were */
  'pmsLeft',
  /** records nobody can read, kept as they are */
  'unread',
] as const;
export type UpgradeKind = (typeof UPGRADE_KINDS)[number];

export interface UpgradeSummary {
  /** when, ISO */
  at: string;
  /** the backup's folder */
  backup: string;
  counts: Partial<Record<UpgradeKind, number>>;
  /** where the project groups were written, when there were any */
  products?: string;
  /** the user has closed it; it can still be opened again */
  read?: true;
}

/** Off the file, or undefined when it is not one. */
export function upgradeSummaryOf(raw: unknown): UpgradeSummary | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.at !== 'string' || typeof r.backup !== 'string' || !r.counts || typeof r.counts !== 'object') return undefined;
  const said = r.counts as Record<string, unknown>;
  const counts: UpgradeSummary['counts'] = {};
  for (const kind of UPGRADE_KINDS) {
    const n = said[kind];
    if (typeof n === 'number' && Number.isInteger(n) && n > 0) counts[kind] = n;
  }
  return {
    at: r.at,
    backup: r.backup,
    counts,
    ...(typeof r.products === 'string' ? { products: r.products } : {}),
    ...(r.read === true ? { read: true } : {}),
  };
}

/** The kinds there is something to say of, in their order. */
export function upgradeLines(s: UpgradeSummary): { kind: UpgradeKind; count: number }[] {
  return UPGRADE_KINDS.flatMap((kind) => {
    const count = s.counts[kind] ?? 0;
    return count > 0 ? [{ kind, count }] : [];
  });
}

/**
 * Why this run saves nothing. `newer`: the file is from a newer version.
 * `not-upgraded`: the upgrade was not done, so the file is left as it was.
 */
export type ReadOnlyWhy = { why: 'newer' } | { why: 'not-upgraded'; step: 'backup' | 'change'; error: string; folder: string };

/**
 * What the first order of the plain sessions is made from (issue 2257,
 * `lib/plain-order`): who was in which group, who started whom and which cards
 * were PMs BEFORE the upgrade, which changes exactly those. Kept in the file
 * until that order is on record, because git may answer late.
 */
export interface OrderFrom {
  /** the groups' ids, from top to bottom */
  groups: string[];
  /** card -> group */
  groupOf: Record<string, string>;
  /** card -> the card that started it */
  starters: Record<string, string>;
  pms: string[];
  /** the projects there were */
  projects: string[];
  /** the cards there were */
  cards: string[];
}

export function orderFromOf(raw: unknown): OrderFrom | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const map = (v: unknown): Record<string, string> =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string'))
      : {};
  if (!Array.isArray(r.cards)) return undefined;
  return {
    groups: list(r.groups),
    groupOf: map(r.groupOf),
    starters: map(r.starters),
    pms: list(r.pms),
    projects: list(r.projects),
    cards: list(r.cards),
  };
}

/** A record the upgrade could not read. It is carried in the file as it was found, and nothing uses it. */
export interface UnreadRecord {
  what: string;
  record: unknown;
}

export function unreadRecordsOf(raw: unknown): UnreadRecord[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r: unknown) =>
    r && typeof r === 'object' && typeof (r as UnreadRecord).what === 'string' && 'record' in r
      ? [{ what: (r as UnreadRecord).what, record: (r as UnreadRecord).record }]
      : []
  );
}
