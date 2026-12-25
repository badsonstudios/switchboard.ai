// @vitest-environment jsdom
// A session another session started gets a row and NO VIEW (issue 1892).
//
// `startCardUnopened` is the whole of the window's part in such a start: no
// panel is added, the card sits on the ladder's `hidden` rung marked
// `unopened`, and the session is spawned from here because no card component
// will ever mount to spawn it. Against a fake dockview that throws if anything
// is added, and a fake `sessions.create`.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { DockviewApi } from 'dockview-react';
import { startCardElsewhere, startCardUnopened } from './SessionGrid';
import { savedWorkspaces, openWorkspaces, startWorkspaces } from './grid-workspaces';
import { sessionStore } from '../store/session-store';
import { resetNewSessionModeForTests } from '../lib/new-session-mode';

let api: DockviewApi;
let create: ReturnType<typeof vi.fn>;
/** what the presentation said at the moment main was asked */
let atCreate: { ladder: string; unopened: boolean } | null;
let made: string[];

beforeEach(() => {
  made = [];
  atCreate = null;
  api = {
    groups: [],
    panels: [],
    addPanel: () => {
      throw new Error('a started session must not add a panel');
    },
  } as unknown as DockviewApi;
  create = vi.fn((opts: { cardId: string }) => {
    made.push(opts.cardId);
    const p = sessionStore.getPresentation(opts.cardId);
    atCreate = { ladder: p.ladder, unopened: p.unopened };
    return Promise.resolve({ id: 'live-1', identity: {}, status: 'starting' });
  });
  (window as unknown as { switchboard: unknown }).switchboard = { sessions: { create } };
  sessionStore.setSessions([]);
  sessionStore.initPresentation(new Map());
  // a setting that a plain new session would follow; a started one must not
  resetNewSessionModeForTests('plan');
});

afterEach(() => {
  resetNewSessionModeForTests();
});

describe('a session asked for in a project the user has left since (issue 2252)', () => {
  beforeEach(() => {
    startWorkspaces({ swapped: () => undefined, changed: () => undefined });
    openWorkspaces({ showing: 'here', kept: {} });
  });

  it('starts once, at the mode new sessions start in, and its card waits in that project', async () => {
    const cardId = await startCardElsewhere(api, 'there', 'C:/acme-wt', 'T-12');
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0]).toEqual({ cardId, folder: 'C:/acme-wt', title: 'T-12', autonomy: 'plan' });
    expect(savedWorkspaces()).toMatchObject({ showing: 'here', kept: { there: { joining: [`session-${cardId}`] } } });
    expect(sessionStore.getPresentation(cardId!).ladder).toBe('expanded');
    expect(sessionStore.isUnopened(cardId!)).toBe(false);
  });

  it('one whose row was closed while it started leaves no card behind', async () => {
    create.mockImplementationOnce((opts: { cardId: string }) => {
      sessionStore.forgetPresentation(opts.cardId);
      return Promise.resolve({ id: 'live-2', identity: {}, status: 'starting' });
    });
    expect(await startCardElsewhere(api, 'there', 'C:/acme-wt', 'T-12')).toBeNull();
    expect(savedWorkspaces()?.kept).toEqual({});
  });
});

describe('a started session gets a row and no view (issue 1892)', () => {
  it('adds no panel, and the card is hidden and unopened before main is asked', async () => {
    const cardId = await startCardUnopened(api, 'C:/acme-wt', 'T-12', 'st-1');
    expect(cardId).toBe(made[0]);
    // already so when main answered: a row pushed meanwhile reads as hidden
    expect(atCreate).toEqual({ ladder: 'hidden', unopened: true });
    expect(sessionStore.getPresentation(cardId!).ladder).toBe('hidden');
    expect(sessionStore.isUnopened(cardId!)).toBe(true);
  });

  it('starts the session itself, with the start main is holding, at ask', async () => {
    const cardId = await startCardUnopened(api, 'C:/acme-wt', 'T-12', 'st-1');
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0]).toEqual({
      cardId,
      folder: 'C:/acme-wt',
      title: 'T-12',
      // the setting is a plain new session's; a started one's mode is main's
      autonomy: 'ask',
      startId: 'st-1',
    });
  });

  it('binds the live session to the card, so attention and the row find it', async () => {
    const cardId = await startCardUnopened(api, 'C:/acme-wt', 'T-12', 'st-1');
    expect(sessionStore.cardIdForLive('live-1')).toBe(cardId);
  });

  it('a start main refused leaves a not-started row, still with no view', async () => {
    create.mockImplementationOnce((opts: { cardId: string }) => {
      made.push(opts.cardId);
      return Promise.resolve(null);
    });
    const cardId = await startCardUnopened(api, 'C:/acme-wt', 'T-12', 'st-1');
    const row = sessionStore.getState().sessions.find((s) => s.id === cardId);
    expect(row).toMatchObject({ status: 'not-started', title: 'T-12', folder: 'C:/acme-wt' });
    // nothing is bound to it (the singleton store may hold earlier tests' binding)
    expect(sessionStore.cardIdForLive('live-1')).not.toBe(cardId);
  });

  it('a start that threw is the same not-started row', async () => {
    create.mockImplementationOnce(() => Promise.reject(new Error('refused by the broker')));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const cardId = await startCardUnopened(api, 'C:/acme-wt', 'T-12', 'st-1');
    expect(sessionStore.getState().sessions.find((s) => s.id === cardId)?.status).toBe('not-started');
    warn.mockRestore();
  });

  it('no api: nothing is started', async () => {
    expect(await startCardUnopened(null, 'C:/acme-wt', 'T-12', 'st-1')).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });
});
