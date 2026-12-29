// @vitest-environment jsdom
// #1137 — "1 need you" over a list where every row reads Done.
//
// THE INVARIANT: when the footer says N need you, exactly N rows carry the
// needs-you treatment, so the count always leads to something you can see.
// Before this, the count read the Events window (`needing`) and the rows
// painted the session's STATUS, and the two parted the moment you looked at a
// finished session: looking relaxes its event from `done` to `ready`, which
// takes it out of the count, but the session's status is still `done` — so its
// row stayed lit, identical to the one that really was waiting.
//
// SINCE #1351 a row says its state in a WORD ("waiting for you") whether it is
// counted or not. The LIT treatment (the bold name, the 4px bar,
// `data-needs-you`) is the count's alone. (What a CLOSED group said of the
// sessions inside it is said by a folded project's row: ProjectCard.folded-summary.)
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { sessionStore } from '../store/session-store';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react';
import { SessionsRail } from './SessionsRail';
import { RailSession } from '../model/types';
import type { RailCardStatus } from '../../../shared/sessions';
import { initI18nForTests } from '../i18n/test-i18n';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const noop = (): void => {};

let host: HTMLDivElement;
let root: Root;

const session = (id: string, status: RailCardStatus): RailSession => ({
  id,
  title: id,
  status,
  folder: `C:\\p\\${id}`,
});

async function mount(
  sessions: RailSession[],
  needing: string[],
  finished: string[] = []
): Promise<void> {
  await act(async () => {
    root.render(
      <SessionsRail
        sessions={sessions}
        calls={new Map(needing.map((id) => [id, 'needs'] as const))}
        finished={new Set<string>(finished)}
        palette={['var(--status-working)']}
        selectedId={null}
        pinned={new Set<string>()}
        plainOrder={[]}
        onReorder={noop}
        onRename={noop}
        onFocus={noop}
        onDiff={noop}
        onClose={noop}
        onTogglePin={noop}
      />
    );
  });
}

const rowOf = (id: string): HTMLElement =>
  host.querySelector<HTMLElement>(`[data-rail-open="${id}"]`)!.closest<HTMLElement>('.rail-row')!;

const litRows = (): string[] =>
  Array.from(host.querySelectorAll<HTMLElement>('.rail-row[data-needs-you="true"]')).map(
    (r) => r.querySelector<HTMLElement>('[data-rail-open]')!.dataset.railOpen!
  );

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe('the count and the rows agree about who needs you (#1137)', () => {
  // THE REPORT. Three finished sessions; the user has looked at two of them.
  it('one finished session not yet looked at: ONE row is lit, and all three are waiting', async () => {
    await mount([session('a', 'done'), session('b', 'done'), session('c', 'done')], ['b']);
    expect(host.querySelector<HTMLElement>('[data-rail-need]')!.dataset.railNeed).toBe('1');
    expect(litRows()).toEqual(['b']);
    // #1351: every one of them is waiting for its next prompt, and says so
    for (const id of ['a', 'b', 'c']) {
      expect(rowOf(id).dataset.waitState).toBe('waiting');
      const word = rowOf(id).querySelector<HTMLElement>('[data-rail-state]')!;
      expect(word.textContent).toBe('waiting for you');
      expect(word.style.color).toBe('var(--status-waiting-ink)');
    }
  });

  it('everything looked at: no count, and every row is calm', async () => {
    await mount([session('a', 'done'), session('b', 'done')], []);
    expect(host.querySelector('[data-rail-need]')).toBeNull();
    expect(litRows()).toEqual([]);
    // ...but still waiting for their next prompts (#1351)
    expect([rowOf('a').dataset.waitState, rowOf('b').dataset.waitState]).toEqual(['waiting', 'waiting']);
  });

  // The row goes by the count's map and by nothing else, whatever its status is.
  // (An open ask is always in that map since issue 2341: `session-store.test`.)
  it('a permission ask the map leaves out: not counted, not lit, still labelled', async () => {
    await mount([session('a', 'needs-permission'), session('b', 'needs-input')], ['b']);
    expect(host.querySelector<HTMLElement>('[data-rail-need]')!.dataset.railNeed).toBe('1');
    expect(litRows()).toEqual(['b']);
    expect(rowOf('b').dataset.waitState).toBe('question');
    // the other one still says what it is waiting for
    expect(rowOf('a').dataset.waitState).toBe('approval');
    expect(rowOf('a').dataset.sessionStatus).toBe('needs-permission');
    // off the count, but the word keeps its colour: it is still asking
    expect(rowOf('a').querySelector<HTMLElement>('[data-rail-state]')!.style.color).toBe(
      'var(--status-needs-permission-ink)'
    );
  });

  // A returned review is filed on its AUTHOR, whose own status is usually idle.
  // It is counted, so its row has to be findable.
  it('a session counted for something other than its status is lit too', async () => {
    await mount([session('a', 'idle'), session('b', 'working')], ['a']);
    expect(host.querySelector<HTMLElement>('[data-rail-need]')!.dataset.railNeed).toBe('1');
    expect(litRows()).toEqual(['a']);
  });
});

// #1202 — an approval runs out, so the row waiting on one is marked for the
// pulse, and says how long is left. Marked by the SAME set the count reads.
describe('a session waiting on an approval is marked, with its clock (#1202)', () => {
  const NOW = 1_800_000_000_000;
  const hold = (cardId: string, leftMs: number): void =>
    sessionStore.addPendingPermission({
      requestId: `stream:${cardId}:1`,
      sessionId: `live-${cardId}`,
      cardId,
      tool: 'Bash',
      input: {},
      deadline: NOW + leftMs,
    });
  const marked = (): string[] =>
    Array.from(host.querySelectorAll<HTMLElement>('.rail-row[data-needs-approval="true"]')).map(
      (r) => r.querySelector<HTMLElement>('[data-rail-open]')!.dataset.railOpen!
    );

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    for (const r of sessionStore.getState().pendingPermissions) {
      sessionStore.removePendingPermission(r.requestId);
    }
    vi.useRealTimers();
  });

  it('only the row that is counted AND on needs-permission; a question is not', async () => {
    hold('a', 200_000);
    await mount(
      [session('a', 'needs-permission'), session('b', 'needs-input'), session('c', 'done')],
      ['a', 'b', 'c']
    );
    expect(litRows()).toEqual(['a', 'b', 'c']);
    expect(marked()).toEqual(['a']);
    expect(rowOf('a').dataset.approvalUrgent).toBeUndefined();
    expect(rowOf('a').title).toContain('Waiting for your approval. In less than 4 minutes');
  });

  it('a DISMISSED ask is not marked: the pulse never claims what the count dropped', async () => {
    hold('a', 200_000);
    await mount([session('a', 'needs-permission')], []);
    expect(marked()).toEqual([]);
    // its name, and not a word of an approval
    expect(rowOf('a').title).toBe('a');
  });

  it('the last minute is urgent, and arrives on time without a re-render from outside', async () => {
    hold('a', 90_000);
    await mount([session('a', 'needs-permission')], ['a']);
    expect(rowOf('a').dataset.approvalUrgent).toBeUndefined();
    await act(async () => {
      vi.advanceTimersByTime(31_000);
    });
    expect(rowOf('a').dataset.approvalUrgent).toBe('true');
    expect(rowOf('a').title).toContain('In less than 60 seconds');
  });

  it('answered: the mark goes with the status, at once', async () => {
    hold('a', 200_000);
    await mount([session('a', 'needs-permission')], ['a']);
    expect(marked()).toEqual(['a']);
    await act(async () => sessionStore.removePendingPermission('stream:a:1'));
    await mount([session('a', 'working')], []);
    expect(marked()).toEqual([]);
  });

  it('a row folded over the one that asks carries it; open, it leaves it to that row', async () => {
    hold('a', 30_000);
    await act(async () => {
      root.render(
        <SessionsRail
          sessions={[session('boss', 'idle'), session('a', 'needs-permission')]}
          calls={new Map(['a'].map((id) => [id, 'needs'] as const))}
          palette={['var(--status-working)']}
          pinned={new Set<string>()}
          plainOrder={[]}
          starters={new Map([['a', 'boss']])}
          onReorder={noop}
          onRename={noop}
          onFocus={noop}
          onDiff={noop}
          onClose={noop}
          onTogglePin={noop}
        />
      );
    });
    expect(marked()).toEqual(['a']);
    const fold = (): Promise<void> => act(async () => rowOf('boss').querySelector<HTMLElement>('[data-row-fold]')!.click());
    await fold();
    expect(marked()).toEqual(['boss']);
    expect(rowOf('boss').dataset.approvalUrgent).toBe('true');
    // open it again: which rows are folded is remembered, and would leak into
    // every test after this one
    await fold();
  });
});

// #1219 — finished work is its own count. The owner, of a session showing its
// summary: "It's kind of waiting for anything, but it doesn't really need me."
describe('"N need you" and "N finished" are two counts (#1219)', () => {
  const finishedRows = (): string[] =>
    Array.from(host.querySelectorAll<HTMLElement>('.rail-row[data-finished="true"]')).map(
      (r) => r.querySelector<HTMLElement>('[data-rail-open]')!.dataset.railOpen!
    );
  const footer = (): HTMLButtonElement | null =>
    host.querySelector<HTMLButtonElement>('[data-rail-finished]');

  it('a finished session is in "finished", lit so it can be found, and NOT in "need you"', async () => {
    await mount([session('a', 'done'), session('b', 'idle')], [], ['a']);
    expect(finishedRows()).toEqual(['a']);
    // "needs you" is a demand, and this is not one
    expect(litRows()).toEqual([]);
    expect(host.querySelector('[data-rail-need]')).toBeNull();
    expect(footer()!.textContent).toBe('1 finished');
    expect(footer()!.dataset.railFinished).toBe('1');
  });

  it('both at once: each number counts its own rows, and they add up', async () => {
    await mount(
      [session('a', 'needs-permission'), session('b', 'done'), session('c', 'done')],
      ['a'],
      ['b', 'c']
    );
    expect(litRows()).toEqual(['a']);
    expect(finishedRows()).toEqual(['b', 'c']);
    expect(host.querySelector<HTMLElement>('[data-rail-need]')!.dataset.railNeed).toBe('1');
    expect(footer()!.dataset.railFinished).toBe('2');
  });

  it('looked at: neither count, and no button', async () => {
    await mount([session('a', 'done')], [], []);
    expect(finishedRows()).toEqual([]);
    expect(footer()).toBeNull();
  });

  it('the "N finished" button marks them all as seen, and only them', async () => {
    const ack = vi.fn(() => Promise.resolve());
    (window as unknown as { switchboard: unknown }).switchboard = { events: { ack } };
    sessionStore.mapLiveToCard('live-b', 'b');
    sessionStore.mapLiveToCard('live-a', 'a');
    sessionStore.setEvents([
      { id: 1, sessionId: 'live-a', kind: 'needs-permission', at: '2026-10-10T00:00:00.000Z' },
      { id: 2, sessionId: 'live-b', kind: 'done', at: '2026-10-10T00:00:00.000Z' },
    ] as never);
    await mount([session('a', 'needs-permission'), session('b', 'done')], ['a'], ['b']);
    await act(async () => footer()!.click());
    expect(ack.mock.calls).toEqual([['live-b']]);
    sessionStore.setEvents([]);
  });
});
