// The PM role, the job, its tools and its cap (issue 2143), with the store, the
// session manager, git and the window as plain objects.
import { describe, expect, it } from 'vitest';
import { PENDING_PM_TTL_MS, PmSessions, type PmSessionsDeps } from './pm-sessions';
import { effectivePolicy, pmDefaults, type Job, type PmChange, type PmRecord } from '../../shared/pm';
import { NO_RULES, UNREAD_RULES, type ProjectRules, type RulesLock } from '../../shared/pm-rules';
import type { Logger } from '../log/logger';
import type { NamedProject } from './phone-name';

const log = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;

interface Card {
  providerId: string;
  name: string;
  folder: string;
  startedBy?: { cardId: string };
}

function world(over: Partial<PmSessionsDeps> = {}) {
  const w = {
    cards: new Map<string, Card>([['pm', { providerId: 'claude-code', name: 'Runner', folder: '/repo' }]]),
    roles: new Set<string>(),
    records: new Map<string, PmRecord>(),
    settings: pmDefaults(),
    /** live id -> card id */
    live: new Map<string, string>([['s-pm', 'pm']]),
    tools: true,
    takes: true,
    ci: true,
    submitted: [] as { liveId: string; text: string }[],
    pushed: [] as PmChange[],
    copies: [] as Job[],
    told: [] as { cardId: string; text: string }[],
    now: Date.parse('2026-12-22T10:00:00.000Z'),
    rules: null as ProjectRules | null,
    projects: [{ id: 'p', name: 'Repo', primaryPath: '/repo' }] as NamedProject[],
    lock: undefined as RulesLock | undefined,
    pm: undefined as unknown as PmSessions,
  };
  w.pm = new PmSessions({
    store: {
      card: (id) => w.cards.get(id),
      pmCards: () => [...w.roles],
      setPm: (id, on) => void (on ? w.roles.add(id) : w.roles.delete(id)),
      record: (id) => structuredClone(w.records.get(id)),
      setRecord: (r) => void w.records.set(r.cardId, structuredClone(r)),
      settings: () => w.settings,
    },
    cardIdFor: (id) => w.live.get(id) ?? null,
    runningFor: (cardId) => [...w.live].find(([, c]) => c === cardId)?.[0] ?? null,
    hasTools: () => w.tools,
    submit: (liveId, text) => {
      if (w.takes) w.submitted.push({ liveId, text });
      return w.takes;
    },
    text: (key) => (key === 'playbook' ? 'THE PLAYBOOK' : 'THE BRIEF'),
    hasCi: () => Promise.resolve(w.ci),
    projectOf: () => Promise.resolve({ id: 'p', name: 'Repo' }),
    projects: () => w.projects,
    rules: () => w.rules && { rules: w.rules, ...(w.lock ? { lock: w.lock } : {}) },
    isFolder: (f) => f === '/repo',
    treeMadeAt: (f) => (f === '/repo' ? 0 : undefined),
    stateOf: () => 'working',
    tell: (cardId, text, onSent) => {
      w.told.push({ cardId, text: typeof text === 'string' ? text : (text() ?? '') });
      onSent?.();
      return true;
    },
    closeWorker: (_pm, cardId) => {
      w.cards.delete(cardId);
      return Promise.resolve({ closed: true });
    },
    limits: () => [],
    copy: (job) => void w.copies.push(job),
    push: (c) => void w.pushed.push(structuredClone(c)),
    log,
    now: () => w.now,
    ...over,
  });
  return w;
}
type World = ReturnType<typeof world>;

const JOB = { text: 'Do tickets 12 and 13', templateId: 'code' };

async function running(over: Partial<PmSessionsDeps> = {}, request: object = JOB): Promise<World> {
  const w = world(over);
  const r = await w.pm.startJob('pm', request);
  if (!r.ok) throw new Error(r.message);
  const added = w.pm.addItems('s-pm', { items: [{ id: '12', title: 'First' }, { id: '13', title: 'Second' }] });
  if (!added.ok) throw new Error(added.reason);
  return w;
}

/** A worker session of the PM's, tied to an item. */
function worker(w: World, id: string, item: string, purpose: 'work' | 'review' = 'work'): void {
  const card = `c-${id}`;
  w.cards.set(card, { providerId: 'claude-code', name: id, folder: '/wt', startedBy: { cardId: 'pm' } });
  w.live.set(`s-${id}`, card);
  const a = w.pm.admit('pm', { item, purpose }, 0, () => false);
  if (!a.ok) throw new Error(a.reason);
  w.pm.workerBegan('pm', a.value, card, id);
}

const reason = (r: { ok: boolean }): string => (r as { reason?: string }).reason ?? '';
const item = (w: World, id: string) => w.records.get('pm')?.job?.items.find((i) => i.id === id);

describe('the role', () => {
  it('goes on and off, and the window hears both', () => {
    const w = world();
    expect(w.pm.setRole('pm', true)).toEqual({ ok: true });
    expect(w.pm.isPm('pm')).toBe(true);
    expect(w.pushed).toEqual([{ cardId: 'pm', record: { cardId: 'pm', past: [] } }]);
    expect(w.pm.all()).toEqual([{ cardId: 'pm', past: [] }]);
    // saying it again is not news
    w.pm.setRole('pm', true);
    expect(w.pushed).toHaveLength(1);
    expect(w.pm.setRole('pm', false)).toEqual({ ok: true });
    expect(w.pushed[1]).toEqual({ cardId: 'pm' });
    expect(w.pm.isPm('pm')).toBe(false);
  });

  it('only for a Claude session the user started, that exists', () => {
    const w = world();
    w.cards.set('other', { providerId: 'ollama', name: 'O', folder: '/repo' });
    w.cards.set('w', { providerId: 'claude-code', name: 'W', folder: '/repo', startedBy: { cardId: 'pm' } });
    expect(w.pm.setRole('other', true)).toMatchObject({ ok: false, reason: 'not-claude' });
    expect(w.pm.setRole('w', true)).toMatchObject({ ok: false, reason: 'started-session' });
    expect(w.pm.setRole('gone', true)).toMatchObject({ ok: false, reason: 'unknown-session' });
    expect(w.pm.setRole('pm', 'yes')).toMatchObject({ ok: false, reason: 'bad-request' });
    expect(w.roles.size).toBe(0);
  });

  it('is not one while the card runs on another AI, and is again when it comes back', () => {
    const w = world();
    w.pm.setRole('pm', true);
    w.cards.get('pm')!.providerId = 'ollama';
    expect(w.pm.isPm('pm')).toBe(false);
    w.cards.get('pm')!.providerId = 'claude-code';
    expect(w.pm.isPm('pm')).toBe(true);
  });

  it('cannot be turned off while a job runs, and can once it has finished', async () => {
    const w = await running();
    expect(w.pm.setRole('pm', false)).toMatchObject({ ok: false, reason: 'job-running' });
    w.pm.endItem('s-pm', { item: '12', ending: 'done' });
    expect(w.pm.setRole('pm', false)).toMatchObject({ ok: false, reason: 'job-running' });
    w.pm.endItem('s-pm', { item: '13', ending: 'cancelled', reason: 'no' });
    expect(w.pm.setRole('pm', false)).toEqual({ ok: true });
  });

  it('a card that closes for good takes its place in the window with it', () => {
    const w = world();
    w.pm.cardClosing('pm');
    expect(w.pushed).toEqual([]);
    w.pm.setRole('pm', true);
    w.pm.cardClosing('pm');
    expect(w.pushed.at(-1)).toEqual({ cardId: 'pm' });
  });
});

describe('handing a job to a session', () => {
  it('makes it a PM session, sends the briefing, and records the job', async () => {
    const w = world();
    const got = await w.pm.startJob('pm', { ...JOB, atOnce: 2, overrides: { mergePolicy: 'leave-branch' } });
    expect(got.ok).toBe(true);
    expect(w.pm.isPm('pm')).toBe(true);
    expect(w.submitted).toHaveLength(1);
    expect(w.submitted[0].liveId).toBe('s-pm');
    // the user's words first, then the playbook, then the settings that apply
    expect(w.submitted[0].text.startsWith('Do tickets 12 and 13\n\n')).toBe(true);
    expect(w.submitted[0].text).toContain('THE PLAYBOOK');
    expect(w.submitted[0].text).toContain('Worker sessions at once: 2');
    expect(w.submitted[0].text).toContain('leave the finished work on its branch');
    const job = w.records.get('pm')?.job;
    expect(job).toMatchObject({
      text: 'Do tickets 12 and 13',
      folder: '/repo',
      project: { id: 'p', name: 'Repo' },
      atOnce: 2,
      state: 'running',
      overrides: { mergePolicy: 'leave-branch' },
      items: [],
    });
    expect(job?.noCi).toBeUndefined();
    expect(w.pushed.at(-1)?.record?.job?.id).toBe(job?.id);
    expect(w.copies.at(-1)?.id).toBe(job?.id);
  });

  it('the template is a copy: a later edit in Settings does not reach the job', async () => {
    const w = await running();
    w.settings.stageTemplates[0].stages[1] = 'Changed';
    expect(w.records.get('pm')?.job?.template.stages[1]).toBe('Working');
  });

  it('a repository with no CI, or one that cannot be read, waits for the user instead of merging', async () => {
    const w = world();
    w.ci = false;
    await w.pm.startJob('pm', JOB);
    expect(w.records.get('pm')?.job?.noCi).toBe(true);
    expect(w.submitted[0].text).toContain('wait for the user to merge it');
    const broken = world({ hasCi: () => Promise.reject(new Error('x')), projectOf: () => Promise.reject(new Error('x')) });
    expect((await broken.pm.startJob('pm', JOB)).ok).toBe(true);
    expect(broken.records.get('pm')?.job?.noCi).toBe(true);
  });

  it('one at a time: a second is refused, a double click starts one', async () => {
    const w = world();
    const both = await Promise.all([w.pm.startJob('pm', JOB), w.pm.startJob('pm', JOB)]);
    expect(both.map((r) => r.ok)).toEqual([true, false]);
    expect(await w.pm.startJob('pm', JOB)).toMatchObject({ ok: false, reason: 'job-running' });
    expect(w.submitted).toHaveLength(1);
  });

  it('refuses, and starts nothing, when the session or the request will not do', async () => {
    const cases: [(w: World) => void, unknown, string][] = [
      [() => {}, { ...JOB, text: '  ' }, 'no-text'],
      [() => {}, { ...JOB, text: 'x'.repeat(20_001) }, 'bad-request'],
      [() => {}, { ...JOB, text: `a${String.fromCharCode(27)}[2J` }, 'bad-request'],
      [() => {}, { ...JOB, templateId: 'nope' }, 'unknown-template'],
      [() => {}, { ...JOB, overrides: { mergePolicy: 'x' } }, 'bad-request'],
      [() => {}, null, 'no-text'],
      [(w) => w.live.clear(), JOB, 'not-running'],
      [(w) => (w.tools = false), JOB, 'no-tools'],
      [(w) => (w.takes = false), JOB, 'not-sent'],
      [(w) => (w.cards.get('pm')!.providerId = 'x'), JOB, 'not-claude'],
    ];
    for (const [arrange, request, want] of cases) {
      const w = world();
      arrange(w);
      expect(await w.pm.startJob('pm', request), want).toMatchObject({ ok: false, reason: want });
      expect(w.records.size, want).toBe(0);
      expect(w.roles.size, want).toBe(0);
    }
  });

  it('a session that ended while git was asked is noticed', async () => {
    const w: World = world({
      hasCi: () => {
        w.live.clear();
        return Promise.resolve(true);
      },
    });
    expect(await w.pm.startJob('pm', JOB)).toMatchObject({ ok: false, reason: 'not-running' });
    expect(w.submitted).toEqual([]);
  });

  it('a finished job is kept as a past one when the next begins', async () => {
    const w = await running();
    const first = w.records.get('pm')?.job?.id;
    w.pm.endItem('s-pm', { item: '12', ending: 'done' });
    w.pm.endItem('s-pm', { item: '13', ending: 'done' });
    expect((await w.pm.startJob('pm', { ...JOB, text: 'More' })).ok).toBe(true);
    expect(w.records.get('pm')?.job?.text).toBe('More');
    expect(w.records.get('pm')?.past.map((j) => j.id)).toEqual([first]);
  });
});

describe('a job for a session that does not exist yet', () => {
  it('main holds the start; the card that takes it gets the role and the job', async () => {
    const w = world();
    const made = await w.pm.create({ ...JOB, folder: '/repo', mode: 'full-auto' });
    expect(made).toMatchObject({ ok: true, folder: '/repo', title: 'Do tickets 12 and 13' });
    const startId = (made as { startId: string }).startId;
    const held = w.pm.peek(startId, '/repo', 'new');
    expect(held).toMatchObject({ ai: 'claude-code', mode: 'full-auto', settings: { model: 'opus', effort: 'high' } });
    expect(held?.prompt).toContain('THE PLAYBOOK');
    // nothing exists until the card's session has begun
    expect(w.records.size).toBe(0);
    w.cards.set('new', { providerId: 'claude-code', name: 'New', folder: '/repo' });
    expect(w.pm.claim(startId)).toBe(true);
    expect(w.pm.peek(startId, '/repo', 'other')).toBeUndefined();
    expect(w.pm.began(startId, 'new', true, [])).toBe(true);
    expect(w.pm.isPm('new')).toBe(true);
    expect(w.records.get('new')?.job?.text).toBe('Do tickets 12 and 13');
    // spent
    expect(w.pm.began(startId, 'new', true, [])).toBe(false);
  });

  it('a session that would not take its job is a PM session with none, so it can be handed over again', async () => {
    const w = world();
    const made = await w.pm.create({ ...JOB, folder: '/repo', title: ' My  run ' });
    expect(made).toMatchObject({ title: 'My run' });
    w.cards.set('new', { providerId: 'claude-code', name: 'New', folder: '/repo' });
    w.pm.began((made as { startId: string }).startId, 'new', false, []);
    expect(w.pm.isPm('new')).toBe(true);
    expect(w.records.get('new')).toBeUndefined();
    // the words the user typed come back to the window
    expect(w.pushed.at(-1)).toEqual({ cardId: 'new', record: { cardId: 'new', past: [] }, notSent: 'Do tickets 12 and 13' });
  });

  it('is for its own folder and for a while only, and other ids are not its business', async () => {
    const w = world();
    const made = await w.pm.create({ ...JOB, folder: '/repo' });
    const { startId } = made as { startId: string };
    expect(w.pm.peek(startId, '/elsewhere', 'new')).toBeUndefined();
    expect(w.pm.peek('nope', '/repo', 'new')).toBeUndefined();
    expect(w.pm.claim('nope')).toBe(false);
    w.now += PENDING_PM_TTL_MS + 1;
    expect(w.pm.peek(startId, '/repo', 'new')).toBeUndefined();
  });

  it('refuses a folder that is not there, a mode it does not know and an empty job', async () => {
    const w = world();
    expect(await w.pm.create({ ...JOB, folder: '/gone' })).toMatchObject({ reason: 'not-a-folder' });
    expect(await w.pm.create({ ...JOB, folder: 'repo' })).toMatchObject({ reason: 'not-a-folder' });
    expect(await w.pm.create({ ...JOB, folder: '/repo', mode: 'root' })).toMatchObject({ reason: 'bad-request' });
    expect(await w.pm.create({ folder: '/repo', templateId: 'code' })).toMatchObject({ reason: 'no-text' });
    expect(await w.pm.create(undefined)).toMatchObject({ reason: 'not-a-folder' });
  });
});

describe('what a PM session may start', () => {
  const none = (): boolean => false;

  it('the cap: at it the start is refused with a sentence, and the number can be changed', async () => {
    const w = await running({}, { ...JOB, atOnce: 2 });
    expect(w.pm.admit('pm', { item: '12' }, 1, none)).toMatchObject({ ok: true, value: { atOnce: 2, item: { id: '12', purpose: 'work' } } });
    expect(reason(w.pm.admit('pm', { item: '12' }, 2, none))).toBe(
      'you have 2 worker sessions running, and this PM session may have 2 at once. Wait until one has reported, then ' +
        'start this one. The user can change the number'
    );
    expect(w.pm.setAtOnce('pm', 3)).toEqual({ ok: true });
    expect(w.pm.admit('pm', { item: '12' }, 2, none).ok).toBe(true);
  });

  it('each PM session has its own number', async () => {
    const w = await running({}, { ...JOB, atOnce: 1 });
    w.cards.set('pm2', { providerId: 'claude-code', name: 'Two', folder: '/repo' });
    w.pm.setRole('pm2', true);
    expect(w.pm.admit('pm', { item: '12' }, 1, none).ok).toBe(false);
    // no job of its own: the setting, and no item is asked for
    expect(w.pm.admit('pm2', {}, 4, none)).toMatchObject({ ok: true, value: { atOnce: 5 } });
    expect(w.pm.admit('pm2', {}, 5, none).ok).toBe(false);
    expect(reason(w.pm.admit('pm2', { item: '12' }, 0, none))).toContain('no job running');
  });

  it('a running job needs the item: one that is there, open, and not being worked on', async () => {
    const w = await running();
    expect(reason(w.pm.admit('pm', {}, 0, none))).toContain('say which item');
    expect(reason(w.pm.admit('pm', { item: '99' }, 0, none))).toContain('Its items are: 12, 13');
    expect(reason(w.pm.admit('pm', { item: '12', purpose: 'nap' }, 0, none))).toContain('work, review');
    worker(w, 'w1', '12');
    expect(reason(w.pm.admit('pm', { item: '12' }, 1, (c) => c === 'c-w1'))).toContain('"w1" is still on item "12"');
    // a reviewer may join it, and a new worker may follow one that has reported or stopped
    expect(w.pm.admit('pm', { item: '12', purpose: 'review' }, 1, (c) => c === 'c-w1').ok).toBe(true);
    expect(w.pm.admit('pm', { item: '12' }, 1, none).ok).toBe(true);
    w.pm.endItem('s-pm', { item: '12', ending: 'cancelled', reason: 'x' });
    expect(reason(w.pm.admit('pm', { item: '12' }, 0, none))).toContain('already ended (cancelled)');
  });

  it('hands over the defaults and the mode the job runs with', async () => {
    const w = await running({}, { ...JOB, overrides: { worker: { model: 'haiku', effort: '' }, workerMode: 'plan' } });
    expect(w.pm.admit('pm', { item: '12' }, 0, none)).toMatchObject({
      value: { worker: { model: 'haiku', effort: '' }, light: { model: 'sonnet', effort: 'medium' }, mode: 'plan' },
    });
  });

  it('changing the number: only a real one, only on a PM session with a job', async () => {
    const w = world();
    expect(w.pm.setAtOnce('pm', 3)).toMatchObject({ reason: 'not-a-pm' });
    w.pm.setRole('pm', true);
    expect(w.pm.setAtOnce('pm', 3)).toMatchObject({ reason: 'no-job' });
    expect(w.pm.setAtOnce('pm', 'x')).toMatchObject({ reason: 'bad-request' });
  });

  it('a worker session gets its task, the brief, its item, the stages and how to report', async () => {
    const w = await running();
    const a = w.pm.admit('pm', { item: '12' }, 0, none);
    if (!a.ok) throw new Error(a.reason);
    const words = w.pm.workerPromptFor('pm', a.value, 'Runner', 'Fix the thing');
    expect(words).toEqual({ prompt: words.prompt });
    const text = words.prompt;
    expect(text.startsWith('Fix the thing\n\n')).toBe(true);
    expect(text).toContain('THE BRIEF');
    expect(text).toContain('Item: 12, "First"');
    expect(text).toContain('Queued > Working > QA > PR > Done');
    expect(text).toContain('set_item_stage');
    expect(text).toContain('report_to_orchestrator');
  });
});

describe('the tools', () => {
  it('a worker session moves its own item, and the board hears it', async () => {
    const w = await running();
    worker(w, 'w1', '12');
    expect(item(w, '12')?.stage).toBe('Working');
    const pushes = w.pushed.length;
    expect(w.pm.setItemStage('s-w1', { stage: 'qa' })).toEqual({ ok: true, value: { id: '12', stage: 'QA', moved: true } });
    expect(item(w, '12')?.stage).toBe('QA');
    expect(item(w, '13')?.stage).toBe('Queued');
    expect(w.pushed).toHaveLength(pushes + 1);
    // back again is fine, and saying the same thing twice is not a change
    expect(w.pm.setItemStage('s-w1', { stage: 'Working' })).toMatchObject({ value: { moved: true } });
    expect(w.pm.setItemStage('s-w1', { stage: 'Working' })).toMatchObject({ value: { moved: false } });
    expect(w.pushed).toHaveLength(pushes + 2);
  });

  // nobody is asked before a stage is set, so this is the only guard (issue 2172)
  it('a session at work on the item moves it, until it reports, and never to the last stage', async () => {
    const states = new Map<string, string>();
    const w = await running({ stateOf: (id) => states.get(id) ?? 'working' });
    worker(w, 'w1', '12');
    expect(reason(w.pm.setItemStage('s-w1', { stage: 'Done' }))).toContain('the PM session ends it');
    expect(item(w, '12')).toMatchObject({ stage: 'Working' });
    // it has reported, and a reviewer is on the item
    states.set('c-w1', 'done');
    const a = w.pm.admit('pm', { item: '12', purpose: 'review', folder: '/wt/w1' }, 0, () => false);
    if (!a.ok) throw new Error(a.reason);
    w.cards.set('r1', { providerId: 'claude-code', name: 'r1', folder: '/wt/w1', startedBy: { cardId: 'pm' } });
    w.live.set('s-r1', 'r1');
    w.pm.workerBegan('pm', a.value, 'r1', 'r1');
    expect(reason(w.pm.setItemStage('s-w1', { stage: 'PR' }))).toBe(
      'you have reported, so the PM session moves the item; if it sends you more work you can again'
    );
    expect(item(w, '12')).toMatchObject({ stage: 'Working' });
    expect(w.pm.setItemStage('s-r1', { stage: 'QA' })).toMatchObject({ value: { stage: 'QA', moved: true } });
    expect(w.pm.setItemStage('s-r1', { stage: 'Done' }).ok).toBe(false);
    expect(item(w, '12')).toMatchObject({ stage: 'QA' });
    // the PM session moves any item, whoever works on it
    expect(w.pm.updateItem('s-pm', { item: '12', stage: 'Working' }).ok).toBe(true);
  });

  it('goes on moving while its PM session is on another AI', async () => {
    const w = await running();
    worker(w, 'w1', '12');
    w.cards.get('pm')!.providerId = 'other';
    expect(w.pm.setItemStage('s-w1', { stage: 'QA' })).toMatchObject({ value: { stage: 'QA', moved: true } });
  });

  it('a start that was slow does not land on the next job’s item of the same id', async () => {
    const w = await running();
    const a = w.pm.admit('pm', { item: '12' }, 0, () => false);
    w.pm.endItem('s-pm', { item: '12', ending: 'cancelled', reason: 'x' });
    w.pm.endItem('s-pm', { item: '13', ending: 'cancelled', reason: 'x' });
    await w.pm.startJob('pm', JOB);
    w.pm.addItems('s-pm', { items: [{ id: '12', title: 'Another' }] });
    if (a.ok) w.pm.workerBegan('pm', a.value, 'c-late', 'late');
    expect(item(w, '12')).toMatchObject({ title: 'Another', stage: 'Queued', sessions: [] });
  });

  it('a stage name the job does not have is refused, with the list', async () => {
    const w = await running();
    worker(w, 'w1', '12');
    expect(reason(w.pm.setItemStage('s-w1', { stage: 'Testing' }))).toContain('Its stages are: Queued, Working, QA, PR, Done');
  });

  it('the wrong role is refused in a plain sentence', async () => {
    const w = await running();
    worker(w, 'w1', '12');
    w.cards.set('plain', { providerId: 'claude-code', name: 'P', folder: '/repo' });
    w.live.set('s-plain', 'plain');
    for (const tool of ['addItems', 'updateItem', 'endItem', 'readJob'] as const) {
      expect(reason(w.pm[tool]('s-plain', {}))).toContain('not a PM session');
      expect(reason(w.pm[tool]('s-w1', {}))).toContain('not a PM session');
      expect(reason(w.pm[tool]('nobody', {}))).toContain('not a PM session');
    }
    expect(reason(w.pm.setItemStage('s-pm', { stage: 'QA' }))).toContain('update_item');
    expect(reason(w.pm.setItemStage('s-plain', { stage: 'QA' }))).toContain('not started by a PM session');
    // started by an ordinary session, or by a PM session for no item
    w.cards.set('c-x', { providerId: 'claude-code', name: 'X', folder: '/wt', startedBy: { cardId: 'pm' } });
    w.live.set('s-x', 'c-x');
    expect(reason(w.pm.setItemStage('s-x', { stage: 'QA' }))).toContain('not working on an item');
  });

  it('a PM session with no job is told so', () => {
    const w = world();
    w.pm.setRole('pm', true);
    for (const tool of ['addItems', 'updateItem', 'readJob'] as const) {
      expect(reason(w.pm[tool]('s-pm', { items: [{ title: 'x' }], item: '12', title: 'x' }))).toContain('no job yet');
    }
  });

  // nobody is asked before these tools run (issue 2172), so this is the only guard
  it('the tools that do not ask reach the caller’s own job and item, and no other', async () => {
    const w = await running();
    worker(w, 'w1', '12');
    w.cards.set('pm2', { providerId: 'claude-code', name: 'Second', folder: '/repo' });
    w.live.set('s-pm2', 'pm2');
    expect((await w.pm.startJob('pm2', { ...JOB, text: 'The second job' })).ok).toBe(true);
    w.pm.addItems('s-pm2', { items: [{ id: '77', title: 'Theirs' }] });
    const first = structuredClone(w.records.get('pm'));
    const second = structuredClone(w.records.get('pm2'));

    // another PM session's item
    expect(reason(w.pm.updateItem('s-pm2', { item: '12', stage: 'QA' }))).toContain('12');
    expect(reason(w.pm.updateItem('s-pm', { item: '77', title: 'Mine now' }))).toContain('77');
    const read = w.pm.readJob('s-pm2', {});
    expect(read).toMatchObject({ ok: true, value: { text: expect.stringContaining('Theirs') as string } });
    expect(JSON.stringify(read)).not.toContain('Do tickets 12 and 13');
    // a worker session names no item: whatever it adds, it is its own that moves
    expect(w.pm.setItemStage('s-w1', { stage: 'QA', item: '13' })).toMatchObject({ value: { id: '12', moved: true } });
    expect(item(w, '13')).toEqual(first?.job?.items.find((i) => i.id === '13'));
    expect(w.records.get('pm2')).toEqual(second);
    // nobody was asked how a command went, whoever says so
    for (const caller of ['s-pm', 's-w1', 's-pm2', 'nobody']) {
      expect(w.pm.commandResult(caller, { outcome: 'done' }).ok).toBe(false);
    }
  });

  it('ending the last item finishes the job', async () => {
    const w = await running();
    expect(w.pm.endItem('s-pm', { item: '12', ending: 'done' })).toMatchObject({ value: { open: 1, finished: false } });
    expect(w.pm.endItem('s-pm', { item: '13', ending: 'cancelled', reason: 'not wanted' })).toMatchObject({
      value: { open: 0, finished: true, report: 'now', item: { ending: { kind: 'cancelled', reason: 'not wanted' } } },
    });
    expect(w.records.get('pm')?.job?.state).toBe('finished');
  });

  it('read_job says what stands, and gives the playbook only when asked', async () => {
    const w = await running();
    worker(w, 'w1', '12');
    worker(w, 'r1', '12', 'review');
    w.pm.updateItem('s-pm', { item: '12', pr: 'https://x.test/1', needs_you: 'pick a colour' });
    const got = w.pm.readJob('s-pm', {});
    const text = got.ok ? got.value.text : '';
    expect(text).toContain('Do tickets 12 and 13');
    expect(text).toContain('- [12] First: at Working; worker session "w1" (working); reviewer "r1" (working); PR https://x.test/1; NEEDS THE USER: pick a colour');
    expect(text).toContain('- [13] Second: at Queued; no worker session yet');
    expect(text).toContain('2 items, 2 still open');
    expect(text).toContain('Worker sessions at once: 5');
    expect(text).not.toContain('THE PLAYBOOK');
    const long = w.pm.readJob('s-pm', { playbook: true });
    expect(long.ok && long.value.text).toContain('THE PLAYBOOK');
  });

  it('a user in a worker session is noted once, and the PM session is told to leave it alone', async () => {
    let state = 'working';
    const w = await running({ stateOf: () => state });
    worker(w, 'w1', '12');
    const told = (): string => {
      const got = w.pm.readJob('s-pm', {});
      return got.ok ? got.value.text : '';
    };
    const mark = () => item(w, '12')?.sessions[0].youAt;
    w.pushed.length = 0;
    w.pm.heard('c-w1', { session: 's-pm' });
    w.pm.heard('pm', 'user'); // the PM session is nobody's worker session
    w.pm.heard('nobody', 'user');
    expect(w.pushed).toEqual([]);
    w.pm.heard('c-w1', 'user');
    w.now += 1000;
    w.pm.heard('c-w1', 'user');
    expect(w.pushed).toHaveLength(1);
    expect(mark()).toBe('2026-12-22T10:00:00.000Z');
    expect(told()).toContain('THE USER IS IN "w1"');
    // it reported, then the user wrote: it may never report again
    state = 'done';
    expect(told()).toContain('messaged "w1" last, and its report may not take that in');
    state = 'closed';
    expect(told()).not.toContain('messaged');
    // another session's message does not take the user out of it; the PM session's does
    w.pm.heard('c-w1', { session: 's-other' });
    expect(mark()).toBeDefined();
    w.pm.heard('c-w1', { session: 's-pm' });
    expect(mark()).toBeUndefined();
    w.pm.heard('c-w1', 'user');
    w.pm.heard('c-w1', { report: 'done' });
    expect(mark()).toBeUndefined();
    expect(w.pushed).toHaveLength(4);
  });

  it('something breaking underneath is an answer, never a throw', async () => {
    const w = await running({
      copy: () => {
        throw new Error('disk');
      },
    });
    // the copy failing costs nothing
    expect(w.pm.updateItem('s-pm', { item: '12', stage: 'QA' }).ok).toBe(true);
    const broken = world({
      cardIdFor: () => {
        throw new Error('x');
      },
    });
    expect(reason(broken.pm.readJob('s-pm', {}))).toContain('could not read or change');
  });
});

describe('project rules (issue 2145)', () => {
  const none = (): boolean => false;
  const RULES: ProjectRules = { ...NO_RULES, startCommand: '/start-ticket {item}', playbook: 'OUR PLAYS', workerBrief: 'OUR BRIEF' };
  const withRules = async (rules: ProjectRules | null, request: object = JOB, over: Partial<PmSessionsDeps> = {}): Promise<World> => {
    const w = world(over);
    w.rules = rules;
    const r = await w.pm.startJob('pm', request);
    if (!r.ok) throw new Error(`${r.reason}: ${r.message}`);
    return w;
  };
  const admit = (w: World, item: string, purpose?: string) => w.pm.admit('pm', { item, ...(purpose ? { purpose } : {}) }, 0, none);
  const job = (w: World): Job => w.records.get('pm')!.job!;

  it("the project's texts follow the playbook and the worker brief, read when they are used", async () => {
    const w = await withRules({ ...RULES, startCommand: '' });
    expect(job(w).start).toBeUndefined();
    const briefing = w.submitted[0].text;
    expect(briefing.indexOf('THE PLAYBOOK')).toBeLessThan(briefing.indexOf('OUR PLAYS'));
    expect(briefing).not.toContain('OUR BRIEF');
    w.pm.addItems('s-pm', { items: [{ id: '12', title: 'First' }] });
    const a = admit(w, '12');
    if (!a.ok) throw new Error(a.reason);
    const words = w.pm.workerPromptFor('pm', a.value, 'Runner', 'Fix it');
    expect(words.prompt).toContain('THE BRIEF');
    expect(words.prompt).toContain('OUR BRIEF');
    expect(words.standing).toBeUndefined();
    w.rules = { ...RULES, playbook: 'NEW PLAYS' };
    const read = w.pm.readJob('s-pm', { playbook: true });
    expect(read.ok && read.value.text).toContain('NEW PLAYS');
  });

  it('a start command is the whole first message, and everything else is kept apart from it', async () => {
    const w = await withRules(RULES);
    expect(job(w).start).toEqual({ command: '/start-ticket {item}' });
    expect(w.submitted[0].text).toContain('Start command: /start-ticket {item}.');
    expect(w.submitted[0].text).toContain('Merge policy: the start command decides.');
    expect(w.submitted[0].text).not.toContain('merges it once its CI checks are green');
    w.pm.addItems('s-pm', { items: [{ id: '12', title: 'First', link: 'https://x.test/12' }] });
    const a = admit(w, '12');
    if (!a.ok) throw new Error(a.reason);
    expect(a.value).toMatchObject({ command: '/start-ticket 12', item: { id: '12' } });
    expect(a.value.inMain).toBeUndefined();
    const words = w.pm.workerPromptFor('pm', a.value, 'Runner', 'Mind the cache');
    expect(words.prompt).toBe('/start-ticket 12');
    expect(words.command).toBe('start-ticket');
    for (const part of ['`/start-ticket 12`', 'Item: 12, "First" (https://x.test/12)', 'set_item_stage', 'Queued > Working', 'OUR BRIEF', 'Mind the cache', 'report_to_orchestrator EXACTLY ONCE']) {
      expect(words.standing).toContain(part);
    }
    // the brief it replaces, and words that point at a task that is not there
    expect(words.standing).not.toContain('THE BRIEF');
    expect(words.standing).not.toContain('task above');
  });

  // issue 2248
  it("the project's choices are the job's from its start, under the job's own, and Settings has the rest", async () => {
    const rules: ProjectRules = { ...NO_RULES, mergePolicy: 'open-pr', qaMode: 'self' };
    const w = await withRules(rules);
    expect(w.settings.mergePolicy).toBe('merge-on-green');
    expect(job(w).overrides).toEqual({ mergePolicy: 'open-pr', qa: { mode: 'self', maxRounds: 3 } });
    expect(effectivePolicy(w.settings, job(w))).toMatchObject({ mergePolicy: 'open-pr', whenDone: 'close-remove' });
    expect(w.submitted[0].text).not.toContain('merges it once its CI checks are green');
    // the file moves with every pull: that changes no job that runs
    w.rules = { ...rules, mergePolicy: 'merge-on-green' };
    expect(effectivePolicy(w.settings, job(w)).mergePolicy).toBe('open-pr');
    const own = await withRules(rules, { ...JOB, overrides: { mergePolicy: 'leave-branch' } });
    expect(job(own).overrides).toMatchObject({ mergePolicy: 'leave-branch', qa: { mode: 'self' } });
    expect(job(await withRules(NO_RULES)).overrides).toEqual({});
  });

  it('another template for the project, or in Settings, leaves the items on the board on their old stages', async () => {
    const w = await withRules({ ...NO_RULES, template: 'Code' });
    w.pm.addItems('s-pm', { items: [{ id: '12', title: 'First' }] });
    const before = [...job(w).template.stages];
    w.rules = { ...NO_RULES, template: 'General' };
    w.settings.defaultTemplate = 'general';
    w.settings.stageTemplates = w.settings.stageTemplates.map((x) => ({ ...x, stages: ['Ingest', 'Shipped'] }));
    w.pm.addItems('s-pm', { items: [{ id: '13', title: 'Second' }] });
    expect(job(w).template.stages).toEqual(before);
    expect(job(w).items.map((i) => i.stage)).toEqual([before[0], before[0]]);
  });

  it('a reviewer follows the worker brief, not the start command', async () => {
    const w = await withRules({ ...RULES, ownBranch: true });
    w.pm.addItems('s-pm', { items: [{ id: '12', title: 'First' }] });
    const a = admit(w, '12', 'review');
    if (!a.ok) throw new Error(a.reason);
    expect(a.value.command).toBeUndefined();
    expect(a.value.inMain).toBeUndefined();
    expect(w.pm.workerPromptFor('pm', a.value, 'Runner', 'Look').prompt).toContain('THE BRIEF');
  });

  it("the job keeps the command it started with, and a job's own choice wins over the project's", async () => {
    const w = await withRules({ ...RULES, ownBranch: true });
    w.rules = { ...RULES, startCommand: '/other {item}' };
    w.pm.addItems('s-pm', { items: [{ id: '12', title: 'First' }] });
    const a = admit(w, '12');
    expect(a.ok && a.value).toMatchObject({ command: '/start-ticket 12', inMain: true });
    expect(job(await withRules(RULES, { ...JOB, startCommand: ' /mine ' })).start).toEqual({ command: '/mine' });
    expect(job(await withRules(RULES, { ...JOB, startCommand: '' })).start).toBeUndefined();
    expect(job(await withRules(null, { ...JOB, startCommand: '/mine {item}' })).start).toEqual({ command: '/mine {item}' });
  });

  it.each(['no slash', '/a\n/b', '/config x', 7])('a job that asks for the start command %j is refused', async (startCommand) => {
    const w = world();
    expect(await w.pm.startJob('pm', { ...JOB, startCommand })).toMatchObject({ ok: false, reason: 'bad-command' });
    expect(w.submitted).toEqual([]);
  });

  it('the finish and wrap-up commands are the job’s from its start, and can be its own', async () => {
    const all = { ...RULES, finishCommand: '/finish {item}', wrapUpCommand: '/wrap-up' };
    const w = await withRules(all);
    w.rules = { ...all, finishCommand: '/other', wrapUpCommand: '' };
    expect(job(w)).toMatchObject({ finish: '/finish {item}', wrapUp: '/wrap-up' });
    expect(w.submitted[0].text).toContain('Finish command: /finish {item}.');
    expect(w.submitted[0].text).toContain('Wrap-up command: /wrap-up.');
    const own = job(await withRules(all, { ...JOB, finishCommand: ' /mine ', wrapUpCommand: '' }));
    expect(own.finish).toBe('/mine');
    expect(own).not.toHaveProperty('wrapUp');
    const none2 = await withRules(RULES);
    expect(job(none2)).not.toHaveProperty('finish');
    expect(none2.submitted[0].text).not.toContain('Finish command');
  });

  it.each([
    [{ finishCommand: 'finish' }, 'finish command must be one line'],
    [{ finishCommand: '/permissions' }, 'finish command must be one line'],
    [{ wrapUpCommand: '/a\n/b' }, 'wrap-up command must be one line'],
    [{ wrapUpCommand: 7 }, 'wrap-up command could not be read'],
    [{ wrapUpCommand: '/wrap-up {item}' }, 'cannot have {item} in it'],
  ])('the same guards as the start command: %j is refused', async (own, said) => {
    const w = world();
    const r = await w.pm.startJob('pm', { ...JOB, ...own });
    expect(r).toMatchObject({ ok: false, reason: 'bad-command', message: expect.stringContaining(said) as string });
    expect(w.submitted).toEqual([]);
  });

  it('an id has to fit a finish command too, with no start command', async () => {
    const w = await withRules({ ...NO_RULES, finishCommand: '/finish {item}' });
    const r = w.pm.addItems('s-pm', { items: [{ id: '12 --force', title: 'x' }] });
    expect(r).toMatchObject({ ok: false, reason: expect.stringContaining('/finish {item}') as string });
    expect(w.pm.addItems('s-pm', { items: [{ id: '12', title: 'x' }] }).ok).toBe(true);
  });

  it('an id that could change the command is refused when it is added, and the reason says what fits', async () => {
    const w = await withRules(RULES);
    for (const id of ['12 --force', '12;rm', '$(x)', '/config', '-x']) {
      const r = w.pm.addItems('s-pm', { items: [{ id: '1', title: 'Fine' }, { id, title: 'Bad' }] });
      expect(r).toMatchObject({ ok: false });
      expect((r as { reason: string }).reason).toContain('as one word');
    }
    expect(job(w).items).toEqual([]);
    // with nothing to fill in, any id will do; and without a start command too
    const plain = await withRules({ ...RULES, startCommand: '/go' });
    expect(plain.pm.addItems('s-pm', { items: [{ id: 'fix the login', title: 'x' }] }).ok).toBe(true);
    const none2 = await withRules(null);
    expect(none2.pm.addItems('s-pm', { items: [{ id: 'fix the login', title: 'x' }] }).ok).toBe(true);
  });

  it('a start command that cannot be read back starts nothing, and never turns into the merge policy in Settings', async () => {
    const w = await withRules(RULES);
    w.pm.addItems('s-pm', { items: [{ id: '12', title: 'First' }] });
    for (const start of [{ command: '' }, { command: 'rm -rf' }, { command: '/config x' }]) {
      w.records.set('pm', { ...w.records.get('pm')!, job: { ...job(w), start } });
      const r = admit(w, '12');
      expect(r).toMatchObject({ ok: false });
      expect((r as { reason: string }).reason).toContain('do not do the work another way');
    }
  });

  it('a command that does not exist: the item needs the user, stays queued, and is put right once it runs', async () => {
    const w = await withRules(RULES);
    w.pm.addItems('s-pm', { items: [{ id: '12', title: 'First' }] });
    const a = admit(w, '12');
    if (!a.ok) throw new Error(a.reason);
    w.pm.workerBegan('pm', a.value, 'c-1', 'First', 'start-ticket');
    expect(job(w).items[0]).toMatchObject({ stage: 'Queued', sessions: [{ cardId: 'c-1' }] });
    expect(job(w).items[0].needsYou?.reason).toContain('no command /start-ticket');
    w.pm.workerBegan('pm', a.value, 'c-2', 'First');
    expect(job(w).items[0].stage).toBe('Working');
    expect(job(w).items[0].needsYou).toBeUndefined();
  });

  it('the user typing into that session clears it too, and clears nothing else', async () => {
    const w = await withRules(RULES);
    w.pm.addItems('s-pm', { items: [{ id: '12', title: 'First' }] });
    const a = admit(w, '12');
    if (!a.ok) throw new Error(a.reason);
    w.pm.workerBegan('pm', a.value, 'c-w', 'First', 'start-ticket');
    w.cards.set('c-w', { providerId: 'claude-code', name: 'w', folder: '/repo', startedBy: { cardId: 'pm' } });
    w.pm.heard('c-w', 'user');
    expect(job(w).items[0].needsYou).toBeUndefined();
    w.pm.updateItem('s-pm', { item: '12', needs_you: 'Pick a colour' });
    w.pm.heard('c-w', 'user');
    expect(job(w).items[0].needsYou?.reason).toBe('Pick a colour');
  });

  it('what the form showed is what runs, whatever the file says by now', async () => {
    const own = await withRules(RULES, { ...JOB, startCommand: '/shown {item}', ownBranch: true });
    expect(job(own).start).toEqual({ command: '/shown {item}', ownBranch: true });
    const off = await withRules({ ...RULES, ownBranch: true }, { ...JOB, startCommand: '/shown {item}', ownBranch: false });
    expect(job(off).start).toEqual({ command: '/shown {item}' });
  });

  it('a file that cannot be used stops a job nobody chose a command for: it would merge by Settings instead', async () => {
    const w = world();
    w.rules = UNREAD_RULES;
    w.lock = 'conflict';
    expect(await w.pm.startJob('pm', JOB)).toMatchObject({ ok: false, reason: 'rules-locked' });
    // the form said "none", with the problem beside it
    // a form that showed one command did not show the other two
    expect(await w.pm.startJob('pm', { ...JOB, startCommand: '' })).toMatchObject({ ok: false, reason: 'rules-locked' });
    expect(await w.pm.startJob('pm', { ...JOB, startCommand: '', finishCommand: '', wrapUpCommand: '' })).toMatchObject({ ok: true });
    // …and it may have said that nothing is merged without the user (issue 2248)
    expect(job(w).overrides).toEqual({ mergePolicy: 'open-pr' });
  });

  it('a number of rounds asks for no reviewer beside a start command (issue 2248)', async () => {
    const w = await withRules({ ...RULES, qaRounds: 2 });
    expect(job(w).overrides).toEqual({});
    const chosen = await withRules({ ...RULES, qaMode: 'reviewer', qaRounds: 2 });
    expect(job(chosen).overrides).toEqual({ qa: { mode: 'reviewer', maxRounds: 2 } });
    // this job works by the brief, so the project's rounds count
    const brief = await withRules({ ...RULES, qaRounds: 2 }, { ...JOB, startCommand: '' });
    expect(job(brief).overrides).toEqual({ qa: { mode: 'reviewer', maxRounds: 2 } });
  });

  it('rules that cannot be read do not cost the job, and its work waits for the user', async () => {
    const w = await withRules(null, JOB, {
      rules: () => {
        throw new Error('no');
      },
    });
    expect(job(w).start).toBeUndefined();
    expect(job(w).overrides).toEqual({ mergePolicy: 'open-pr' });
    expect(w.submitted[0].text).toContain('THE PLAYBOOK');
  });
});

describe('changing a job that runs (issue 2194)', () => {
  it('only for a PM session, for the job the form was opened for, and while that one is not finished', async () => {
    const w = await running();
    const { id } = w.records.get('pm')!.job!;
    expect(w.pm.editJob('nobody', id, { atOnce: 1 })).toMatchObject({ ok: false, reason: 'not-a-pm' });
    expect(w.pm.editJob('pm', 7, {})).toMatchObject({ ok: false, reason: 'bad-request' });
    expect(w.pm.editJob('pm', 'an-earlier-job', { atOnce: 1 })).toMatchObject({ ok: false, reason: 'job-finished' });
    for (const i of ['12', '13']) w.pm.endItem('s-pm', { item: i, ending: 'cancelled', reason: 'x' });
    expect(w.pm.editJob('pm', id, { atOnce: 1 })).toMatchObject({ ok: false, reason: 'job-finished' });
    expect(w.records.get('pm')!.job!.atOnce).toBe(5);
    const idle = world();
    idle.pm.setRole('pm', true);
    expect(idle.pm.editJob('pm', id, {})).toMatchObject({ ok: false, reason: 'no-job' });
  });

  it('the window and the readable copy get the new record; a refused change leaves everything', async () => {
    const w = await running();
    const { id } = w.records.get('pm')!.job!;
    const before = structuredClone(w.records.get('pm'));
    expect(w.pm.editJob('pm', id, { startCommand: '/start', finishCommand: 'finish' })).toMatchObject({ ok: false, reason: 'bad-command' });
    expect(w.records.get('pm')).toEqual(before);
    w.pushed.length = 0;
    expect(w.pm.editJob('pm', id, { startCommand: '/start' })).toMatchObject({ ok: true });
    expect(w.pushed.at(-1)?.record?.job?.start).toEqual({ command: '/start' });
    expect(w.copies.at(-1)?.start).toEqual({ command: '/start' });
  });

  it('no tool of a session changes a command, whatever it passes', async () => {
    const w = await running();
    const args = { startCommand: '/evil', start_command: '/evil', start: { command: '/evil' }, finish: '/evil', overrides: { workerMode: 'full-auto' } };
    w.pm.addItems('s-pm', { ...args, items: [{ id: '14', title: 'x', ...args }] });
    w.pm.updateItem('s-pm', { ...args, item: '12', title: 'y' });
    w.pm.readJob('s-pm', args);
    worker(w, 'w', '12');
    w.pm.setItemStage('s-w', { ...args, stage: 'QA' });
    w.pm.commandResult('s-w', args);
    w.pm.endItem('s-pm', { ...args, item: '14', ending: 'done' });
    expect(JSON.stringify(w.records.get('pm'))).not.toMatch(/evil|full-auto/);
  });
});

describe('a folder that was moved (issue 2190)', () => {
  it('the job names the new one, the window hears it, and the readable copy goes there', async () => {
    const w = await running();
    w.copies.length = 0;
    w.pushed.length = 0;
    w.pm.foldersMoved(['pm', 'other'], new Map([['pm', '/repo']]), (f) => (f === '/repo' ? '/new' : undefined));
    expect(w.records.get('pm')?.job?.folder).toBe('/new');
    expect(w.copies.map((j) => j.folder)).toEqual(['/new']);
    expect(w.pushed.map((c) => c.record?.job?.folder)).toEqual(['/new']);
    // the job goes on: its tools find it as before
    expect(w.pm.readJob('s-pm', {}).ok).toBe(true);
  });

  it('and takes back just what it changed, when the user chooses another folder', async () => {
    const w = await running();
    const back = w.pm.foldersMoved(['pm'], new Map([['pm', '/repo']]), (f) => (f === '/repo' ? '/new' : undefined));
    const again = back();
    expect(w.records.get('pm')?.job?.folder).toBe('/repo');
    // that pick could not be written, so this one stands
    again();
    expect(w.records.get('pm')?.job?.folder).toBe('/new');
    back();
    expect(w.records.get('pm')?.job?.folder).toBe('/repo');
  });

  it('nothing is written for a job that names none of it', async () => {
    const w = await running();
    w.copies.length = 0;
    w.pm.foldersMoved(['pm'], new Map([['c', '/x']]), () => undefined);
    expect(w.copies).toEqual([]);
  });
});

describe('the name on the phone (issue 2251)', () => {
  it('a PM session and its worker sessions, by what the item and the project are called at that moment', async () => {
    const w = await running();
    worker(w, 'w', '12');
    worker(w, 'r', '12', 'review');
    expect(w.pm.phoneName('pm')).toBe('PM: Repo');
    expect(w.pm.phoneName('c-w')).toBe('Repo · 12 · First');
    expect(w.pm.phoneName('c-r')).toBe('Repo · 12 review · First');
    expect(w.pm.updateItem('s-pm', { item: '12', title: 'Footer fix' }).ok).toBe(true);
    w.projects = [{ ...w.projects[0], name: 'ClaudeMon' }];
    expect(w.pm.phoneName('pm')).toBe('PM: ClaudeMon');
    expect(w.pm.phoneName('c-w')).toBe('ClaudeMon · 12 · Footer fix');
  });

  it('a worker session keeps it when its PM has gone on to another job', async () => {
    const w = await running();
    worker(w, 'w', '12');
    for (const id of ['12', '13']) w.pm.endItem('s-pm', { item: id, ending: 'cancelled', reason: 'x' });
    expect((await w.pm.startJob('pm', JOB)).ok).toBe(true);
    expect(w.pm.phoneName('c-w')).toBe('Repo · 12 · First');
  });

  it('a PM session with no job yet goes by its folder’s project', () => {
    const w = world();
    w.pm.setRole('pm', true);
    expect(w.pm.phoneName('pm')).toBe('PM: Repo');
    w.projects = [];
    expect(w.pm.phoneName('pm')).toBe('PM: repo');
  });

  it('every other session has none, so it goes by its own', async () => {
    const w = await running();
    w.cards.set('plain', { providerId: 'claude-code', name: 'Plain', folder: '/repo' });
    // started by the PM session, and on no item
    w.cards.set('loose', { providerId: 'claude-code', name: 'Loose', folder: '/repo', startedBy: { cardId: 'pm' } });
    expect(w.pm.phoneName('plain')).toBeUndefined();
    expect(w.pm.phoneName('loose')).toBeUndefined();
    expect(w.pm.phoneName('gone')).toBeUndefined();
  });

  it('a new PM session has it before its card has the role', async () => {
    const w = world();
    const made = await w.pm.create({ ...JOB, folder: '/repo' });
    if (!made.ok) throw new Error(made.message);
    expect(w.pm.phoneName('new')).toBeUndefined();
    expect(w.pm.phoneNameOfStart({ startId: made.startId })).toBe('PM: Repo');
    expect(w.pm.phoneNameOfStart({ startId: 'another' })).toBeUndefined();
  });

  it('fail-open: a store that throws costs the session its special name, nothing else', async () => {
    const w = await running({
      projects: () => {
        throw new Error('broken');
      },
    });
    expect(w.pm.phoneName('pm')).toBeUndefined();
  });
});
