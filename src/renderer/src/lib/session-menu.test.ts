// The tab menu's own rules (#1281) that need no component to state.
import { describe, it, expect } from 'vitest';
import { conversationMenuItems, revealLabelKey, sessionMenuItems, sessionTabMenuItems } from './session-menu';
import { resetStartedForTest, setFinishedCloser, setStartedBy, setStarterOpener } from './started-sessions';
import { sessionStore } from '../store/session-store';

const t = (key: string): string => key;
const noop = (): void => {};
const RUNS = { diff: noop, rename: noop, pin: noop, close: noop, seen: noop, move: noop, copy: noop };
const FACTS = {
  session: { id: 's', title: 's', status: 'idle' },
  groups: [],
  pinned: false,
  finished: false,
};

describe('the tab menu (issue 1281)', () => {
  it('names the file manager the way the platform does', () => {
    expect(revealLabelKey('win32')).toBe('tabMenu.revealWindows');
    expect(revealLabelKey('darwin')).toBe('tabMenu.revealMac');
    expect(revealLabelKey('linux')).toBe('tabMenu.revealOther');
    expect(revealLabelKey(undefined)).toBe('tabMenu.revealOther');
  });

  it('puts Fork straight after Duplicate, so the difference is visible', () => {
    const ids = sessionTabMenuItems(
      FACTS,
      RUNS,
      { duplicate: noop, fork: noop, popOut: { poppedOut: false, run: noop }, closeOthers: { can: true, run: noop } },
      t
    ).map((i) => i.id);
    expect(ids.slice(0, 3)).toEqual(['rename', 'duplicate', 'fork']);
  });

  it('hides what can never apply: no folder means no Duplicate, Copy path or Reveal', () => {
    const ids = sessionTabMenuItems(
      FACTS,
      RUNS,
      { popOut: { poppedOut: false, run: noop }, closeOthers: { can: false, run: noop } },
      t
    ).map((i) => i.id);
    expect(ids).not.toContain('duplicate');
    expect(ids).not.toContain('copy-path');
    expect(ids).not.toContain('reveal');
    expect(ids.at(-1)).toBe('close');
  });
});

describe('group moves for a session in a project (#1637 review)', () => {
  const groups = [{ id: 'g1', name: 'Group', color: 'var(--muted)' }] as never;
  it('offers the moves to a session that is not in a project', () => {
    const ids = sessionMenuItems({ ...FACTS, groups }, RUNS, t).map((i) => i.id);
    expect(ids).toContain('move:g1');
    expect(ids).toContain('move:none');
  });
  it('offers none to a session its project places', () => {
    const ids = sessionMenuItems({ ...FACTS, groups, inProject: true }, RUNS, t).map((i) => i.id);
    expect(ids.some((id) => id.startsWith('move:'))).toBe(false);
  });
});

describe('the conversation items (issue 1694)', () => {
  const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const tr = (key: string, vars?: Record<string, unknown>): string =>
    vars ? `${key}(${JSON.stringify(vars)})` : key;
  const items = (conversation?: Parameters<typeof conversationMenuItems>[0]) => {
    const copied: string[] = [];
    const out = conversationMenuItems(conversation, { copy: (s) => copied.push(s) }, tr);
    for (const i of out) i.run();
    return { byId: Object.fromEntries(out.map((i) => [i.id, i])), copied };
  };

  it('sit between Pin and Close in the lists', () => {
    const ids = sessionMenuItems(FACTS, RUNS, t).map((i) => i.id);
    expect(ids.slice(ids.indexOf('pin'), ids.indexOf('close') + 1)).toEqual(['pin', 'copy-id', 'copy-resume', 'close']);
  });

  it('no conversation: both dimmed, both say why, a run copies nothing', () => {
    const { byId, copied } = items(undefined);
    for (const k of ['copy-id', 'copy-resume']) {
      expect(byId[k]).toMatchObject({ can: false, title: 'rail.menuNoConversation' });
    }
    expect(copied).toEqual([]);
  });

  it('a PowerShell line says so in its tooltip', () => {
    const cmd = `Set-Location -LiteralPath 'C:\\p'; if ($?) { claude --resume ${ID} }`;
    const { byId, copied } = items({ id: ID, resumeCommand: cmd, shell: 'powershell' });
    expect(byId['copy-id']).toMatchObject({ can: true, title: ID });
    expect(byId['copy-resume']).toMatchObject({
      can: true,
      title: `rail.menuResumeForPowerShell(${JSON.stringify({ command: cmd })})`,
    });
    expect(copied).toEqual([ID, cmd]);
  });

  it('each reason for no command has its own words', () => {
    expect(items({ id: ID, noCommand: 'ai' }).byId['copy-resume']).toMatchObject({ can: false, title: 'rail.menuResumeNoAi' });
    expect(items({ id: ID, noCommand: 'folder' }).byId['copy-resume']).toMatchObject({
      can: false,
      title: 'rail.menuResumeNoFolder',
    });
    expect(items({ id: ID, noCommand: 'id' }).byId['copy-resume']).toMatchObject({ can: false, title: 'rail.menuResumeNoId' });
    expect(items({ id: ID, noCommand: 'cmd' }).byId['copy-resume']).toMatchObject({ can: false, title: 'rail.menuResumeNoCmd' });
    expect(items({ id: ID, noCommand: 'cmd' }).byId['copy-id']).toMatchObject({ can: true, title: ID });
    // and the id still copies in every one of them
    expect(items({ id: ID, noCommand: 'ai' }).copied).toEqual([ID]);
  });
});

describe('Close finished worker sessions (issue 1844)', () => {
  const starter = { ...FACTS, session: { id: 'orch', title: 'orch', status: 'idle' } };

  it('is absent for a session with no finished workers, and when nothing can run it', () => {
    resetStartedForTest();
    expect(sessionMenuItems(starter, RUNS, t).map((i) => i.id)).not.toContain('close-workers');
    setFinishedCloser(noop);
    expect(sessionMenuItems(starter, RUNS, t).map((i) => i.id)).not.toContain('close-workers');
    resetStartedForTest();
  });

  it('is offered on the starter, straight after Close session, and runs for that starter', () => {
    resetStartedForTest();
    sessionStore.setSessions([
      { id: 'orch', title: 'orch', status: 'idle', liveId: 'l0' },
      { id: 'w1', title: 'w1', status: 'suspended' },
    ] as never);
    setStartedBy({ cardId: 'w1', startedBy: { cardId: 'orch', name: 'orch', at: 'x' } });
    const ran: string[] = [];
    setFinishedCloser((id) => ran.push(id));
    const items = sessionMenuItems(starter, RUNS, t);
    const ids = items.map((i) => i.id);
    expect(ids[ids.indexOf('close') + 1]).toBe('close-workers');
    items.find((i) => i.id === 'close-workers')?.run();
    expect(ran).toEqual(['orch']);
    // the worker's own menu does not have it
    const worker = { ...FACTS, session: { id: 'w1', title: 'w1', status: 'suspended' } };
    expect(sessionMenuItems(worker, RUNS, t).map((i) => i.id)).not.toContain('close-workers');
    // the tab's menu carries it too, after Close
    const tab = sessionTabMenuItems(
      starter,
      RUNS,
      { popOut: { poppedOut: false, run: noop }, closeOthers: { can: false, run: noop } },
      t
    ).map((i) => i.id);
    expect(tab[tab.indexOf('close') + 1]).toBe('close-workers');
    sessionStore.setSessions([]);
    resetStartedForTest();
  });
});

// Issue 1821: the "started by" line on a row is a click target inside the
// row's own button, which the keyboard cannot land on. The menu is the way.
describe('Go to the session that started this (issue 1821)', () => {
  const worker = { ...FACTS, session: { id: 'w1', title: 'w1', status: 'idle' } };

  it('is absent for a session a person started', () => {
    resetStartedForTest();
    expect(sessionMenuItems(worker, RUNS, t).map((i) => i.id)).not.toContain('go-starter');
  });

  it('is on a started session, before Close, names the starter and opens it', () => {
    resetStartedForTest();
    sessionStore.setSessions([
      { id: 'orch', title: 'orch', status: 'idle', liveId: 'l0' },
      { id: 'w1', title: 'w1', status: 'idle', liveId: 'l1' },
    ] as never);
    setStartedBy({ cardId: 'w1', startedBy: { cardId: 'orch', name: 'Orchestrator', at: 'x' } });
    const opened: string[] = [];
    setStarterOpener((id) => opened.push(id));
    const items = sessionMenuItems(worker, RUNS, t);
    const ids = items.map((i) => i.id);
    expect(ids[ids.indexOf('close') - 1]).toBe('go-starter');
    const item = items.find((i) => i.id === 'go-starter');
    expect(item?.can).toBe(true);
    expect(item?.label).toBe('started.goToStarter');
    expect(item?.title).toBe('started.goToStarterHint');
    item?.run();
    expect(opened).toEqual(['orch']);
    // the tab's menu has it too (a popped-out tab has no list beside it)
    const tab = sessionTabMenuItems(
      worker,
      RUNS,
      { popOut: { poppedOut: false, run: noop }, closeOthers: { can: false, run: noop } },
      t
    ).map((i) => i.id);
    expect(tab).toContain('go-starter');
    sessionStore.setSessions([]);
    resetStartedForTest();
  });

  it('is dimmed when nothing can open a card, though the starter is there', () => {
    resetStartedForTest();
    sessionStore.setSessions([
      { id: 'orch', title: 'orch', status: 'idle', liveId: 'l0' },
      { id: 'w1', title: 'w1', status: 'idle', liveId: 'l1' },
    ] as never);
    setStartedBy({ cardId: 'w1', startedBy: { cardId: 'orch', name: 'Orchestrator', at: 'x' } });
    expect(sessionMenuItems(worker, RUNS, t).find((i) => i.id === 'go-starter')?.can).toBe(false);
    sessionStore.setSessions([]);
    resetStartedForTest();
  });

  it('is dimmed, with the reason, once the starter is closed', () => {
    resetStartedForTest();
    setStarterOpener(() => undefined);
    sessionStore.setSessions([{ id: 'w1', title: 'w1', status: 'idle', liveId: 'l1' }] as never);
    setStartedBy({ cardId: 'w1', startedBy: { cardId: 'orch', name: 'Orchestrator', at: 'x' } });
    const item = sessionMenuItems(worker, RUNS, t).find((i) => i.id === 'go-starter');
    expect(item?.can).toBe(false);
    expect(item?.title).toBe(t('started.starterClosed'));
    sessionStore.setSessions([]);
    resetStartedForTest();
  });
});
