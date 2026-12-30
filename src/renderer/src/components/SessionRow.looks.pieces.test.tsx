// @vitest-environment jsdom
// Issue 2198: the pieces of a row that come from somewhere else (a PM session's
// job, a session's workers, who started it and what it reported, Remote
// Control), in the two looks of the list with no boxes. Each is held to where
// the look puts it, and to its words: a piece that goes missing in one look
// only is what these are for.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { SessionRow } from './SessionRow';
import { WorkerRow } from './WorkerRow';
import { ListLookContext, LIST_LOOKS, type ListLook } from '../lib/list-look';
import { resetPmRecordsForTest, setPmRecord } from '../lib/pm-records';
import { resetStartedForTest, setStartedBy } from '../lib/started-sessions';
import { resetWorkersForTest, setWorkers } from '../lib/session-workers';
import { applyRemoteControl, resetRemoteControlForTests } from '../lib/remote-control';
import { sessionStore } from '../store/session-store';
import type { RailProject, RailSession } from '../model/types';
import { pathKey } from '../../../shared/projects';
import type { JobItem } from '../../../shared/pm';
import type { SessionWorker } from '../../../shared/session-workers';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const AT = '2026-12-24T10:00:00.000Z';
const noop = (): void => {};
type RowProps = React.ComponentProps<typeof SessionRow>;
let root: Root | null = null;

async function mount(look: ListLook, what: React.JSX.Element): Promise<HTMLElement> {
  if (root) await act(async () => root!.unmount());
  document.body.innerHTML = '';
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => root!.render(<ListLookContext.Provider value={{ look }}>{what}</ListLookContext.Provider>));
  return host;
}
const session = (status: string, over: Partial<RailSession> = {}): RailSession =>
  ({ id: 'c1', title: 'gift-cards', status, liveId: 'live-1', ...over }) as RailSession;
async function row(look: ListLook, over: Partial<RowProps>): Promise<HTMLElement> {
  const host = await mount(
    look,
    <SessionRow
      session={session('idle')} selected={false} pinned={false} waiting={0}
      editing={false} draft="" onDraftChange={noop} onFocus={noop} onClose={noop} onRename={noop} onStartRename={noop} onEndRename={noop}
      {...over}
    />
  );
  return host.querySelector<HTMLElement>('.rail-row')!;
}
const q = (from: ParentNode, sel: string): HTMLElement | null => from.querySelector<HTMLElement>(sel);
const text = (from: ParentNode, sel: string): string | undefined => q(from, sel)?.textContent;

const item = (stage: string, over: Partial<JobItem> = {}): JobItem => ({
  id: 'T-212',
  title: 'Gift cards',
  stage,
  history: [{ stage, at: AT }],
  sessions: [{ cardId: 'c1', name: 'gift-cards', at: AT, purpose: 'work' }],
  ...over,
});
const job = (items: JobItem[], state: 'running' | 'paused' = 'running'): void =>
  setPmRecord({
    cardId: 'pm',
    record: {
      cardId: 'pm',
      past: [],
      job: {
        id: 'j', text: 'The job', folder: '/p', atOnce: 5, overrides: {}, state, startedAt: AT, items,
        template: { id: 'code', name: 'Code', stages: ['Queued', 'Working', 'QA', 'PR', 'Done'] },
      },
    },
  });

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});
beforeEach(() => {
  resetPmRecordsForTest();
  resetStartedForTest();
  resetWorkersForTest();
  resetRemoteControlForTests();
  sessionStore.setSessions([]);
  sessionStore.setProjects([]);
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
});

const PLAIN = ['tree', 'column'] as const;

describe.each(LIST_LOOKS)('a PM session in the %s look (issue 2354)', (look) => {
  const project: RailProject = {
    id: 'p', name: 'Shop', color: 'red', commonDir: '/p/.git', primaryPath: '/p', hiddenWorktrees: [], pms: ['pm'],
    worktrees: [{ path: '/p', branch: 'develop', primary: true, head: 'a', detached: false }],
  };
  const pm = async (status: string, over: Partial<RailSession> = {}, props: Partial<RowProps> = {}): Promise<HTMLElement> => {
    const s = session(status, { id: 'pm', title: 'Builds', folder: '/p', repoKey: pathKey('/p/.git'), conversation: { id: 'c' }, ...over });
    sessionStore.setProjects([project]);
    sessionStore.setSessions([s]);
    return row(look, { isPm: true, session: s, ...props });
  };
  const fold = (folded: boolean): Partial<RowProps> => ({ fold: { of: 'pm', folded, controls: 'x', onToggle: noop } });

  it('closed, with something waiting for it: the row itself says what comes of that, not to read and send it (issue 2432)', async () => {
    const said = (el: HTMLElement) => ({
      row: el.closest<HTMLElement>('.rail-row')!.title.split('\n'),
      number: el.querySelector<HTMLElement>('[data-rail-waiting="pm"]')!.title,
      spoken: el.querySelector<HTMLElement>('[data-rail-open="pm"]')!.getAttribute('aria-label'),
    });
    const words = '2 messages wait for this PM. The PM gets them by itself when you open it again.';
    const closed = { liveId: undefined };
    const own = said(await pm('suspended', { ...closed, owed: 2 }, { waiting: 2 }));
    expect(own.row).toContain(words);
    expect(own.number).toBe(words);
    expect(own.spoken).toContain('2 messages wait until you open it again');
    expect(own.spoken).not.toContain('from other sessions');

    // ...and one that another session left in its box, which is to be read and sent
    const both = said(await pm('suspended', { ...closed, owed: 2 }, { waiting: 3 }));
    expect(both.number.split('\n')).toEqual([expect.stringContaining('1 message from another session is waiting here'), words]);
    expect(both.spoken).toContain('1 message waiting from another session');

    // opening it is not enough while its work is paused
    job([item('Working')], 'paused');
    expect(said(await pm('suspended', { ...closed, owed: 1 }, { waiting: 1 })).row).toContain(
      '1 message waits for this PM. The PM gets it by itself when it is open and its work goes on.'
    );
  });

  it('from the left: the PM badge, its name, its branch, its state in words, and the AI’s icon', async () => {
    job([item('QA')]);
    const r = await pm('done');
    const at = ['[data-pm-tag]', '[data-rail-title]', '[data-pm-branch]', '[data-rail-state="pm"]', '.ai-badge'].map((sel) => q(r, sel)!);
    expect(at.slice(0, 4).map((e) => e.textContent)).toEqual(['PM', 'Builds', 'develop', 'waiting for you']);
    for (let i = 1; i < at.length; i++) {
      expect(at[i - 1].compareDocumentPosition(at[i]) & Node.DOCUMENT_POSITION_FOLLOWING, String(i)).toBeTruthy();
    }
    // one line, and no second answer to how the job stands
    expect(q(r, '[data-pm-summary], [data-pm-bar], [data-rail-label]')).toBeNull();
  });

  it('says its state in every one of them, working too', async () => {
    const said: Record<string, string | undefined> = {};
    for (const status of ['working', 'idle', 'done', 'suspended', 'crashed']) said[status] = text(await pm(status), '[data-rail-state="pm"]');
    expect(said).toEqual({ working: 'working', idle: 'calm', done: 'waiting for you', suspended: 'suspended', crashed: 'crashed' });
    expect(q(await pm('working'), '[data-rail-state="pm"]')!.dataset.quiet).toBeUndefined();
  });

  it('nobody has written to it yet: "not started", and it is marked so', async () => {
    const fresh = await pm('not-started', { conversation: undefined });
    expect(text(fresh, '[data-rail-state="pm"]')).toBe('not started');
    expect(fresh.dataset.pmNotStarted).toBe('true');
    expect((await pm('suspended')).dataset.pmNotStarted).toBeUndefined();
  });

  it('"waiting for you" can be clicked away, so the buttons that come up stay off it', async () => {
    const r = await pm('done');
    expect(!!q(r, '[data-word-edge]')).toBe(look !== 'boxed');
    job([item('QA')]);
    expect(q(await pm('done', {}, fold(true)), '[data-word-edge]')).toBeNull();
  });

  it('folded, it says what its work comes to; a pause is said open and folded', async () => {
    job([item('QA'), item('Working', { id: 'T-2', sessions: [] })]);
    expect(q(await pm('idle', {}, fold(false)), '[data-pm-words]')).toBeNull();
    expect(text(await pm('idle', {}, fold(true)), '[data-pm-words]')).toBe('2 working');
    job([item('Queued', { sessions: [] })], 'paused');
    for (const folded of [false, true]) expect(text(await pm('idle', {}, fold(folded)), '[data-pm-words]')).toBe('paused · calm');
  });

  it('has all of it on hover and for a screen reader, cut or not', async () => {
    job([item('QA')]);
    const r = await pm('working');
    const hint = r.dataset.lastPromptHint ?? r.title;
    expect(hint.split('\n')).toEqual(['Builds', 'Branch: develop', '1 QA · 0 done of 1', 'The job']);
    const b = q(r, '[data-rail-open]')!;
    expect(b.getAttribute('aria-label')).toMatch(/^Builds.*working/i);
    const about = b.getAttribute('aria-describedby')!.split(' ').map((id) => document.getElementById(id)!.textContent);
    expect(about).toEqual(['PM', 'Branch: develop, 1 working']);
  });

  it('on no branch, there is none', async () => {
    sessionStore.setProjects([]);
    const s = session('idle', { id: 'pm' });
    sessionStore.setSessions([s]);
    expect(q(await row(look, { isPm: true, session: s }), '[data-pm-branch]')).toBeNull();
  });
});

describe('the stage of the item a worker session is on', () => {
  const worker = (look: ListLook, status: string): Promise<HTMLElement> => row(look, { underPm: 'pm', session: session(status) });

  it('in Status column says that it is a stage, whatever the session is doing', async () => {
    job([item('Working')]);
    for (const status of ['working', 'idle', 'done', 'background']) {
      const r = await worker('column', status);
      expect(text(r, '[data-rail-state="c1"]'), status).toBe('stage: working');
      expect(q(r, '[data-rail-state="c1"]')!.dataset.quiet, status).toBeUndefined();
    }
  });

  it('an ending and a call for the user are not stages', async () => {
    job([item('QA', { ending: { kind: 'failed', at: AT } })]);
    expect(text(await worker('column', 'idle'), '[data-rail-state="c1"]')).toBe('failed');
  });

  it('can be cut, as any name of the user’s own: only a stage, and not in Boxed', async () => {
    job([item('Waiting for review')]);
    for (const look of LIST_LOOKS) {
      const cut = q(await worker(look, 'idle'), '[data-rail-state="c1"]')!.hasAttribute('data-stage');
      expect(cut, look).toBe(look !== 'boxed');
    }
    expect((await worker('column', 'idle')).dataset.lastPromptHint).toContain('stage: waiting for review');
    // its own state is never cut
    expect(q(await worker('column', 'needs-input'), '[data-rail-state="c1"]')!.hasAttribute('data-stage')).toBe(false);
  });

  it('is the bare word in the other looks, as it was', async () => {
    job([item('QA')]);
    for (const look of ['boxed', 'tree'] as const) expect(text(await worker(look, 'idle'), '[data-rail-state="c1"]')).toBe('QA');
  });

  it('leaves the session’s own state to the hint, after its name and with all of the stage’s, in both looks with no boxes', async () => {
    job([item('Working')]);
    for (const look of PLAIN) {
      expect((await worker(look, 'done')).dataset.lastPromptHint, look).toBe('gift-cards\nstage: working\nwaiting for you');
      expect((await worker(look, 'working')).dataset.lastPromptHint, look).toBe('gift-cards\nstage: working\nworking');
    }
    expect((await worker('boxed', 'done')).dataset.lastPromptHint).toBeUndefined();
  });
});

describe('a session that sleeps (issue 2377)', () => {
  it.each([...PLAIN, 'boxed'] as const)('%s: its row says so, asks for nothing, and says when it cannot be woken', async (look) => {
    const quiet = await row(look, { session: session('asleep', { liveId: undefined, asleep: { waiting: 0 } }) });
    expect(text(quiet, '[data-rail-state]')).toBe('sleeping');
    expect(q(quiet, '.rail-row-open')!.getAttribute('aria-label')).toMatch(/sleeping until it gets a message/);
    expect(quiet.dataset.sessionStatus).toBe('idle');
    const stuck = await row(look, { session: session('asleep', { liveId: undefined, asleep: { waiting: 1, failed: { why: 'folder' } } }) });
    expect(text(stuck, '[data-rail-state]')).toBe('cannot wake');
    expect(q(stuck, '.rail-row-open')!.getAttribute('aria-label')).toMatch(/could not be woken/);
  });
});

describe('one hint on hover', () => {
  it.each(PLAIN)('%s: a running session’s is in the last prompt’s popup, and it has no tooltip beside it', async (look) => {
    const r = await row(look, { folded: true, session: session('working') });
    expect(r.hasAttribute('title')).toBe(false);
    expect(r.dataset.lastPromptHint).toContain('Folded away');
    expect(r.dataset.lastPromptHint!.split('\n').includes('working')).toBe(look === 'column');
    // and the state is still there for a screen reader
    expect(q(r, '.rail-row-open')!.getAttribute('aria-label')).toMatch(/working/i);
  });

  it.each(PLAIN)('%s: a session that is not running has no popup, so it keeps the tooltip', async (look) => {
    const r = await row(look, { folded: true, session: session('ended', { liveId: undefined }) });
    expect(r.title).toContain('Folded away');
    expect(r.hasAttribute('data-last-prompt-hint')).toBe(false);
  });

  it('Boxed has its tooltip, as before', async () => {
    const r = await row('boxed', { folded: true, session: session('working') });
    expect(r.title).toContain('Folded away');
    expect(r.hasAttribute('data-last-prompt-hint')).toBe(false);
  });
});

describe('a worker that is a subagent', () => {
  const at = (state: SessionWorker['state']): React.JSX.Element => (
    <WorkerRow
      now={Date.parse(AT) + 12 * 60_000}
      cardId="c1"
      sessionTitle="shop"
      worker={{ id: 'w', description: 'Look', state, startedAt: Date.parse(AT) }}
    />
  );

  it('says "working" in Boxed and in Tree lines', async () => {
    for (const look of ['boxed', 'tree'] as const) {
      expect(text(await mount(look, at('working')), '[data-worker-status]'), look).toMatch(/^working/);
    }
  });

  it('in Status column has a turning ring, the word in its tooltip and in its name, and every other state in words', async () => {
    const busy = await mount('column', at('working'));
    expect(text(busy, '[data-worker-status]')).not.toContain('working');
    expect(q(busy, '.worker-ring')).not.toBeNull();
    expect(q(busy, '.worker-row')!.title).toContain('working');
    expect(q(busy, '.worker-row')!.getAttribute('aria-label')).toContain('working');
    expect(text(await mount('column', at('failed')), '[data-worker-status]')).toMatch(/^failed/);
  });

  it.each(LIST_LOOKS)('%s: is counted on the row of its session, on a button that opens the line of each (issue 2256)', async (look) => {
    act(() => setWorkers('c1', [{ id: 'w', description: 'Look', state: 'working', startedAt: 1 }]));
    const onToggle = vi.fn();
    const r = await row(look, { helpers: { open: false, controls: 'its-list', onToggle } });
    const line = q(r, '[data-rail-workers="c1"]')!;
    expect(line.textContent).toContain('1 helper');
    expect(line.textContent).toContain('1 working');
    expect([line.tagName, line.getAttribute('aria-expanded'), line.getAttribute('aria-controls')]).toEqual(['BUTTON', 'false', 'its-list']);
    act(() => line.click());
    expect(onToggle).toHaveBeenCalledTimes(1);
    // the strip's lists have no place for the lines: there it only counts
    const only = q(await row(look, {}), '[data-rail-workers="c1"]')!;
    expect([only.tagName, only.textContent]).toEqual(['SPAN', line.textContent.replace(/^[^0-9]+/, '')]);
  });

  it.each(LIST_LOOKS)('%s: a session with none says nothing about helpers', async (look) => {
    expect(q(await row(look, { helpers: { open: false, controls: 'x', onToggle: noop } }), '[data-rail-workers]')).toBeNull();
  });
});

describe('a session another one started', () => {
  const startedBy = (reported?: 'done' | 'failed' | 'blocked'): void =>
    act(() => setStartedBy({ cardId: 'c1', startedBy: { cardId: 'boss', name: 'Boss', at: AT, ...(reported ? { reported } : {}) } }));

  it.each(LIST_LOOKS)('%s: says who, where it is not listed under that one', async (look) => {
    startedBy();
    expect(text(await row(look, {}), '[data-started-by="boss"]')).toBe('started by Boss');
  });

  it.each(PLAIN)('%s: under its starter it says what it reported, and nothing before that', async (look) => {
    startedBy();
    expect(q(await row(look, { treeDepth: 1 }), '[data-started-by]')).toBeNull();
    for (const outcome of ['done', 'failed', 'blocked'] as const) {
      startedBy(outcome);
      expect(text(await row(look, { treeDepth: 1 }), '[data-started-by="boss"]')).toBe(`reported ${outcome}`);
    }
  });

  it.each(PLAIN)('%s: its starter counts what was reported, with the rows open and folded', async (look) => {
    const fold = (folded: boolean): Partial<RowProps> => ({
      session: session('done', { id: 'boss', title: 'Boss' }),
      fold: { of: 'session', folded, controls: 'x', onToggle: noop },
    });
    act(() => sessionStore.setSessions([session('done', { id: 'boss' }), session('done')]));
    startedBy();
    expect(q(await row(look, fold(false)), '[data-rail-started]')).toBeNull();
    expect(q(await row(look, fold(true)), '[data-rail-started]')).not.toBeNull();
    for (const outcome of ['done', 'failed', 'blocked'] as const) {
      startedBy(outcome);
      for (const folded of [false, true]) {
        expect(text(await row(look, fold(folded)), `[data-started-count="${outcome}"]`), outcome).toBe(`1 ${outcome}`);
      }
    }
  });
});

describe.each(PLAIN)('what is always in sight in the %s look', (look) => {
  it('the phone, while Remote Control is on: on the name’s line and not among the buttons', async () => {
    expect(q(await row(look, {}), '[data-testid="remote-control-badge"]')).toBeNull();
    act(() => applyRemoteControl('c1', { state: { status: 'on' } } as Parameters<typeof applyRemoteControl>[1]));
    const phones = [...(await row(look, {})).querySelectorAll('[data-testid="remote-control-badge"]')];
    expect(phones).toHaveLength(1);
    expect(phones[0].closest('[data-row-line]')).not.toBeNull();
    expect(phones[0].closest('[data-row-actions]')).toBeNull();
  });

  it('the AI’s icon in its ring, in front of the name', async () => {
    const r = await row(look, { session: session('working', { providerId: 'claude' }) });
    const badges = [...r.querySelectorAll('.ai-badge')];
    expect(badges).toHaveLength(1);
    expect(badges[0].compareDocumentPosition(q(r, '[data-rail-title]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(q(r, '.ai-badge .status-ring')).not.toBeNull();
  });
});

describe('clicking "waiting for you" away', () => {
  const dismissBy = (r: HTMLElement, pointerType: string): Promise<void> =>
    act(async () => {
      const click = new MouseEvent('click', { bubbles: true, cancelable: true });
      q(r, '[data-dismiss-waiting]')!.dispatchEvent(Object.assign(click, { pointerType }));
    });

  it.each(PLAIN)('%s: a finger or a pen has left before its click arrives, so the row is not held for it', async (look) => {
    for (const by of ['touch', 'pen']) {
      const r = await row(look, { session: session('done') });
      await dismissBy(r, by);
      expect(r.dataset.actionsHeld, by).toBeUndefined();
    }
  });

  it.each(PLAIN)('%s: the buttons end where the word begins, and stay away until the pointer has left', async (look) => {
    const r = await row(look, { session: session('done') });
    expect(q(r, '[data-word-edge]')!.nextElementSibling!.matches('[data-row-tail]')).toBe(true);
    await dismissBy(r, 'mouse');
    expect(r.dataset.actionsHeld).toBe('true');
    await act(async () => void r.dispatchEvent(new MouseEvent('pointerout', { bubbles: true, relatedTarget: document.body })));
    expect(r.dataset.actionsHeld).toBeUndefined();
  });

  it('is only for a row whose word can be clicked', async () => {
    for (const status of ['idle', 'working', 'needs-input']) expect(q(await row('tree', { session: session(status) }), '[data-word-edge]'), status).toBeNull();
    expect(q(await row('boxed', { session: session('done') }), '[data-word-edge]')).toBeNull();
  });
});
