// @vitest-environment jsdom
// Worker sessions' requests in the PM session (issue 2195), mounted. One test or
// more for each line of the item's acceptance list; the real app, with the
// answer arriving in the right session, is `e2e/pm-worker-asks.spec.ts`.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ASK_USER_QUESTION_TOOL } from '../../../shared/ask-user-question';
import type { PermissionRequestDto } from '../../../shared/ipc/permissions';
import type { Job, JobItem } from '../../../shared/pm';
import { initI18nForTests } from '../i18n/test-i18n';
import { resetAnnouncementsForTest, subscribeAnnouncements } from '../lib/live-region';
import { resetPmRecordsForTest, setPmRecord } from '../lib/pm-records';
import { REARM_CEILING_MS, REARM_MS } from '../lib/rearm';
import { resetSessionOpenerForTest, setSessionOpener } from '../lib/session-link';
import { resetSaidForTest } from '../lib/worker-asks';
import type { RailSession } from '../model/types';
import { sessionStore } from '../store/session-store';
import { FeedView } from './FeedView';
import { PmBoard } from './PmBoard';
import { WorkerAsks } from './WorkerAsks';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const AT = '2026-12-24T10:00:00.000Z';
const PM = 'pm';
let host: HTMLDivElement;
let root: Root;
let n = 0;
const heard: string[] = [];
const opened: string[] = [];
const decidePermission = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const allowAllSession = vi.fn<(id: string) => Promise<unknown>>();
const allowFileForSession = vi.fn(async (_id: string, path: string) => path);

const at = (cardId: string, purpose: 'work' | 'review' = 'work') => ({ cardId, name: `${cardId} at start`, at: AT, purpose });
const item = (id: string, sessions: JobItem['sessions'], over: Partial<JobItem> = {}): JobItem => ({
  id,
  title: `Title ${id}`,
  stage: 'Working',
  history: [{ stage: 'Working', at: AT }],
  sessions,
  ...over,
});
const job = (over: Partial<Job> = {}): Job => ({
  id: 'j',
  text: 'The job',
  folder: '/r',
  template: { id: 'code', name: 'Code', stages: ['Queued', 'Working', 'QA', 'Done'] },
  atOnce: 5,
  overrides: {},
  state: 'running',
  startedAt: AT,
  items: [item('1', [at('w1')]), item('2', [at('w2'), at('r2', 'review')]), item('3', [at('w3')])],
  ...over,
});
const session = (id: string, over: Partial<RailSession> = {}): RailSession => ({
  id,
  title: `Card ${id}`,
  status: 'working',
  liveId: `live-${id}`,
  ...over,
});
const SESSIONS = [PM, 'w1', 'w2', 'r2', 'w3', 'other'].map((id) => session(id));

const approval = (cardId: string, input: Record<string, unknown> = { command: `run-${cardId}` }, tool = 'Bash'): PermissionRequestDto => ({
  requestId: `q${++n}-${cardId}`,
  sessionId: `live-${cardId}`,
  cardId,
  tool,
  input,
});
const QUESTION = { questions: [{ question: 'Which colour?', options: [{ label: 'Red' }, { label: 'Blue' }] }] };
const question = (cardId: string): PermissionRequestDto => approval(cardId, QUESTION, ASK_USER_QUESTION_TOOL);

const ask = (...rs: PermissionRequestDto[]): Promise<void> => act(async () => sessionStore.addPendingPermissions(rs));
/** main says that it holds the request no more, whoever answered */
const over = (r: PermissionRequestDto): Promise<void> => act(async () => sessionStore.removePendingPermission(r.requestId));
const wait = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const settle = (): Promise<void> => wait(REARM_MS + 1);
const put = (j: Job | undefined): Promise<void> =>
  act(async () => setPmRecord({ cardId: PM, record: { cardId: PM, ...(j ? { job: j } : {}), past: [] } }));
const show = (beside?: string): Promise<void> =>
  act(async () => root.render(<><textarea /><WorkerAsks pmCardId={PM} place="session" visible beside={beside} /></>));

const $ = <T extends HTMLElement = HTMLElement>(sel: string): T => host.querySelector<T>(sel)!;
const strip = (): HTMLElement => $('[data-worker-asks]');
const who = (): string | undefined => host.querySelector('[data-worker-asks-who]')?.textContent ?? undefined;
const note = (): string => host.querySelector('[data-worker-asks-note]')?.textContent ?? '';
const button = (words: string, within: HTMLElement = host): HTMLButtonElement =>
  [...within.querySelectorAll('button')].find((b) => b.textContent === words)!;
const click = (el: HTMLElement): Promise<void> =>
  act(async () => {
    el.focus();
    el.click();
  });
const pointer = (el: HTMLElement, type: 'pointerover' | 'pointerout'): Promise<void> =>
  act(async () => void el.dispatchEvent(new MouseEvent(type, { bubbles: true })));

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
  heard.length = 0;
  opened.length = 0;
  decidePermission.mockReset().mockResolvedValue(true);
  allowAllSession.mockReset().mockResolvedValue(undefined);
  allowFileForSession.mockClear();
  (window as unknown as { switchboard: unknown }).switchboard = {
    sessions: { decidePermission, allowAllSession, allowFileForSession },
  };
  sessionStore.setSessions(SESSIONS);
  setSessionOpener((cardId, via) => opened.push(`${cardId} ${via}`));
  subscribeAnnouncements((text) => heard.push(text));
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await put(job());
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  for (const r of sessionStore.getState().pendingPermissions) sessionStore.removePendingPermission(r.requestId);
  sessionStore.setSessions([]);
  resetPmRecordsForTest();
  resetSessionOpenerForTest();
  resetAnnouncementsForTest();
  resetSaidForTest();
  delete (window as unknown as { switchboard?: unknown }).switchboard;
  vi.useRealTimers();
});

describe('what it shows', () => {
  it('is empty while nobody asks, and on a session that is no PM session it is not there', async () => {
    await show();
    expect(strip().children.length).toBe(0);
    await act(async () => setPmRecord({ cardId: PM }));
    expect(host.querySelector('[data-worker-asks]')).toBeNull();
  });

  it('names the item and the session, and says when it is the review that asks', async () => {
    await show();
    const r = approval('r2');
    await ask(question('w1'), r);
    expect(who()).toBe('1 asks');
    expect(strip().textContent).toContain('Card w1');
    await click($('[data-worker-asks-next]'));
    expect(who()).toBe('2 review needs your approval');
    expect(strip().textContent).toContain('Card r2');
    expect(strip().textContent).toContain('run-r2');
  });

  it('only the sessions of the running job: not its own, not a stranger’s, none once it is over', async () => {
    await show();
    await ask(approval(PM), approval('other'));
    expect(strip().children.length).toBe(0);
    await ask(approval('w1'));
    expect(who()).toBe('1 needs your approval');
    await put(job({ state: 'paused' }));
    expect(who()).toBe('1 needs your approval');
    await put(job({ state: 'finished' }));
    expect(strip().children.length).toBe(0);
  });

  it('nothing on a PM session that is suspended', async () => {
    await show();
    await ask(approval('w1'));
    await act(async () => sessionStore.setSessions([session(PM, { status: 'suspended', liveId: undefined }), ...SESSIONS.slice(1)]));
    expect(strip().children.length).toBe(0);
  });

  it('a request that is cut, or has a field with no place in the preview, says so; one that is whole does not', async () => {
    await show();
    const whole = approval('w1', { command: 'x'.repeat(1500), description: 'long' });
    await ask(whole);
    expect(host.querySelector('[data-worker-asks-cut]')).toBeNull();
    await over(whole);
    await ask(approval('w1', { command: 'x'.repeat(1501) }));
    expect($('[data-worker-asks-cut]').textContent).toContain('not shown here');
    expect($('[data-worker-asks-open]')).toBeTruthy();
  });

  it('writes a long path out in full, and a long command once: the preview below has it', async () => {
    const summary = (): string => $('[data-approval-bar] span[style*="flex: 1"]').style.textOverflow;
    await show();
    await ask(approval('w1', { file_path: `/r/${'deep/'.repeat(60)}a.ts`, content: 'x' }, 'Write'));
    expect(summary()).toBe('');
    await over(sessionStore.getState().pendingPermissions[0]);
    await ask(approval('w1', { command: 'run '.repeat(200) }));
    expect(summary()).toBe('ellipsis');
  });

  it('opens the session that asks', async () => {
    await show();
    await ask(approval('w1'));
    await click($('[data-worker-asks-open]'));
    expect(opened).toEqual(['w1 pm-asks']);
    expect(decidePermission).not.toHaveBeenCalled();
  });
});

describe('answering is the same as in the worker session', () => {
  it('a question with choices: the pick goes back under the request’s own id', async () => {
    await show();
    const q = question('w1');
    await ask(q);
    await settle();
    await click($('[data-question-option="Blue"]'));
    await click($('[data-testid="question-submit"]'));
    expect(decidePermission).toHaveBeenCalledTimes(1);
    const [id, decision, , input] = decidePermission.mock.calls[0];
    expect([id, decision]).toEqual([q.requestId, 'allow']);
    expect(input).toMatchObject({ ...QUESTION, answers: { 'Which colour?': 'Blue' } });
    await over(q);
    expect(strip().children.length).toBe(0);
    // answered from here: that is not "already answered"
    expect(note()).toBe('');
  });

  it('Allow, Deny, and Deny with the reason', async () => {
    await show();
    const [a, b, c] = [approval('w1'), approval('w2'), approval('r2')];
    await ask(a, b, c);
    await settle();
    await click(button('Allow'));
    await over(a);
    await settle();
    await click(button('Deny'));
    await over(b);
    await settle();
    await click($('[data-approval-deny-feedback]'));
    const field = $<HTMLTextAreaElement>('[data-deny-feedback-input]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'use the other file');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click($('[data-deny-feedback-send]'));
    expect(decidePermission.mock.calls.map((x) => x.slice(0, 3))).toEqual([
      [a.requestId, 'allow', undefined],
      [b.requestId, 'deny', undefined],
      [c.requestId, 'deny', 'use the other file'],
    ]);
  });

  it('"Allow all" is a grant for that one session, and answers no other request that was waiting', async () => {
    await show();
    const [a, b] = [approval('w1'), approval('w2')];
    const second = approval('w1', { command: 'second' });
    await ask(a, b, second);
    await settle();
    await click(button('Allow all (this session)'));
    expect(allowAllSession.mock.calls).toEqual([['live-w1']]);
    expect(sessionStore.isAllowAll('live-w2')).toBe(false);
    expect(decidePermission.mock.calls.map((x) => x[0])).toEqual([a.requestId]);
    sessionStore.setAllowAllFromMain('live-w1', false);
  });

  it('"Allow all" lets through what the session asked before the grant was made', async () => {
    await show();
    const a = approval('w1');
    await ask(a);
    await settle();
    let grant: (v: unknown) => void = () => undefined;
    allowAllSession.mockImplementationOnce(() => new Promise((ok) => (grant = ok)));
    await click(button('Allow all (this session)'));
    const between = approval('w1', { command: 'between' });
    const asked = question('w1');
    await ask(between, asked);
    await act(async () => grant(undefined));
    // a question is never answered by a grant
    expect(decidePermission.mock.calls.map((x) => x[0])).toEqual([a.requestId, between.requestId]);
    sessionStore.setAllowAllFromMain('live-w1', false);
  });

  it('"Approve all in this file" is a grant for that file in that session', async () => {
    await show();
    await ask(approval('w2', { file_path: '/r/a.ts', old_string: 'a', new_string: 'b' }, 'Edit'));
    await settle();
    await click($('[data-approval-allow-file]'));
    expect(allowFileForSession.mock.calls).toEqual([['live-w2', '/r/a.ts']]);
    expect(decidePermission).toHaveBeenCalledTimes(1);
  });
});

describe('several at once', () => {
  it('oldest first; one that arrives changes the count and nothing else', async () => {
    await show();
    const [a, b, c] = [question('w1'), approval('w2'), approval('w3')];
    await ask(a, b);
    expect($('[data-worker-asks-count]').textContent).toBe('1 of 2');
    await settle();
    await click($('[data-question-option="Red"]'));
    const body = $('[data-worker-asks-request]');
    await ask(c);
    expect($('[data-worker-asks-request]')).toBe(body);
    expect($('[data-question-option="Red"]').getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe($('[data-question-option="Red"]'));
    expect($('[data-worker-asks-count]').textContent).toBe('1 of 3');
  });

  it('next and previous walk round; the answer goes to the one that is shown', async () => {
    await show();
    const [a, b, c] = [approval('w1'), approval('w2'), approval('w3')];
    await ask(a, b, c);
    await click($('[data-worker-asks-previous]'));
    expect(who()).toBe('3 needs your approval');
    await click($('[data-worker-asks-previous]'));
    expect(who()).toBe('2 needs your approval');
    await settle();
    await click(button('Allow'));
    expect(decidePermission.mock.calls[0][0]).toBe(b.requestId);
    await over(b);
    expect(who()).toBe('1 needs your approval');
  });
});

describe('nothing is answered by mistake', () => {
  it('it does not take the focus or touch the text when a request arrives', async () => {
    await show();
    const box = $<HTMLTextAreaElement>('textarea');
    box.value = 'half a sentence';
    box.focus();
    box.setSelectionRange(4, 4);
    await ask(question('w1'), approval('w2'));
    await settle();
    expect(document.activeElement).toBe(box);
    expect([box.value, box.selectionStart]).toEqual(['half a sentence', 4]);
  });

  it('a request takes no answer until it has been shown for a moment', async () => {
    await show();
    await ask(approval('w1'));
    await click(button('Allow'));
    await wait(REARM_MS - 10);
    await click(button('Allow'));
    expect(decidePermission).not.toHaveBeenCalled();
    await wait(20);
    await click(button('Allow'));
    expect(decidePermission).toHaveBeenCalledTimes(1);
  });

  it('the second click of a double click does not reach the next request', async () => {
    await show();
    const [a, b] = [approval('w1'), approval('w2')];
    await ask(a, b);
    await settle();
    await click(button('Allow'));
    await click(button('Allow'));
    await over(a);
    await click(button('Allow'));
    expect(decidePermission.mock.calls.map((x) => x[0])).toEqual([a.requestId]);
    expect(note()).toBe('');
  });

  it('after an answer from the keyboard the focus is on the frame, where Enter does nothing', async () => {
    await show();
    const [a, b] = [approval('w1'), approval('w2')];
    await ask(a, b);
    await settle();
    await click(button('Allow'));
    await over(a);
    expect(document.activeElement).toBe(strip());
    await settle();
    await click(button('Deny'));
    await over(b);
    // also when it was the last one: not in the message box
    expect(document.activeElement).toBe(strip());
  });

  it('a strip that has just moved takes no answer: another button was there', async () => {
    let low = 500;
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ bottom: low, top: 0 }) as DOMRect);
    await show('own-bar');
    await ask(approval('w1'));
    await settle();
    low = 600;
    await show(undefined);
    await click(button('Allow'));
    expect(decidePermission).not.toHaveBeenCalled();
    await settle();
    await click(button('Allow'));
    expect(decidePermission).toHaveBeenCalledTimes(1);
    rect.mockRestore();
  });

  it('Enter in the free text of a request that has just come sends nothing', async () => {
    await show();
    const [a, b] = [question('w1'), question('w2')];
    await ask(a, b);
    await click($('[data-worker-asks-next]'));
    await act(async () =>
      void $('[data-question-option="Red"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    );
    expect($('[data-question-option="Red"]').getAttribute('aria-checked')).toBe('false');
    await click($('[data-testid="question-submit"]'));
    expect(decidePermission).not.toHaveBeenCalled();
  });

  it('when an answer never lands, the buttons come back', async () => {
    await show();
    await ask(approval('w1'));
    await settle();
    decidePermission.mockReturnValueOnce(new Promise(() => undefined));
    await click(button('Allow'));
    await click(button('Allow'));
    expect(decidePermission).toHaveBeenCalledTimes(1);
    await wait(REARM_CEILING_MS);
    await click(button('Allow'));
    expect(decidePermission).toHaveBeenCalledTimes(2);
  });
});

describe('a request that ends somewhere else', () => {
  it('goes at once; the user who was in it reads why, for a while', async () => {
    await show();
    const a = approval('w1');
    await ask(a);
    await settle();
    await pointer($('.wa-head'), 'pointerover');
    await over(a);
    expect(host.querySelector('[data-worker-asks-request]')).toBeNull();
    expect(note()).toContain('1 needs your approval: that was already answered');
    expect(heard.at(-1)).toBe(note());
    await wait(6_001);
    expect(note()).toBe('');
  });

  it('says nothing to a user who was somewhere else', async () => {
    await show();
    const a = approval('w1');
    await ask(a);
    await over(a);
    expect(note()).toBe('');
  });

  it('a late click does nothing and says so, and a late "Allow all" grants nothing', async () => {
    await show();
    await ask(approval('w1'));
    await settle();
    decidePermission.mockResolvedValueOnce(false);
    await click(button('Allow all (this session)'));
    expect(allowAllSession).not.toHaveBeenCalled();
    expect(sessionStore.isAllowAll('live-w1')).toBe(false);
    expect(host.querySelector('[data-worker-asks-request]')).toBeNull();
    expect(note()).toContain('already answered');
  });

  it('a late "Approve all in this file" grants nothing', async () => {
    await show();
    await ask(approval('w1', { file_path: '/r/a.ts', content: 'x' }, 'Write'));
    await settle();
    decidePermission.mockResolvedValueOnce(false);
    await click($('[data-approval-allow-file]'));
    expect(allowFileForSession).not.toHaveBeenCalled();
  });

  it('an answer that could not be sent keeps the request, and says so', async () => {
    await show();
    await ask(approval('w1'));
    await settle();
    decidePermission.mockRejectedValueOnce(new Error('no channel'));
    await click(button('Allow'));
    expect(who()).toBe('1 needs your approval');
    expect(note()).toContain('could not be sent');
    // the note is a line of its own, so the strip may have moved
    await settle();
    await click(button('Allow'));
    expect(decidePermission).toHaveBeenCalledTimes(2);
  });
});

describe('a screen reader', () => {
  it('hears each request once, also when the strip is drawn again', async () => {
    await show();
    await ask(question('w1'));
    expect(heard).toHaveLength(1);
    expect(heard[0]).toContain('1 asks');
    expect(host.querySelector('[data-testid="question-panel"] [role="status"]')).toBeNull();
    await act(async () => root.render(null));
    await show();
    expect(heard).toHaveLength(1);
    await ask(approval('w2'));
    expect(heard).toHaveLength(2);
    expect(heard[1]).toContain('2 needs your approval');
    expect(heard[1]).not.toContain('1 asks');
  });
});

describe('on the board', () => {
  const board = (): Promise<void> => act(async () => root.render(<PmBoard cardId={PM} title="PM" />));
  const row = (id: string): HTMLElement => $(`[data-pm-row="${id}"]`);
  const order = (): string[] => [...host.querySelectorAll<HTMLElement>('[data-pm-row]')].map((r) => r.dataset.pmRow!);
  const status = (id: string, to: RailSession['status']): Promise<void> =>
    act(async () => sessionStore.setSessions(sessionStore.getState().sessions.map((s) => (s.id === id ? { ...s, status: to } : s))));

  it('the list: each request in its own item’s row, answered there, and the row does not open', async () => {
    await board();
    const [a, b] = [approval('w2'), approval('w3')];
    await ask(a, b);
    await settle();
    expect(row('1').querySelector('[data-worker-asks-request]')).toBeNull();
    expect(row('2').textContent).toContain('run-w2');
    await click(button('Allow', row('3')));
    expect(decidePermission.mock.calls.map((x) => x[0])).toEqual([b.requestId]);
    expect(opened).toEqual([]);
  });

  it('while the user is in one, another that asks does not move it; it comes when he leaves', async () => {
    await board();
    await status('w2', 'needs-permission');
    const mine = approval('w2');
    await ask(mine);
    expect(order()).toEqual(['2', '1', '3']);
    await pointer($('.wa-head'), 'pointerover');
    await status('w1', 'needs-permission');
    await ask(approval('w1'));
    expect(order()).toEqual(['2', '1', '3']);
    expect(row('1').querySelector('[data-worker-asks-request]')).toBeNull();
    await pointer($('.wa-head'), 'pointerout');
    expect(order()).toEqual(['1', '2', '3']);
    expect(row('1').querySelector('[data-worker-asks-request]')).toBeTruthy();
  });

  it('the columns: one strip above them, with every request of the job', async () => {
    await board();
    await click($('[data-board-layout="columns"]'));
    await ask(approval('w1'), question('r2'));
    expect(host.querySelectorAll('[data-worker-asks]')).toHaveLength(1);
    expect(strip().dataset.workerAsks).toBe('columns');
    expect($('[data-worker-asks-count]').textContent).toBe('1 of 2');
    await click($('[data-board-layout="list"]'));
  });
});

describe('a session that went from one item to another', () => {
  it('is with the item it works on now', async () => {
    const ended = { ending: { kind: 'cancelled', at: AT } } as unknown as Partial<JobItem>;
    await put(job({ items: [item('2', [at('w1')]), item('1', [at('w1')], ended)] }));
    await show();
    await ask(question('w1'));
    expect(who()).toBe('2 asks');
  });
});

describe('the PM session’s own bar', () => {
  const decided: string[] = [];
  const own = (requestId?: string): Promise<void> =>
    act(async () =>
      root.render(
        <FeedView
          sessionId={`live-${PM}`}
          cardId={PM}
          visible
          controlsLock={null}
          approval={requestId ? { requestId, tool: 'Bash', input: { command: 'mine' } } : null}
          onDecide={(d) => decided.push(d)}
        />
      )
    );
  const allow = (): HTMLButtonElement => button('Allow', $('[data-approval-bar="Bash"]:not([data-worker-asks] *)'));
  beforeEach(() => {
    decided.length = 0;
    const none = (): void => {};
    Object.assign(window.switchboard, {
      transcripts: { blocks: () => Promise.resolve([]), onBlock: () => none, onReset: () => none },
    });
    Object.assign(window.switchboard.sessions, { slashCommands: () => Promise.resolve([]) });
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = none;
        unobserve = none;
        disconnect = none;
      }
    );
  });
  afterEach(() => void vi.unstubAllGlobals());

  it('comes under the strip, and takes no answer for a moment: a button of the strip was there', async () => {
    await own();
    await ask(question('w1'));
    await own('own-1');
    expect(strip().compareDocumentPosition(allow()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await click(allow());
    expect(decided).toEqual([]);
    await settle();
    await click(allow());
    expect(decided).toEqual(['allow']);
  });

  it('answers at once, as it always did, when no worker session asks', async () => {
    await own('own-2');
    await click(allow());
    expect(decided).toEqual(['allow']);
  });
});
