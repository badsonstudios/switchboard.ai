// @vitest-environment jsdom
// Settings ▸ Sessions ▸ New sessions start in (#1804): which new cards the
// setting is stamped into.
//
// Every human "new session" gesture (+ session, Ctrl+N, a dropped folder, a
// group's ⊕, a worktree's ⊕, Create & start, the folder-in-use dialog) ends in
// `addSessionCardTo`, directly or through the naming step. So the claim is made
// here, at that one function, against a fake dockview that records what it was
// asked to add. What the card then SENDS is `SessionGrid.mode.test.tsx`'s, and
// what main keeps after the first start is `ipc.test.ts`'s.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { DockviewApi } from 'dockview-react';
import { addNamedSessionCard, addSessionCardTo, beginNaming, type CardParams, type NamingAsk } from './SessionGrid';
import { resetNewSessionModeForTests } from '../lib/new-session-mode';

type Group = DockviewApi['groups'][number];

let added: Array<{ params: CardParams }>;
let api: DockviewApi;
let group: Group;

beforeEach(() => {
  added = [];
  group = {} as Group;
  api = {
    groups: [group],
    panels: [],
    addPanel: (opts: { params: CardParams }) => {
      added.push(opts);
    },
  } as unknown as DockviewApi;
  (window as unknown as { switchboard: unknown }).switchboard = {
    sessions: {
      // main would not ask for a name: the naming step adds the card straight away
      suggestTitle: () => Promise.resolve({ title: 'acme', ask: false }),
    },
  };
  resetNewSessionModeForTests('plan');
});

afterEach(() => {
  resetNewSessionModeForTests();
});

const lastParams = (): CardParams => {
  expect(added).toHaveLength(1);
  return added[0].params;
};

describe('a plain new session is stamped with the setting', () => {
  it('stamps the mode Settings holds when the card is made', async () => {
    await addSessionCardTo(api, 'C:/acme', { into: group });
    expect(lastParams().startMode).toBe('plan');
  });

  it('auto-edit too', async () => {
    resetNewSessionModeForTests('auto-edit');
    await addSessionCardTo(api, 'C:/acme', { into: group, title: 'named' });
    expect(lastParams().startMode).toBe('auto-edit');
  });

  it('the default stamps ask, so a fresh profile starts exactly as before', async () => {
    resetNewSessionModeForTests();
    await addSessionCardTo(api, 'C:/acme', { into: group });
    expect(lastParams().startMode).toBe('ask');
  });

  it('through the naming step, with and without the dialog', async () => {
    await beginNaming(api, 'C:/acme', { into: group }, () => {
      throw new Error('no dialog expected');
    });
    expect(lastParams().startMode).toBe('plan');
    added = [];
    const ask: NamingAsk = { folder: 'C:/acme', initial: 'acme', into: group };
    addNamedSessionCard(api, ask, 'mine', () => {});
    await Promise.resolve();
    expect(lastParams().startMode).toBe('plan');
  });
});

describe('cards that keep what they did before the setting (ask)', () => {
  it.each([
    ['a conversation opened from history', { resumeConversationId: 'conv-1' }],
    ['a Fork', { forkFrom: { sourceSessionId: 'native-1', sourceFolder: 'C:/acme' } }],
    ['a dispatched session', { dispatchId: 'd-1' }],
    ['a Duplicate', { duplicate: true }],
    // main holds its mode, with the job (issue 2143)
    ['a new PM session', { startId: 'st-1' }],
  ])('%s is not stamped', async (_name, opts) => {
    await addSessionCardTo(api, 'C:/acme', { into: group, ...opts });
    expect(lastParams().startMode).toBeUndefined();
  });

  it('a new PM session carries the start main is holding for it, and answers its card id', async () => {
    const id = await addSessionCardTo(api, 'C:/acme', { into: group, title: 'Next 10 tickets', startId: 'st-1' });
    expect(lastParams()).toMatchObject({ cardId: id, folder: 'C:/acme', title: 'Next 10 tickets', startId: 'st-1' });
  });

  it('Duplicate is not stamped through the naming step either', async () => {
    await beginNaming(api, 'C:/acme', { into: group, duplicate: true }, () => {
      throw new Error('no dialog expected');
    });
    expect(lastParams().startMode).toBeUndefined();
  });

  it('...nor when the naming dialog is shown and OK`d', async () => {
    (window as unknown as { switchboard: { sessions: unknown } }).switchboard.sessions = {
      suggestTitle: () => Promise.resolve({ title: 'acme (2)', ask: true }),
    };
    const shown = vi.fn<(a: NamingAsk) => void>();
    await beginNaming(api, 'C:/acme', { into: group, duplicate: true }, shown);
    expect(added).toHaveLength(0);
    const ask = shown.mock.calls[0][0];
    expect(ask.duplicate).toBe(true);
    addNamedSessionCard(api, ask, 'acme (2)', () => {});
    await Promise.resolve();
    expect(lastParams().startMode).toBeUndefined();
  });
});
