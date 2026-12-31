// The finish command and the wrap-up command (issue 2145): when each is sent,
// how its end is known, and what every way it can go wrong comes to. Sessions
// and the window are plain objects; what follows an outcome is `job-ends.test`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Job, JobItem } from '../../shared/pm';
import { COMMAND_RESULT_TOOL_FULL, ITEM_REASON_MAX } from '../../shared/pm-tools';
import type { SessionStatus } from '../../shared/sessions';
import type { Logger } from '../log/logger';
import type { HookResult } from './job-hooks';
import { COMMAND_LIMIT_MS, ProjectCommands } from './project-commands';

const log = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
const AT = '2026-12-23T10:00:00.000Z';

const session = (cardId: string, purpose: 'work' | 'review' = 'work') => ({ cardId, name: `N-${cardId}`, at: AT, purpose });
const item = (over: Partial<JobItem> = {}): JobItem => ({
  id: '12',
  title: 'First',
  stage: 'Done',
  history: [],
  sessions: [session('w')],
  ending: { kind: 'done', at: AT },
  ...over,
});
const jobWith = (over: Partial<Job> = {}): Job => ({
  id: 'j',
  text: 'x',
  folder: '/repo',
  template: { id: 't', name: 'Simple', stages: ['Queued', 'Done'] },
  atOnce: 1,
  overrides: {},
  state: 'running',
  startedAt: AT,
  items: [],
  finish: '/finish-ticket {item}',
  wrapUp: '/wrap-up',
  ...over,
});

function world() {
  const w = {
    live: new Map<string, { liveId: string; status: SessionStatus }>([
      ['w', { liveId: 's-w', status: 'done' }],
      ['pm', { liveId: 's-pm', status: 'done' }],
    ]),
    userIn: new Set<string>(),
    unsent: false as boolean | null,
    noTask: new Set<string>(),
    otherAi: new Set<string>(),
    has: true as boolean | null,
    held: new Set<string>(),
    wanted: true,
    takes: true,
    sent: [] as { liveId: string; text: string; id: string }[],
    commands: undefined as unknown as ProjectCommands,
    result: undefined as HookResult | undefined,
    /** the status moves first and the event follows, as in the app */
    status(cardId: string, to: SessionStatus): void {
      const s = w.live.get(cardId)!;
      s.status = to;
      w.commands.moved(s.liveId);
    },
    /** the turn that took the last message ends */
    async over(cardId = 'w', failed = false): Promise<void> {
      const { liveId } = w.live.get(cardId)!;
      w.status(cardId, 'done');
      w.commands.ingest(liveId, { type: 'turn-end', failed, label: 'x' });
      w.commands.ingest(liveId, { type: 'prompt-over', ids: [w.sent.at(-1)!.id], failed });
      await tick();
    },
    finish(i: JobItem = item(), job: Job = jobWith()): Promise<HookResult> | undefined {
      const run = w.commands.finishItem({ pmCard: 'pm', job, item: i });
      void run?.then((r) => (w.result = r));
      return run;
    },
    wrapUp(job: Job = jobWith()): Promise<HookResult> | undefined {
      const run = w.commands.wrapUpJob({ pmCard: 'pm', job, wanted: () => w.wanted });
      void run?.then((r) => (w.result = r));
      return run;
    },
    why: (): string => (w.result && !w.result.ok ? w.result.needsYou : ''),
  };
  w.commands = new ProjectCommands({
    live: (cardId) => w.live.get(cardId) ?? null,
    userIsIn: (cardId) => w.userIn.has(cardId),
    unsentIn: () => Promise.resolve(w.unsent),
    isHeld: (liveId) => w.held.has(liveId),
    gotNoTask: (cardId) => w.noTask.has(cardId),
    otherAi: (cardId) => w.otherAi.has(cardId),
    hasCommand: () => Promise.resolve(w.has),
    submit: (liveId, text, id) => {
      if (!w.takes) return false;
      w.sent.push({ liveId, text, id });
      for (const s of w.live.values()) if (s.liveId === liveId) s.status = 'working';
      return true;
    },
    log,
  });
  return w;
}
const tick = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('the finish command', () => {
  it('is the whole message, and the item is finished once its session says the command did its job', async () => {
    const w = world();
    void w.finish();
    await tick();
    expect(w.sent).toEqual([{ liveId: 's-w', text: '/finish-ticket 12', id: expect.stringMatching(/^[\w-]{36}$/) as string }]);
    await w.over();
    // asked in a second message, which is not a command
    expect(w.sent).toHaveLength(2);
    expect(w.sent[1].text).toContain(COMMAND_RESULT_TOOL_FULL);
    expect(w.sent[1].text).toContain('do not call report_to_pm again');
    expect(w.sent[1].id).not.toBe(w.sent[0].id);
    expect(w.commands.commandResult('s-w', { outcome: 'done' })).toEqual({ ok: true, value: { done: true } });
    await tick();
    expect(w.result).toBeUndefined(); // its turn is still running
    await w.over();
    expect(w.result).toEqual({ ok: true });
  });

  it('wakes a session that sleeps, and does without the command when it cannot be woken (issue 2377)', async () => {
    for (const wakes of [true, false]) {
      const w = world();
      const live = w.live.get('w')!;
      w.live.delete('w');
      const asked: string[] = [];
      (w.commands as unknown as { deps: { wake: (c: string) => Promise<void> } }).deps.wake = (cardId) => {
        asked.push(cardId);
        if (wakes) w.live.set('w', live);
        return Promise.resolve();
      };
      void w.finish();
      await tick();
      expect(asked).toEqual(['w']);
      expect(w.sent).toHaveLength(wakes ? 1 : 0);
      if (!wakes) expect(w.why()).not.toBe('');
    }
  });

  it('an item that got another number in the update is finished by the one its project knows (issue 2260)', async () => {
    const w = world();
    void w.finish(item({ id: '12.2', was: '12' }));
    await tick();
    expect(w.sent[0].text).toBe('/finish-ticket 12');
  });

  it('a turn that ends without an error does not count as a command that worked', async () => {
    const w = world();
    void w.finish();
    await tick();
    await w.over();
    await w.over();
    expect(w.why()).toBe('The finish command /finish-ticket 12 ran in the session "N-w", but it did not say whether the command worked');
  });

  it('what the session says is wrong is what the user reads', async () => {
    const w = world();
    void w.finish();
    await tick();
    await w.over();
    expect(w.commands.commandResult('s-w', { outcome: 'needs_user' })).toMatchObject({ ok: false });
    expect(w.commands.commandResult('s-w', { outcome: 'perhaps' })).toMatchObject({ ok: false });
    expect(w.commands.commandResult('s-w', { outcome: 'needs_user', reason: 'The checks\nare red' })).toEqual({ ok: true, value: { done: false } });
    await w.over();
    expect(w.why()).toBe('The finish command stopped: The checks are red');
  });

  it('another turn that ends in that session is not its end', async () => {
    const w = world();
    void w.finish();
    await tick();
    w.commands.ingest('s-w', { type: 'turn-end', failed: false, label: 'x' });
    w.commands.ingest('s-w', { type: 'prompt-over', ids: ['somebody-else'], failed: false });
    w.commands.ingest('s-other', { type: 'prompt-over', ids: [w.sent[0].id], failed: false });
    await tick();
    expect(w.sent).toHaveLength(1);
    expect(w.result).toBeUndefined();
    await w.over();
    expect(w.sent).toHaveLength(2);
  });

  it('an error, or being stopped, needs the user, also when the result names nobody', async () => {
    const w = world();
    void w.finish();
    await tick();
    await w.over('w', true);
    expect(w.why()).toContain('it was stopped, or ended with an error');
    expect(w.sent).toHaveLength(1);

    const unnamed = world();
    void unnamed.finish();
    await tick();
    unnamed.commands.ingest('s-w', { type: 'turn-end', failed: true, label: 'x' });
    await tick();
    expect(unnamed.why()).toContain('ended with an error');
  });

  it('waits until the session is quiet: a command is never put into a running turn', async () => {
    const w = world();
    w.live.get('w')!.status = 'working';
    void w.finish();
    await tick();
    expect(w.sent).toEqual([]);
    w.status('w', 'done');
    await tick();
    expect(w.sent).toHaveLength(1);
  });

  it('looks again right before it sends: a session that began to work meanwhile is waited for', async () => {
    const w = world();
    void w.finish();
    // the checks are under way
    w.status('w', 'working');
    await tick();
    expect(w.sent).toEqual([]);
    w.status('w', 'idle');
    await tick();
    expect(w.sent).toHaveLength(1);
  });

  it.each([
    ['its session is gone', (w: World) => void w.live.delete('w'), 'it is not running'],
    ['the user is in it', (w: World) => void w.userIn.add('w'), 'you are in that session'],
    ['something typed there was not sent', (w: World) => void (w.unsent = true), 'something is in its message box'],
    ['the window does not answer', (w: World) => void (w.unsent = null), 'could not see whether something is in its message box'],
    ['Claude has no such command', (w: World) => void (w.has = false), 'Claude has no command /finish-ticket there'],
    ['nobody can say whether Claude has it', (w: World) => void (w.has = null), 'could not see whether Claude has the command'],
    ['the session does not take it', (w: World) => void (w.takes = false), 'it did not take the command'],
  ])('%s: nothing is sent, and it says so', async (_name, given, said) => {
    const w = world();
    given(w);
    void w.finish();
    await tick();
    expect(w.sent).toEqual([]);
    expect(w.why()).toContain('The finish command /finish-ticket 12 was not run in the session "N-w": ');
    expect(w.why()).toContain(said);
  });

  it('text typed there while the command ran: it is not asked anything', async () => {
    for (const unsent of [true, null]) {
      const w = world();
      void w.finish();
      await tick();
      w.unsent = unsent;
      await w.over();
      expect(w.sent).toHaveLength(1);
      expect(w.why()).toContain('did not ask it how that went');
    }
  });

  it('a session that ends, or is started again, in the middle', async () => {
    const w = world();
    void w.finish();
    await tick();
    w.commands.moved('s-w', true);
    await tick();
    expect(w.why()).toContain('ran in the session "N-w", but it was closed or restarted');

    const again = world();
    again.live.get('w')!.status = 'working';
    void again.finish();
    again.live.set('w', { liveId: 's-w2', status: 'idle' });
    again.commands.moved('s-w');
    await tick();
    expect(again.why()).toContain('was not run');
    expect(again.sent).toEqual([]);
  });

  it('a session the user wrote to meanwhile is not asked anything', async () => {
    const w = world();
    void w.finish();
    await tick();
    w.userIn.add('w');
    await w.over();
    expect(w.sent).toHaveLength(1);
    expect(w.why()).toContain('you wrote to it while the command was running');
  });

  it('a time limit for each step, that stands still while it is asking the user something', async () => {
    const w = world();
    void w.finish();
    await tick();
    await vi.advanceTimersByTimeAsync(COMMAND_LIMIT_MS - 1_000);
    w.status('w', 'needs-permission');
    // the request is held a moment after the status has moved
    w.held.add('s-w');
    w.commands.ingest('s-w', { type: 'permission-request', requestId: 'r', tool: 'Bash', input: {} } as never);
    await vi.advanceTimersByTimeAsync(5 * COMMAND_LIMIT_MS);
    expect(w.result).toBeUndefined();
    w.held.clear();
    w.status('w', 'working');
    await vi.advanceTimersByTimeAsync(COMMAND_LIMIT_MS - 1_000);
    expect(w.result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(w.why()).toContain('it was not finished after 30 minutes');
    // what it says after that is no answer any more
    expect(w.commands.commandResult('s-w', { outcome: 'done' })).toMatchObject({ ok: false });
  });

  it('a session that never gets quiet', async () => {
    const w = world();
    w.live.get('w')!.status = 'working';
    void w.finish();
    await vi.advanceTimersByTimeAsync(COMMAND_LIMIT_MS);
    expect(w.why()).toContain('was not run in the session "N-w": it was busy, or waiting for you, for too long');
    // "needs input" with nothing there to answer: steps that auto mode refused
    const blocked = world();
    blocked.live.get('w')!.status = 'needs-input';
    void blocked.finish();
    await vi.advanceTimersByTimeAsync(COMMAND_LIMIT_MS);
    expect(blocked.why()).toContain('for too long');
  });

  it('runs in the newest session that WORKED on the item, never in a reviewer’s', async () => {
    const w = world();
    w.live.set('w2', { liveId: 's-w2', status: 'idle' });
    w.live.set('r', { liveId: 's-r', status: 'idle' });
    // one that was opened and given nothing to do did no work either
    w.live.set('empty', { liveId: 's-empty', status: 'idle' });
    w.noTask.add('empty');
    void w.finish(item({ sessions: [session('w'), session('w2'), session('empty'), session('r', 'review')] }));
    await tick();
    expect(w.sent.map((s) => s.liveId)).toEqual(['s-w2']);
  });

  it('is skipped at once when there is none, or no session worked on the item', () => {
    const w = world();
    const none = jobWith();
    delete none.finish;
    expect(w.finish(item(), none)).toBeUndefined();
    expect(w.finish(item({ sessions: [] }))).toBeUndefined();
    expect(w.finish(item({ sessions: [session('r', 'review')] }))).toBeUndefined();
  });

  it.each([
    ['', '12', 'cannot be read any more'],
    ['/permissions {item}', '12', 'cannot be used here'],
    ['/finish {item}', '12 && del', 'cannot be used here'],
  ])('%j for item %j is never sent', async (finish, id, said) => {
    const w = world();
    void w.finish(item({ id }), jobWith({ finish }));
    await tick();
    expect(w.sent).toEqual([]);
    expect(w.why()).toContain(said);
  });
});

type World = ReturnType<typeof world>;

describe('command_result', () => {
  it('is refused from a session that was not asked, and before the command is over', async () => {
    const w = world();
    expect(w.commands.commandResult('s-w', { outcome: 'done' })).toMatchObject({ ok: false });
    void w.finish();
    await tick();
    expect(w.commands.commandResult('s-w', { outcome: 'done' })).toMatchObject({ ok: false });
    await w.over();
    expect(w.commands.commandResult('s-other', { outcome: 'done' })).toMatchObject({ ok: false });
    expect(w.commands.commandResult('s-w', { outcome: 'done' })).toMatchObject({ ok: true });
  });

  it('"done" no longer counts once the turn is stopped, or a second answer cannot be read', async () => {
    const w = world();
    void w.finish();
    await tick();
    await w.over();
    w.commands.commandResult('s-w', { outcome: 'done' });
    await w.over('w', true);
    expect(w.why()).toContain('it was stopped, or ended with an error');

    const again = world();
    void again.finish();
    await tick();
    await again.over();
    again.commands.commandResult('s-w', { outcome: 'done' });
    expect(again.commands.commandResult('s-w', { outcome: 'needs_user' })).toMatchObject({ ok: false });
    await again.over();
    expect(again.why()).toContain('did not say whether the command worked');
  });

  it('a long reason fits with the words in front of it', async () => {
    const w = world();
    void w.finish();
    await tick();
    await w.over();
    w.commands.commandResult('s-w', { outcome: 'needs_user', reason: 'x'.repeat(900) });
    await w.over();
    expect(w.why().length).toBeLessThanOrEqual(ITEM_REASON_MAX);
  });
});

describe('the wrap-up command', () => {
  it('runs in the PM session once its turn is over, and is not asked about', async () => {
    const w = world();
    w.live.get('pm')!.status = 'working'; // it is still in its `end_item` call
    void w.wrapUp();
    await tick();
    expect(w.sent).toEqual([]);
    w.status('pm', 'done');
    await tick();
    expect(w.sent.map((s) => [s.liveId, s.text])).toEqual([['s-pm', '/wrap-up']]);
    await w.over('pm');
    expect(w.sent).toHaveLength(1);
    expect(w.result).toMatchObject({ ok: true, note: expect.stringContaining('/wrap-up') as string });
  });

  it('what the user is typing in the PM session does not stop it: nothing there is closed', async () => {
    const w = world();
    w.unsent = true;
    w.userIn.add('pm');
    void w.wrapUp();
    await tick();
    expect(w.sent).toHaveLength(1);
  });

  it.each([
    ['no such command', (w: World) => void (w.has = false), 'Claude has no command /wrap-up there'],
    ['a PM on another AI (issue 2345)', (w: World) => void w.otherAi.add('pm'), 'because this PM is on another AI'],
    ['the PM session is not running', (w: World) => void w.live.delete('pm'), 'it is not running'],
  ])('%s: said to the PM session', async (_name, given, said) => {
    const w = world();
    given(w);
    void w.wrapUp();
    await tick();
    expect(w.why()).toContain('The wrap-up command /wrap-up was not run in the PM\'s session');
    expect(w.why()).toContain(said);
  });

  it('is not sent any more once the job was opened again while it waited', async () => {
    const w = world();
    w.live.get('pm')!.status = 'working';
    void w.wrapUp();
    w.wanted = false;
    w.status('pm', 'done');
    await tick();
    expect(w.sent).toEqual([]);
    expect(w.result).toMatchObject({ ok: false });
  });

  it('one that failed, one with an item in it, and none at all', async () => {
    const w = world();
    void w.wrapUp();
    await tick();
    await w.over('pm', true);
    expect(w.why()).toContain('ended with an error');
    void w.wrapUp(jobWith({ wrapUp: '/wrap-up {item}' }));
    await tick();
    expect(w.why()).toContain('cannot be used here');
    const none = jobWith();
    delete none.wrapUp;
    expect(w.wrapUp(none)).toBeUndefined();
  });

  it('a job that is finished a second time: the newer run is the one that counts', async () => {
    const w = world();
    const first = w.wrapUp();
    await tick();
    const second = w.wrapUp();
    await tick();
    expect(await first).toMatchObject({ ok: false });
    w.status('pm', 'done');
    await tick();
    await w.over('pm');
    expect(await second).toMatchObject({ ok: true });
  });

  it('two jobs of one PM that finish together: one after the other, and both run to their end (issue 2254)', async () => {
    const w = world();
    const first = w.wrapUp(jobWith({ id: 'one', wrapUp: '/wrap-one' }));
    const second = w.wrapUp(jobWith({ id: 'two', wrapUp: '/wrap-two' }));
    await tick();
    expect(w.sent.map((s) => s.text)).toEqual(['/wrap-one']);
    await w.over('pm');
    expect(await first).toMatchObject({ ok: true });
    await tick();
    expect(w.sent.map((s) => s.text)).toEqual(['/wrap-one', '/wrap-two']);
    await w.over('pm');
    expect(await second).toMatchObject({ ok: true });
  });
});

it('a quit says nothing: the next start does', async () => {
  const w = world();
  void w.finish();
  await tick();
  w.commands.stop();
  w.commands.moved('s-w', true);
  await vi.advanceTimersByTimeAsync(2 * COMMAND_LIMIT_MS);
  expect(w.result).toBeUndefined();
});

describe('an item whose session is on another AI (issue 2344)', () => {
  it('its finish command is not sent there: the item waits for the user, who reads why', async () => {
    vi.useFakeTimers();
    const w = world();
    w.otherAi.add('w');
    await w.finish();
    expect(w.sent).toEqual([]);
    expect(w.why()).toContain('/finish-ticket');
    expect(w.why()).toContain('The command /finish-ticket only works on Claude Code.');
    // ...and what to do now
    expect(w.why()).toContain('move that session to Claude Code with its AI chip and send it /finish-ticket 12.');
    expect(w.why()).toContain('tell the PM to go on');
  });

  it('a wrap-up command runs in the PM session, which is on Claude', async () => {
    vi.useFakeTimers();
    const w = world();
    w.otherAi.add('w');
    void w.wrapUp();
    await tick();
    expect(w.sent.map((s) => s.liveId)).toEqual(['s-pm']);
  });
});
