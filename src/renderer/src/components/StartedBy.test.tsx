// @vitest-environment jsdom
// #1800: a session another session started. The "started by" line on its own
// row, the count on its starter's row, and the click from one to the other.
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { StartedChip, StartedRollup, startedChipClicked } from './StartedBy';
import {
  initStarted,
  openStarterOf,
  resetStartedForTest,
  setStartedBy,
  setStarterOpener,
  startedCountsFor,
} from '../lib/started-sessions';
import { sessionStore } from '../store/session-store';
import type { RailSession } from '../model/types';
import type { StartedBy } from '../../../shared/started-sessions';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const roots: Root[] = [];
function render(node: React.JSX.Element): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => root.render(node));
  return container;
}

const by = (over: Partial<StartedBy> = {}): StartedBy => ({
  cardId: 'card-o',
  name: 'Orchestrator',
  at: '2026-12-11T10:00:00.000Z',
  ...over,
});
const row = (id: string, status: RailSession['status'], live = true): RailSession => ({
  id,
  title: id,
  folder: 'C:\\wt',
  status,
  ...(live ? { liveId: `live-${id}` } : {}),
});

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});
beforeEach(() => {
  resetStartedForTest();
  sessionStore.setSessions([]);
});
afterEach(() => {
  for (const r of roots.splice(0)) act(() => r.unmount());
  document.body.innerHTML = '';
});

describe('the "started by" line', () => {
  it('is nothing for a session a person started', () => {
    expect(render(<StartedChip cardId="card-w1" />).textContent).toBe('');
  });

  it('names the starter, and its report once it has made one', () => {
    act(() => setStartedBy({ cardId: 'card-w1', startedBy: by() }));
    const c = render(<StartedChip cardId="card-w1" />);
    expect(c.textContent).toBe('started by Orchestrator');
    act(() => setStartedBy({ cardId: 'card-w1', startedBy: by({ reported: 'blocked' }) }));
    expect(c.textContent).toBe('started by Orchestratorreported blocked');
    expect(c.querySelector('[data-started-by]')?.getAttribute('data-started-reported')).toBe('blocked');
  });

  it('goes when the link is dropped', () => {
    act(() => setStartedBy({ cardId: 'card-w1', startedBy: by() }));
    const c = render(<StartedChip cardId="card-w1" />);
    act(() => setStartedBy({ cardId: 'card-w1', startedBy: undefined }));
    expect(c.textContent).toBe('');
  });

  it('a click on it is told apart from a click on the rest of the row', () => {
    act(() => setStartedBy({ cardId: 'card-w1', startedBy: by() }));
    const c = render(
      <button>
        <span data-elsewhere />
        <StartedChip cardId="card-w1" />
      </button>
    );
    expect(startedChipClicked(c.querySelector('[data-started-by] span'))).toBe(true);
    expect(startedChipClicked(c.querySelector('[data-elsewhere]'))).toBe(false);
    expect(startedChipClicked(null)).toBe(false);
  });

  it('opens the starter only while that session is still in the list', () => {
    const open = vi.fn();
    setStarterOpener(open);
    act(() => setStartedBy({ cardId: 'card-w1', startedBy: by() }));
    expect(openStarterOf('card-w1')).toBe(false); // the starter was closed
    sessionStore.setSessions([row('card-o', 'working'), row('card-w1', 'working')]);
    expect(openStarterOf('card-w1')).toBe(true);
    expect(open).toHaveBeenCalledWith('card-o');
    expect(openStarterOf('card-o')).toBe(false); // nobody started the starter
  });
});

describe('the count on the starter’s row', () => {
  const links = new Map<string, StartedBy>([
    ['card-w1', by()],
    ['card-w2', by()],
    ['card-w3', by({ reported: 'done' })],
    ['card-w4', by()],
    ['card-x', by({ cardId: 'card-other' })],
    ['card-closed', by()],
  ]);
  const sessions = [
    row('card-o', 'done'),
    row('card-w1', 'working'),
    row('card-w2', 'needs-permission'),
    row('card-w3', 'done'),
    row('card-w4', 'ended', false),
    row('card-x', 'working'),
  ];

  it('counts each of its sessions once, by what it is doing; a closed card is not counted', () => {
    expect(startedCountsFor('card-o', links, sessions)).toEqual({
      total: 4,
      working: 1,
      waiting: 1,
      idle: 0,
      ended: 1,
      done: 1,
      failed: 0,
      blocked: 0,
      open: 2,
    });
    expect(startedCountsFor('card-w1', links, sessions).total).toBe(0);
  });

  it('draws the counts, and "waiting on them" only while the starter is idle', () => {
    sessionStore.setSessions(sessions);
    act(() => initStarted([...links].map(([cardId, startedBy]) => ({ cardId, startedBy }))));
    const idle = render(<StartedRollup cardId="card-o" idle />);
    expect(idle.querySelector('[data-rail-started]')?.textContent).toBe(
      '4 sessions started:1 working1 waiting on you1 ended, no report1 donewaiting on them'
    );
    const busy = render(<StartedRollup cardId="card-o" idle={false} />);
    expect(busy.querySelector('[data-started-waiting]')).toBeNull();
    expect(render(<StartedRollup cardId="card-w1" idle />).textContent).toBe('');
  });

  it('follows a status change and a report', () => {
    sessionStore.setSessions([row('card-o', 'done'), row('card-w1', 'working')]);
    act(() => setStartedBy({ cardId: 'card-w1', startedBy: by() }));
    const c = render(<StartedRollup cardId="card-o" idle />);
    expect(c.textContent).toContain('1 working');
    act(() => sessionStore.setSessions([row('card-o', 'done'), row('card-w1', 'done')]));
    expect(c.textContent).toContain('1 idle, no report');
    act(() => setStartedBy({ cardId: 'card-w1', startedBy: by({ reported: 'done' }) }));
    expect(c.textContent).toBe('1 session started:1 done');
  });

  it('a pull that lands after a push does not undo it', () => {
    act(() => setStartedBy({ cardId: 'card-w1', startedBy: by({ reported: 'done' }) }));
    act(() => initStarted([{ cardId: 'card-w1', startedBy: by() }]));
    expect(render(<StartedChip cardId="card-w1" />).textContent).toContain('reported done');
  });
});
