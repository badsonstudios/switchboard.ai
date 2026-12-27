// An invented 0.8.167 workspace for the tests of the upgrade (issue 2260): the
// shapes are what that version writes, the names and folders are made up.
import type { Job, JobItem, PmRecord } from '../../shared/pm';
import type { StartedBy } from '../../shared/started-sessions';

export const at = (minute: number): string => new Date(Date.UTC(2026, 10, 1, 8, minute)).toISOString();

type Raw = Record<string, unknown>;

export const card = (id: string, folder: string, more: Raw = {}): Raw => ({
  id,
  identity: { title: `Session ${id}`, folder, providerId: 'claude-code', accentColor: '#4a90d9' },
  layoutSlot: 0,
  suspendedAt: '',
  nativeSessionId: `native-${id}`,
  ...more,
});

export const startedBy = (cardId: string, more: Partial<StartedBy> = {}): StartedBy => ({
  cardId,
  name: `Session ${cardId}`,
  at: at(1),
  ...more,
});

const CODE = { id: 'code', name: 'Code', stages: ['Queued', 'Working', 'QA', 'PR', 'Done'] };

export const item = (id: string, more: Partial<JobItem> = {}): JobItem => ({
  id,
  title: `Item ${id}`,
  stage: 'Working',
  history: [{ stage: 'Queued', at: at(2) }, { stage: 'Working', at: at(3) }],
  sessions: [],
  ...more,
});

export const worker = (cardId: string, purpose: 'work' | 'review' = 'work'): JobItem['sessions'][number] => ({
  cardId,
  name: `Session ${cardId}`,
  at: at(3),
  purpose,
});

export const job = (id: string, more: Partial<Job> = {}): Job => ({
  id,
  text: `Do ${id}`,
  folder: '/work/shop',
  project: { id: 'shop', name: 'Shop' },
  template: CODE,
  atOnce: 2,
  overrides: {},
  state: 'running',
  startedAt: at(2),
  items: [],
  ...more,
});

export const finished = (id: string, minute: number): Job =>
  job(id, {
    state: 'finished',
    startedAt: at(minute),
    finishedAt: at(minute + 1),
    items: [item('1', { stage: 'Done', ending: { kind: 'done', at: at(minute + 1) } })],
  });

export const record = (cardId: string, more: Partial<PmRecord> = {}): PmRecord => ({ cardId, past: [], ...more });

export const project = (id: string, more: Raw = {}): Raw => ({
  id,
  name: id[0].toUpperCase() + id.slice(1),
  color: '#4a90d9',
  commonDir: `/work/${id}/.git`,
  primaryPath: `/work/${id}`,
  hiddenWorktrees: [],
  ...more,
});

export const file = (more: Raw = {}): Raw => ({ version: 4, sessions: [], groups: [], projects: [], pmRecords: [], ui: {}, ...more });
