// @vitest-environment jsdom
// A session waiting on you says so, on the row, the pill and a group's box
// (#1351, treatment A). The owner, 2026-10-18: "If an AI session stops and it's
// waiting on me for anything — a gate, a question, an approval — I want it to
// say it's waiting for me. It should not say 'calm' or 'done'."
//
// The rule is `lib/rail-view` (`waitState`, `waitPaint`, `waitRollup`), and
// rail-view.test.ts pins it. This file pins that each surface PAINTS it: the
// word in the state's ink and the start bar in its hue — and, since #1405, NO
// fill: the fill and the edge are selection's, so two waiting sessions side by
// side still say which one is open. A group's box still washes its summary.
// The tab's half is in IdentityTab.test.tsx; the ratios are tokens.drift.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import type React from 'react';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { SessionRow } from './SessionRow';
import { StripPill } from './StripPill';
import { StripProjectEntry } from './StripProjectEntry';
import { RailSession } from '../model/types';
import { sessionStore } from '../store/session-store';
import { WAIT_WASH } from '../lib/rail-view';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
const noop = (): void => {};

const session = (status: string): RailSession => ({
  id: 'c1',
  title: 'billing',
  status: status as RailSession['status'],
});

async function render(node: React.ReactNode): Promise<HTMLElement> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(node);
  });
  return host;
}

const mountRow = (status: string, counted = false, selected = false): Promise<HTMLElement> =>
  render(
    <SessionRow
      session={session(status)}
      call={counted ? (status === 'crashed' ? 'crashed' : 'needs') : undefined}
      selected={selected}
      pinned={false}
      waiting={0}
      editing={false}
      draft=""
      onDraftChange={noop}
      onFocus={noop}
      onClose={noop}
      onRename={noop}
      onStartRename={noop}
      onEndRename={noop}
    />
  ).then((h) => h.querySelector<HTMLElement>('.rail-row')!);

const mountPill = (status: string, counted = false, selected = false): Promise<HTMLElement> =>
  render(
    <StripPill
      session={session(status)}
      call={counted ? (status === 'crashed' ? 'crashed' : 'needs') : undefined}
      selected={selected}
      pinned={false}
      waiting={0}
      nested={false}
      folded={false}
      flash={false}
      onFocus={noop}
    />
  ).then((h) => h.querySelector<HTMLElement>('[data-strip-pill]')!);

beforeAll(async () => {
  await initI18nForTests();
});

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
});

afterEach(async () => {
  if (root) {
    const r = root;
    root = null;
    await act(async () => r.unmount());
  }
});

// [status, the state, the list's word, the strip's word, the ramp it is painted in]
const STATES = [
  ['needs-permission', 'approval', 'approval', 'approval', 'needs-permission'],
  ['needs-input', 'question', 'question', 'question', 'needs-input'],
  // one word for a finished turn on every surface since #1752
  ['done', 'waiting', 'waiting for you', 'waiting for you', 'waiting'],
] as const;

describe('the row in the left list', () => {
  it.each(STATES)('%s: no fill, an edge bar in its colour, and the word "%s"', async (status, state, word, _pill, token) => {
    // NOT counted: a dismissed ask is still asking, a looked-at finished turn
    // is still waiting — the mark is the state's, not the count's
    const r = await mountRow(status, false);
    expect(r.dataset.waitState).toBe(state);
    // #1405: waiting is a word, not a fill
    expect(r.style.background).toBe('transparent');
    const bar = r.querySelector<HTMLElement>('[data-accent-bar]')!;
    expect(bar.style.background).toBe(`var(--status-${token})`);
    const said = r.querySelector<HTMLElement>('[data-rail-state]')!;
    expect(said.textContent).toBe(word);
    expect(said.style.color).toBe(`var(--status-${token}-ink)`);
    // the ring in the same colour
    expect(r.querySelector('.ai-badge')!.getAttribute('data-ring')).toBe(token);
    // and the COUNT is still the count's: not lit
    expect(r.dataset.needsYou).toBe('false');
  });

  it('a calm session (no turn yet) is unwashed and says "calm"', async () => {
    const r = await mountRow('idle');
    expect(r.dataset.waitState).toBeUndefined();
    expect(r.style.background).toBe('transparent');
    expect(r.querySelector('[data-rail-state]')!.textContent).toBe('calm');
  });

  it('an ended one (its process has gone, #1362) is unwashed and says "ended", counted or not', async () => {
    for (const counted of [false, true]) {
      const r = await mountRow('ended', counted);
      expect(r.dataset.waitState).toBeUndefined();
      expect(r.style.background).toBe('transparent');
      const said = r.querySelector<HTMLElement>('[data-rail-state]')!;
      expect(said.textContent).toBe('ended');
      expect(said.style.color).not.toContain('waiting');
      expect(r.querySelector('.ai-badge')!.getAttribute('data-ring')).toBe('idle');
      await act(async () => root!.unmount());
      root = null;
    }
  });

  it('a working one is unwashed and says "working"', async () => {
    const r = await mountRow('working');
    expect(r.dataset.waitState).toBeUndefined();
    expect(r.querySelector('[data-rail-state]')!.textContent).toBe('working');
  });

  it('"done", "idle" and "calm" never describe a session that is waiting on you', async () => {
    for (const [status] of STATES) {
      const text = (await mountRow(status)).querySelector('[data-rail-state]')!.textContent;
      expect(['done', 'idle', 'calm', 'needs you', 'needs input']).not.toContain(text);
      await act(async () => root!.unmount());
      root = null;
    }
  });

  describe("a Direct session's question is a question, not an approval", () => {
    // main holds it as a `can_use_tool` request, under `needs-permission`
    beforeEach(() => {
      sessionStore.addPendingPermission({
        requestId: 'stream:c1:q',
        sessionId: 'live-c1',
        cardId: 'c1',
        tool: 'AskUserQuestion',
        input: {},
      });
    });
    afterEach(() => sessionStore.removePendingPermission('stream:c1:q'));

    it('says "question", in the question colour, with no clock and no approval pulse', async () => {
      const r = await mountRow('needs-permission', true);
      expect(r.dataset.waitState).toBe('question');
      expect(r.querySelector('[data-rail-state]')!.textContent).toBe('question');
      expect(r.querySelector<HTMLElement>('[data-rail-state]')!.style.color).toBe('var(--status-needs-input-ink)');
      expect(r.querySelector('.ai-badge')!.getAttribute('data-ring')).toBe('needs-input');
      expect(r.dataset.needsApproval).toBeUndefined();
    });

    it('and so does its pill', async () => {
      const p = await mountPill('needs-permission', true);
      expect(p.dataset.waitState).toBe('question');
      expect(p.querySelector('[data-strip-pill-state]')!.textContent).toBe('question');
    });
  });

  describe('an approval says how long it has left', () => {
    const NOW = 1_800_000_000_000;
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      sessionStore.addPendingPermission({
        requestId: 'stream:c1:1',
        sessionId: 'live-c1',
        cardId: 'c1',
        tool: 'Bash',
        input: {},
        deadline: NOW + 252_000,
      });
    });
    afterEach(() => {
      sessionStore.removePendingPermission('stream:c1:1');
      vi.useRealTimers();
    });

    it('"approval · <5m", a bound the ten-second beat can keep true', async () => {
      const r = await mountRow('needs-permission', true);
      expect(r.querySelector('[data-rail-state]')!.textContent).toBe('approval · <5m');
      await act(async () => {
        vi.advanceTimersByTime(200_000);
      });
      expect(r.querySelector('[data-rail-state]')!.textContent).toBe('approval · <60s');
    });
  });
});

describe('the pill on the strip', () => {
  it.each(STATES)('%s: no fill and no coloured box, a bar in its colour, and the word', async (status, state, _list, word, token) => {
    const p = await mountPill(status);
    expect(p.dataset.waitState).toBe(state);
    // #1405: waiting is a word, not a fill or a box
    expect(p.style.background).toBe('var(--rail-card)');
    expect(p.style.border).toContain('var(--group-frame)');
    expect(p.querySelector<HTMLElement>('[data-accent-bar]')!.style.background).toBe(`var(--status-${token})`);
    const said = p.querySelector<HTMLElement>('[data-strip-pill-state]')!;
    expect(said.textContent).toBe(word);
    expect(said.style.color).toBe(`var(--status-${token}-ink)`);
    expect(p.querySelector('.ai-badge')!.getAttribute('data-ring')).toBe(token);
  });

  it('an ended pill (#1362) is not washed and says "ended", counted or not', async () => {
    for (const counted of [false, true]) {
      const p = await mountPill('ended', counted);
      expect(p.dataset.waitState).toBeUndefined();
      expect(p.style.background).toBe('var(--rail-card)');
      expect(p.style.border).not.toContain('waiting');
      expect(p.querySelector('[data-strip-pill-state]')!.textContent).toBe('ended');
      expect(p.querySelector('.ai-badge')!.getAttribute('data-ring')).toBe('idle');
      await act(async () => root!.unmount());
      root = null;
    }
  });

  it('a calm pill is not washed', async () => {
    const p = await mountPill('idle');
    expect(p.dataset.waitState).toBeUndefined();
    expect(p.style.background).toBe('var(--rail-card)');
  });
});

// #1405: the owner typed into the wrong session because two waiting sessions
// looked the same. Selection owns the fill; every combination stays apart.
describe('selection outranks waiting (#1405)', () => {
  const accentOf = (el: HTMLElement): string => el.style.background;
  it('a row: selected+waiting is filled like selected+calm, and unlike unselected+waiting', async () => {
    const selWait = accentOf(await mountRow('done', false, true));
    await act(async () => root!.unmount());
    const selCalm = accentOf(await mountRow('idle', false, true));
    await act(async () => root!.unmount());
    const unselWait = accentOf(await mountRow('done', false, false));
    expect(selWait).toBe(selCalm);
    expect(selWait).not.toBe(unselWait);
    expect(selWait).toContain('var(--faint)'); // the session's accent (none set here)
  });
  it('a pill: the selected one has the accent fill and edge, waiting or not', async () => {
    const p = await mountPill('done', true, true);
    expect(p.style.background).toBe('color-mix(in srgb, var(--faint) 12%, transparent)');
    expect(p.style.border).toContain('var(--faint)');
    // ...and still says it is waiting
    expect(p.querySelector('[data-strip-pill-state]')!.textContent).toBe('waiting for you');
    expect(p.querySelector<HTMLElement>('[data-accent-bar]')!.style.background).toBe('var(--status-waiting)');
  });
});

describe("a project's box on the strip (#1196's twin)", () => {
  const member = (id: string, status: string): RailSession => ({
    id,
    title: id,
    status: status as RailSession['status'],
    groupId: 'g1',
  });
  const mountProject = (members: RailSession[]): Promise<HTMLElement> =>
    render(
      <StripProjectEntry
        projectId="p1"
        name="Backend"
        color="var(--accent-teal)"
        members={members}
        calls={new Map()}
        waiting={new Map()}
        ordinalOf={new Map()}
        open={false}
        listId="list-p1"
        onToggle={noop}
      />
    ).then((h) => h.querySelector<HTMLElement>('[data-strip-project]')!);

  it('says what is inside, most urgent first, in that state’s colour and wash', async () => {
    const box = await mountProject([member('a', 'done'), member('b', 'needs-permission'), member('c', 'working')]);
    const summary = box.querySelector<HTMLElement>('[data-strip-project-summary]')!;
    expect(summary.textContent).toBe('1 approval · 1 waiting');
    expect(summary.style.color).toBe('var(--status-needs-permission-ink)');
    expect(summary.style.background).toBe(
      `color-mix(in srgb, var(--status-needs-permission) ${WAIT_WASH}%, transparent)`
    );
    expect(box.dataset.rollupLead).toBe('approval');
    expect(box.style.border).toContain('var(--status-needs-permission)');
    // waiting outranks working: no working look on it
    expect(box.dataset.sessionStatus).toBeUndefined();
  });

  it('never counts an ended session as waiting (#1362)', async () => {
    const box = await mountProject([member('a', 'ended'), member('b', 'done'), member('c', 'ended')]);
    expect(box.querySelector('[data-strip-project-summary]')!.textContent).toBe('1 waiting');
  });

  it('a group of ended sessions is calm (#1362)', async () => {
    const box = await mountProject([member('a', 'ended'), member('b', 'idle')]);
    expect(box.querySelector('[data-strip-project-summary]')!.textContent).toBe('calm');
    expect(box.dataset.rollupLead).toBeUndefined();
  });

  it('plural, and the zeros left out', async () => {
    const box = await mountProject([member('a', 'needs-input'), member('b', 'needs-input'), member('c', 'idle')]);
    expect(box.querySelector('[data-strip-project-summary]')!.textContent).toBe('2 questions');
  });
});

// #1752: a finished turn with something still running in the background says
// "background" in the calm blue, with what it is waiting on as the tooltip,
// and is not a waiting state on the row or the pill.
describe('background work (#1752)', () => {
  const job = { id: 't1', kind: 'local_bash', description: 'Poll pipeline 1234', startedAt: 1 };
  beforeEach(() => {
    sessionStore.setBackgroundTasks('c1', [job]);
  });
  afterEach(() => {
    sessionStore.setBackgroundTasks('c1', []);
  });

  it('the row: "background" in the blue, not waiting, the job on hover, no "working" animation handle', async () => {
    const r = await mountRow('done');
    expect(r.dataset.waitState).toBeUndefined();
    expect(r.dataset.sessionStatus).toBe('background');
    const said = r.querySelector<HTMLElement>('[data-rail-state]')!;
    expect(said.textContent).toBe('background');
    expect(said.style.color).toBe('var(--status-working-ink)');
    expect(said.getAttribute('title')).toBe('Waiting on: Poll pipeline 1234');
    // not a click target that dismisses "waiting": there is nothing to dismiss
    expect(said.getAttribute('data-dismiss-waiting')).toBeNull();
  });

  it('the pill: the same word, and the job on hover', async () => {
    const p = await mountPill('done');
    expect(p.dataset.waitState).toBeUndefined();
    expect(p.dataset.sessionStatus).toBe('background');
    expect(p.querySelector('[data-strip-pill-state]')!.textContent).toBe('background');
    expect(p.getAttribute('title')).toBe('Waiting on: Poll pipeline 1234');
  });

  it('a working session is "working" whatever is listed', async () => {
    const r = await mountRow('working');
    expect(r.querySelector('[data-rail-state]')!.textContent).toBe('working');
  });
});
