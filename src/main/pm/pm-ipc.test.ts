// The PM channels (issue 2143) over a REAL store and real files: what the
// window sets is what a relaunch reads.
import { describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { tempDir } from '../../test-temp-dirs';
import { PM_SETTINGS_KEYS, pmDefaults, type PmSettings, type PmSettingsSave, type PmTextSave } from '../../shared/pm';
import { CHANNEL_CAPABILITIES } from '../../shared/ipc/capabilities';
import type { IpcBroker } from '../ipc/broker';
import type { Logger } from '../log/logger';
import { WorkspaceStore } from '../workspace/store';
import { withPmStarts } from './card-starts';
import { registerPmIpc } from './pm-ipc';
import type { PmSessions } from './pm-sessions';
import { PmRulesFiles } from './pm-rules-file';
import { PmTexts } from './pm-texts';
import { NO_RULES, type PmRulesFile, type PmRulesSave } from '../../shared/pm-rules';

const log = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;

function harness(dir = tempDir('sb-pm-')) {
  const store = new WorkspaceStore(path.join(dir, 'workspace.json'));
  store.load();
  const handlers = new Map<string, (...a: unknown[]) => unknown>();
  const pushed: PmSettings[] = [];
  const pm = {
    all: vi.fn(() => []),
    firstMessage: vi.fn(() => ({ ok: true, startId: 's' })),
    aiRefusal: vi.fn((): Promise<unknown> => Promise.resolve(undefined)),
    setAtOnce: vi.fn(() => ({ ok: true })),
    control: vi.fn(() => ({ ok: true })),
    controlProject: vi.fn(() => Promise.resolve({ ok: true, done: [], left: [], refused: [], asked: 0 })),
  };
  const pms = {
    add: vi.fn(() => Promise.resolve({ ok: true as const, cardId: 'c' })),
    make: vi.fn(() => Promise.resolve({ ok: true as const })),
    unmake: vi.fn(() => ({ ok: true as const })),
    remove: vi.fn(() => ({ ok: true as const })),
  };
  const openFile = vi.fn((_file: string, where: string) => where === 'folder');
  const resolve = vi.fn((ref: string) => ({ ok: false as const, reason: 'not-found' as const, message: ref }));
  registerPmIpc({
    broker: { handle: (c: string, fn: (...a: unknown[]) => unknown) => handlers.set(c, fn) } as unknown as IpcBroker,
    pm: pm as unknown as PmSessions,
    pms,
    texts: new PmTexts(path.join(dir, 'pm-sessions'), log),
    rules: new PmRulesFiles(() => [{ id: 'p', name: 'Repo', primaryPath: path.join(dir, 'repo') }], log),
    handOver: { queries: { resolve, sessionContext: resolve } },
    store,
    pushSettings: (s) => pushed.push(s),
    openFile,
    log,
  });
  const call = <T>(channel: string, ...args: unknown[]): T => handlers.get(channel)!({}, ...args) as T;
  return { dir, store, handlers, pushed, pm, pms, call, openFile, resolve };
}

/** One value per setting that is not its default. */
const OTHER: PmSettings = {
  stageTemplates: [{ id: 'mine', name: 'Mine', stages: ['Ingest', 'Shipped'] }],
  atOnce: 2,
  pm: { model: 'sonnet', effort: 'low' },
  worker: { model: 'haiku', effort: '' },
  light: { model: 'haiku', effort: 'low' },
  mergePolicy: 'leave-branch',
  qa: { mode: 'self', maxRounds: 1 },
  workerMode: 'ask',
  slowDown: { on: false, percent: 70 },
  sleepFinished: false,
  boardLayout: 'columns',
  defaultTemplate: 'mine',
  whenDone: 'keep',
  whenFailed: 'close-keep',
};

it('what the user asks for about a project’s PMs goes to where they are kept, as it came (issue 2352)', async () => {
  const h = harness();
  expect(await h.call('pm:add', 'p', { name: 'Docs' })).toEqual({ ok: true, cardId: 'c' });
  expect(h.pms.add).toHaveBeenCalledWith('p', { name: 'Docs' });
  await h.call('pm:make', 'a');
  h.call('pm:unmake', 'b');
  h.call('pm:remove', 7);
  expect([h.pms.make, h.pms.unmake, h.pms.remove].map((f) => f.mock.calls)).toEqual([[['a']], [['b']], [[7]]]);
});

describe('a conversation for the PM (issue 2259)', () => {
  it('answers a refusal for a session that is gone, for no session at all, and for a reader that breaks', () => {
    const h = harness();
    expect(h.call('pm:handOver', 'live-1')).toEqual({ ok: false, reason: 'gone' });
    expect(h.resolve).toHaveBeenLastCalledWith('live-1');
    expect(h.call('pm:handOver', { id: 'x' })).toEqual({ ok: false, reason: 'gone' });
    h.resolve.mockImplementation(() => {
      throw new Error('disk');
    });
    expect(h.call('pm:handOver', 'live-1')).toEqual({ ok: false, reason: 'unreadable' });
  });
});

describe('the settings through IPC', () => {
  it('every one is set, survives a relaunch, and resets', () => {
    const h = harness();
    for (const key of PM_SETTINGS_KEYS) {
      const got = h.call<PmSettingsSave>('pm:setSettings', { [key]: OTHER[key] });
      expect(got.refused, key).toEqual([]);
      expect(got.settings[key], key).toEqual(OTHER[key]);
      expect(h.pushed.at(-1)?.[key], key).toEqual(OTHER[key]);
    }
    h.store.save();
    const again = harness(h.dir);
    expect(again.call('pm:getSettings')).toEqual(OTHER);
    // one at a time...
    expect(again.call<PmSettings>('pm:resetSettings', ['atOnce'])).toEqual({ ...OTHER, atOnce: 5 });
    // ...and all of them; the user's own stage template is kept
    const all = again.call<PmSettings>('pm:resetSettings');
    expect({ ...all, stageTemplates: [] }).toEqual({ ...pmDefaults(), stageTemplates: [] });
    expect(all.stageTemplates.map((t) => t.name)).toEqual(['Code', 'General', 'Simple', 'Mine']);
    again.store.save();
    expect(harness(h.dir).call('pm:getSettings')).toEqual(all);
  });

  it('a bad value is named and changes nothing; a reset of nothing real resets nothing', () => {
    const h = harness();
    h.call('pm:setSettings', { atOnce: 3 });
    expect(h.call('pm:setSettings', { atOnce: 'x', mergePolicy: 'open-pr' })).toMatchObject({
      refused: ['atOnce'],
      settings: { atOnce: 3, mergePolicy: 'open-pr' },
    });
    expect(h.call('pm:setSettings', null)).toMatchObject({ refused: [], settings: { atOnce: 3 } });
    for (const keys of [[], ['nope'], 'atOnce']) expect(h.call('pm:resetSettings', keys)).toMatchObject({ atOnce: 3 });
  });
});

it('the two texts: read, saved, refused and put back', () => {
  const h = harness();
  const [playbook, brief] = h.call<{ key: string; text: string; builtIn: boolean }[]>('pm:getTexts');
  expect([playbook.key, brief.key]).toEqual(['playbook', 'workerBrief']);
  expect(playbook.builtIn).toBe(true);
  expect(h.call<PmTextSave>('pm:setText', 'playbook', '# Mine')).toMatchObject({ saved: true, text: { text: '# Mine', builtIn: false } });
  expect(h.call<PmTextSave>('pm:setText', 'playbook', 4)).toMatchObject({ saved: false, text: { text: '# Mine' } });
  expect(h.call<PmTextSave>('pm:resetText', 'playbook')).toMatchObject({ saved: true, text: { text: playbook.text, builtIn: true } });
  // told what the window had been showing, a file that has moved on is not written
  expect(h.call<PmTextSave>('pm:setText', 'playbook', '# Late', '# Mine')).toMatchObject({ saved: false, changed: true });
  expect(h.call<PmTextSave>('pm:setText', 'playbook', '# Next', playbook.text)).toMatchObject({ saved: true, text: { text: '# Next' } });
  expect(h.call<PmTextSave>('pm:resetText', 'playbook', '# Mine')).toMatchObject({ saved: false, changed: true, text: { text: '# Next' } });
  expect(h.call('pm:setText', '../evil', 'x')).toBeNull();
  expect(h.call('pm:resetText', undefined)).toBeNull();
});

it('a text is opened outside the app by its key, never by a path', () => {
  const h = harness();
  const file = path.join(h.dir, 'pm-sessions', 'worker-brief.md');
  expect(h.call('pm:openText', 'workerBrief', 'folder')).toBe('opened');
  expect(h.openFile).toHaveBeenLastCalledWith(file, 'folder');
  expect(h.call('pm:openText', 'workerBrief', 'anything else')).toBe('no-editor');
  expect(h.openFile).toHaveBeenLastCalledWith(file, 'editor');
  expect(h.call('pm:openText', 'C:/Windows/notepad.exe', 'editor')).toBe('no-file');
  expect(h.openFile).toHaveBeenCalledTimes(2);
});

it('the asks go to the PM module as they came, and every channel has a capability', async () => {
  const h = harness();
  expect(await h.call('pm:firstMessage', 'c', 'Do it')).toEqual({ ok: true, startId: 's' });
  expect(h.pm.firstMessage).toHaveBeenCalledWith('c', 'Do it');
  // its AI is looked at first (issue 2345)
  h.pm.aiRefusal.mockResolvedValueOnce({ ok: false, reason: 'other-ai' });
  expect(await h.call('pm:firstMessage', 'c', 'Again')).toEqual({ ok: false, reason: 'other-ai' });
  expect(h.pm.firstMessage).toHaveBeenCalledTimes(1);
  h.call('pm:setAtOnce', 'c', 3);
  h.call('pm:control', 'c', 'pause');
  expect(h.pm.setAtOnce).toHaveBeenCalledWith('c', 3);
  expect(h.pm.control).toHaveBeenCalledWith('c', 'pause');
  expect(h.call('pm:all')).toEqual([]);
  for (const channel of h.handlers.keys()) expect(CHANNEL_CAPABILITIES).toHaveProperty([channel]);
});

describe('two kinds of held start, asked as one', () => {
  function pair(sleep?: Record<string, (...a: never[]) => unknown>, schedules?: Record<string, (...a: never[]) => unknown>) {
    const calls: string[] = [];
    const say = (who: string) => (...a: unknown[]) => void calls.push(`${who} ${a.map(String).join(' ')}`);
    const started = {
      peek: (id: unknown) => (id === 'theirs' ? { startId: 'theirs', prompt: 'x' } : undefined),
      claim: say('started.claim'),
      began: say('started.began'),
      statusChanged: say('started.status'),
      ended: say('started.ended'),
      cardClosing: say('started.closing'),
      askedToClose: (id: string) => id === 'asked',
      opened: say('started.opened'),
      onBuildClaim: say('started.build'),
    };
    const pm = {
      peek: (id: unknown) => (id === 'mine' ? { startId: 'mine', prompt: 'y' } : undefined),
      claim: (id: string) => id === 'mine',
      began: (id: string) => id === 'mine',
      cardClosing: say('pm.closing'),
      itemClosedWith: (id: string) => `item of ${id}`,
      itemMovedOn: (id: string) => id === 'over',
      statusChanged: say('pm.status'),
      startAnswered: say('pm.answered'),
      ended: say('pm.ended'),
      cardOpened: say('pm.opened'),
      isIdle: (id: string) => id === 'idle',
      waitsFor: (id: string) => (id === 'shut' ? 2 : 0),
      holdOn: (id: string) => (id === 'held' ? ('paused' as const) : undefined),
      standingFor: (id: string) => (id === 'c' ? 'You are the PM' : undefined),
      isPm: (id: string) => id === 'c',
      aiMoved: say('pm.aiMoved'),
      noPmOn: () => Promise.resolve('signed-out' as const),
      movedWords: (id: string, ai?: { name: string }, had = '') => `${id} on ${ai?.name ?? 'Claude'}${had}`,
      phoneNameOfStart: (held: { startId: string }) => (held.startId === 'mine' ? 'PM: Repo' : undefined),
    };
    return { calls, both: withPmStarts(started as never, pm, { started: say('waker.started') }, sleep as never, schedules as never, {
        refusals: { opened: () => undefined },
        modes: { cap: (_pm, want) => want ?? 'ask', moved: () => undefined, picked: () => undefined },
        ais: { limited: () => true, words: (ai) => (ai === 'codex' ? { name: 'Codex' } : undefined) },
        held: { held: (id) => (id === 'no-ai' ? { why: 'missing', ai: 'X' } : undefined), look: say('held.look') },
      }) };
  }

  it('a session that has begun is said to whoever waits for it, and to the PM side', () => {
    const { calls, both } = pair();
    both.opened?.('c', 's', true);
    expect(calls).toEqual(['waker.started c s true', 'started.opened c s', 'pm.opened c true', 'held.look ']);
  });

  it('whether a card is a PM, what its AI could be, and that it moved, are the PM side alone (issue 2345)', async () => {
    const { calls, both } = pair();
    expect([both.isPmCard?.('c'), both.isPmCard?.('w')]).toEqual([true, false]);
    expect(await both.noPmOn?.('codex')).toBe('signed-out');
    both.pmMoved?.('c', 'claude-code', true);
    expect(calls).toEqual(['pm.aiMoved c claude-code true']);
  });

  it('one whose AI cannot be used now is held, whatever else holds it (issue 2344)', () => {
    const { both } = pair();
    expect([both.sleepHold?.('no-ai'), both.sleepHold?.('held'), both.sleepHold?.('c')]).toEqual(['held', 'paused', undefined]);
  });

  it('what a moved worker session is told is asked with the words of the AI it is on now (issue 2344)', () => {
    const { both } = pair();
    expect(both.movedWords?.('w', 'codex')).toBe('w on Codex');
    expect(both.movedWords?.('w', 'claude-code')).toBe('w on Claude');
    // with what it was told so far, which a start command's session keeps
    expect(both.movedWords?.('w', 'codex', ', told before')).toBe('w on Codex, told before');
  });

  it('a PM nobody has written to, and what a PM is told, are its own to say (issue 2254)', () => {
    const { both } = pair();
    expect([both.isIdlePm?.('idle'), both.isIdlePm?.('c')]).toEqual([true, false]);
    expect([both.waitsFor?.('shut'), both.waitsFor?.('c')]).toEqual([2, 0]);
    expect([both.pmStanding?.('c'), both.pmStanding?.('x')]).toEqual(['You are the PM', undefined]);
  });

  it('a sleeping card (issue 2377): what is in its way is the PM side\'s to say, a start that is answered and what it had set go to who keeps them', () => {
    const calls: unknown[] = [];
    const say = (what: string) => (...a: unknown[]) => void calls.push([what, ...a]);
    const { both } = pair({ opened: say('sleep.opened'), ended: say('sleep.ended'), mayStart: () => false, allow: say('sleep.allow'), startAnswered: say('sleep.answered') }, { opened: say('schedules.opened') });
    expect([both.sleepHold?.('held'), both.sleepHold?.('c')]).toEqual(['paused', undefined]);
    both.cardAnswered?.('c');
    both.opened?.('c', 'l', true);
    expect(calls).toEqual([
      ['sleep.answered', 'c'],
      ['schedules.opened', 'l', true],
      ['sleep.opened', 'c', 'l'],
    ]);
  });

  it('a start that is answered is said to the PM side, which may take the next first message', () => {
    const { calls, both } = pair();
    both.startAnswered?.('mine');
    expect(calls).toEqual(['pm.answered mine']);
  });

  it('each start goes to the one that made it', () => {
    const { calls, both } = pair();
    expect(both.peek('mine')?.prompt).toBe('y');
    expect(both.peek('theirs')?.prompt).toBe('x');
    expect(both.peek('nobody')).toBeUndefined();
    // what the phone lists it under goes with the start (issue 2251)
    expect(both.peek('mine')?.phoneName).toBe('PM: Repo');
    expect(both.peek('theirs')).not.toHaveProperty('phoneName');
    both.claim('mine');
    both.began('mine', 'c', 's', true);
    expect(calls).toEqual([]);
    both.claim('theirs');
    both.began('theirs', 'c', 's', true, ['p']);
    expect(calls).toEqual(['started.claim theirs', 'started.began theirs c s true p']);
  });

  it('a session’s life is passed on, and a closing card is told to both', () => {
    const { calls, both } = pair();
    both.statusChanged('s', 'done');
    both.ended('s', 'restarted');
    both.cardClosing('c');
    both.onBuildClaim(String);
    expect(calls.map((c) => c.split(' ')[0])).toEqual([
      'started.status', 'pm.status', 'started.ended', 'pm.ended', 'started.closing', 'pm.closing', 'started.build',
    ]);
  });

  it('the starter hears why a session ended; the PM side whether the app ended it (issue 2223)', () => {
    const { calls, both } = pair();
    both.ended('s');
    both.ended('s', 'closed');
    expect(calls).toEqual(['started.ended s undefined', 'pm.ended s false', 'started.ended s closed', 'pm.ended s true']);
  });

  it('a close the user made ends an item; one its starter asked for ends none (issue 2223)', () => {
    const { calls, both } = pair();
    both.cardClosing('c');
    both.cardClosing('asked');
    expect(calls).toEqual(['started.closing c item of c false', 'pm.closing c true', 'started.closing asked undefined false', 'pm.closing asked false']);
  });
});

describe("a project's rules", () => {
  it('are read and written by project', () => {
    const h = harness();
    const repo = path.join(h.dir, 'repo');
    fs.mkdirSync(repo);
    expect(h.call('pm:getRules', 'gone')).toBeNull();
    expect(h.call('pm:setRules', 'gone', NO_RULES, '')).toBeNull();
    const none = h.call<PmRulesFile>('pm:getRules', 'p');
    expect(none).toMatchObject({ exists: false, rules: NO_RULES });
    // nothing is made by looking, and there is nothing to open yet
    expect(h.call('pm:openRules', 'p', 'editor')).toBe('no-file');
    expect(fs.readdirSync(repo)).toEqual([]);
    const saved = h.call<PmRulesSave>('pm:setRules', 'p', { ...NO_RULES, startCommand: '/go {item}' }, none.text);
    expect(saved).toMatchObject({ saved: true, file: { exists: true, rules: { startCommand: '/go {item}' } } });
    expect(h.call('pm:openRules', 'p', 'folder')).toBe('opened');
    expect(h.call('pm:openRules', 'p', 'editor')).toBe('no-editor');
    expect(h.openFile).toHaveBeenLastCalledWith(saved.file.path, 'editor');
  });
});
