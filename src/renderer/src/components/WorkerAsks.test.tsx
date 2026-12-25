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
import { LOOK_MS } from '../lib/moved-under';
import { REARM_CEILING_MS, REARM_MS } from '../lib/rearm';
import { resetSessionOpenerForTest, setSessionOpener } from '../lib/session-link';
import { resetSaidForTest } from '../lib/worker-asks';
import type { RailSession } from '../model/types';
import { sessionStore } from '../store/session-store';
import { ApprovalBar } from './ApprovalBar';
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
const allowHeldFile = vi.fn<(id: string) => Promise<unknown>>();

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
const show = (): Promise<void> =>
  act(async () => root.render(<><WorkerAsks pmCardId={PM} place="session" visible /><textarea /></>));

const $ = <T extends HTMLElement = HTMLElement>(sel: string): T => host.querySelector<T>(sel)!;
const strip = (): HTMLElement => $('[data-worker-asks]');
const who = (): string | undefined => host.querySelector('[data-worker-asks-who]')?.textContent ?? undefined;
/** the names behind the one that is shown, and what stands before them */
const waiting = (): string => host.querySelector('[data-worker-asks-waiting] span')?.textContent ?? '';
const names = (): string[] => [...host.querySelectorAll('[data-worker-asks-jump]')].map((b) => b.textContent ?? '');
const jump = (r: PermissionRequestDto): Promise<void> => click($(`[data-worker-asks-jump="${r.requestId}"]`));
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
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date'] });
  heard.length = 0;
  opened.length = 0;
  decidePermission.mockReset().mockResolvedValue(true);
  allowAllSession.mockReset().mockResolvedValue(undefined);
  allowHeldFile.mockReset().mockResolvedValue(true);
  (window as unknown as { switchboard: unknown }).switchboard = {
    sessions: { decidePermission, allowAllSession, allowHeldFile },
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
    expect(who()).toBe('1 Title 1: 1 question');
    expect(strip().textContent).toContain('Card w1');
    await jump(r);
    expect(who()).toBe('2 review Title 2: needs your approval');
    expect(strip().textContent).toContain('Card r2');
    expect(strip().textContent).toContain('run-r2');
  });

  it('only the sessions of the running job: not its own, not a stranger’s, none once it is over', async () => {
    await show();
    await ask(approval(PM), approval('other'));
    expect(strip().children.length).toBe(0);
    await ask(approval('w1'));
    expect(who()).toBe('1 Title 1: needs your approval');
    await put(job({ state: 'paused' }));
    expect(who()).toBe('1 Title 1: needs your approval');
    await put(job({ state: 'finished' }));
    expect(strip().children.length).toBe(0);
  });

  it('nothing on a PM session that is suspended', async () => {
    await show();
    await ask(approval('w1'));
    await act(async () => sessionStore.setSessions([session(PM, { status: 'suspended', liveId: undefined }), ...SESSIONS.slice(1)]));
    expect(strip().children.length).toBe(0);
  });

  it('says how many questions there are', async () => {
    await show();
    const three = [1, 2, 3].map((q) => ({ ...QUESTION.questions[0], question: `Question ${q}?` }));
    await ask(approval('w1', { questions: three }, ASK_USER_QUESTION_TOOL));
    expect(who()).toBe('1 Title 1: 3 questions');
  });

  it('names what is not shown of a request, and sends the user to the session for it', async () => {
    await show();
    const whole = approval('w1', { command: 'x'.repeat(1500), description: 'long' });
    await ask(whole);
    expect(host.querySelector('[data-approval-left-out]')).toBeNull();
    await over(whole);
    await ask(approval('w1', { command: 'x'.repeat(1501), run_in_background: true }));
    expect($('[data-approval-left-out]').textContent).toBe(
      'Not shown in full here: command, run_in_background. Open the session to read all of it before you answer.'
    );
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

  it('"Approve all in this file" is one step in main, by the request’s own id', async () => {
    await show();
    const r = approval('w2', { file_path: '/r/a.ts', old_string: 'a', new_string: 'b' }, 'Edit');
    await ask(r);
    await settle();
    await click($('[data-approval-allow-file]'));
    expect(allowHeldFile.mock.calls).toEqual([[r.requestId]]);
    expect(decidePermission).not.toHaveBeenCalled();
  });
});

describe('several at once: a queue', () => {
  it('one set at a time, oldest first; the next one comes only when it is answered', async () => {
    await show();
    const [a, b, c] = [question('w1'), question('w2'), approval('r2')];
    await ask(a, b, c);
    expect(who()).toBe('1 Title 1: 1 question');
    expect(host.querySelectorAll('[data-testid="question-panel"]')).toHaveLength(1);
    expect([waiting(), names()]).toEqual(['2 more waiting:', ['2', '2 review']]);
    await settle();
    await click($('[data-question-option="Red"]'));
    await click($('[data-testid="question-submit"]'));
    await over(a);
    expect(who()).toBe('2 Title 2: 1 question');
    expect([waiting(), names()]).toEqual(['1 more waiting:', ['2 review']]);
    await over(b);
    expect(who()).toBe('2 review Title 2: needs your approval');
    expect(names()).toEqual([]);
  });

  it('one that arrives, or ends behind it, changes the names and nothing else', async () => {
    await show();
    const [a, b, c] = [question('w1'), approval('w2'), approval('w3')];
    await ask(a, b);
    await settle();
    await click($('[data-question-option="Red"]'));
    const body = $('[data-worker-asks-request]');
    const same = (): void => {
      expect($('[data-worker-asks-request]')).toBe(body);
      expect($('[data-question-option="Red"]').getAttribute('aria-checked')).toBe('true');
      expect(document.activeElement).toBe($('[data-question-option="Red"]'));
    };
    await ask(c);
    same();
    expect(names()).toEqual(['2', '3']);
    await over(b);
    same();
    expect(names()).toEqual(['3']);
    expect(note()).toBe('');
  });

  it('a name jumps to that one, and the rest keep their order', async () => {
    await show();
    const [a, b, c] = [approval('w1'), approval('w2'), approval('w3')];
    await ask(a, b, c);
    await jump(c);
    expect(who()).toBe('3 Title 3: needs your approval');
    expect(heard.at(-1)).toBe('3 Title 3: needs your approval');
    expect(names()).toEqual(['1', '2']);
    // the name that was pressed is gone, and the focus is on the frame
    expect(document.activeElement).toBe(strip());
    await settle();
    await click(button('Allow'));
    expect(decidePermission.mock.calls[0][0]).toBe(c.requestId);
    await over(c);
    expect(who()).toBe('1 Title 1: needs your approval');
    expect(names()).toEqual(['2']);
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

  describe('a button that has just moved', () => {
    let top = 500;
    let scrolled = 0;
    beforeEach(() => {
      [top, scrolled] = [500, 0];
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ left: 0, top: top - scrolled }) as DOMRect);
      vi.spyOn(Element.prototype, 'scrollTop', 'get').mockImplementation(function (this: Element) {
        return this === host ? scrolled : 0;
      });
    });
    afterEach(() => void vi.restoreAllMocks());

    it('takes no press, whatever moved it: the strip itself was not drawn again', async () => {
      await show();
      await ask(approval('w1'));
      await settle();
      top = 434;
      await click(button('Allow'));
      expect(decidePermission).not.toHaveBeenCalled();
      expect($('.wa-body').dataset.armed).toBe('false');
      await wait(REARM_MS + LOOK_MS);
      expect($('.wa-body').dataset.armed).toBe('true');
      await click(button('Allow'));
      expect(decidePermission).toHaveBeenCalledTimes(1);
    });

    it('nor when it moved between two looks and then stood still for a little', async () => {
      await show();
      await ask(approval('w1'));
      await settle();
      top = 434;
      await wait(REARM_MS - 50);
      await click(button('Allow'));
      expect(decidePermission).not.toHaveBeenCalled();
    });

    it('takes one when it is where the user scrolled it', async () => {
      await show();
      await ask(approval('w1'));
      await settle();
      scrolled = 120;
      await click(button('Allow'));
      expect(decidePermission).toHaveBeenCalledTimes(1);
    });

    it('takes one when the user’s own press moved it', async () => {
      await show();
      await ask(question('w1'));
      await settle();
      await click($('[data-question-option="Red"]'));
      top = 480;
      await wait(1);
      await click($('[data-testid="question-submit"]'));
      expect(decidePermission).toHaveBeenCalledTimes(1);
    });

    it('does not hold back what is typed, only the press of a button', async () => {
      await show();
      await ask(question('w1'));
      await settle();
      await click($('[data-question-option="__other__"]'));
      const field = $('[data-question-other-input]');
      const key = (k: string, on: HTMLElement): Promise<boolean> =>
        act(async () => on.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })));
      await wait(1);
      top = 434;
      expect(await key(' ', field)).toBe(true);
      expect(await key('a', field)).toBe(true);
      expect(await key(' ', $('[data-question-option="Red"]'))).toBe(false);
      expect($('[data-question-option="Red"]').getAttribute('aria-checked')).toBe('false');
    });
  });

  describe('a request that does not fit', () => {
    let room = 90;
    beforeEach(() => {
      room = 90;
      const isText = (el: Element): boolean => el.matches('[data-preview]');
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) {
        return isText(this) ? room : 200;
      });
      vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
        return isText(this) ? 400 : 200;
      });
    });
    afterEach(() => void vi.restoreAllMocks());

    it('is not offered: there is a line about it, and no answer that allows goes out', async () => {
      await show();
      await ask(approval('w1'));
      await settle();
      expect(host.querySelector('[data-worker-asks-small]')).toBeNull();
      room = 12;
      // in the moment before the strip has seen it
      await click(button('Allow'));
      expect(decidePermission).not.toHaveBeenCalled();
      expect($('[data-worker-asks-small]').textContent).toContain('open the session');
      expect($('.wa-body').dataset.small).toBe('true');
      expect($('[data-worker-asks-open]')).toBeTruthy();
      room = 90;
      await settle();
      expect(host.querySelector('[data-worker-asks-small]')).toBeNull();
      await click(button('Allow'));
      expect(decidePermission).toHaveBeenCalledTimes(1);
    });

    it('says that the text goes on below, until its end is on screen, and in no room of the text', async () => {
      let scrolled = 0;
      vi.spyOn(Element.prototype, 'scrollTop', 'get').mockImplementation(() => scrolled);
      const sign = (): HTMLElement | null => host.querySelector('[data-worker-asks-more]');
      await show();
      await ask(approval('w1'));
      await settle();
      expect(sign()?.textContent).toBe('More below: scroll to the end');
      expect(sign()?.parentElement).toBe($('.wa-body'));
      expect($('[data-approval-bar]').contains(sign())).toBe(false);
      scrolled = 150;
      await settle();
      expect(sign()).not.toBeNull();
      scrolled = 310; // 400 of text in 90
      await settle();
      expect(sign()).toBeNull();
      // where there is too little room to show it at all, the words about that are enough
      scrolled = 0;
      room = 12;
      await settle();
      expect(sign()).toBeNull();
    });

    it('nor is a question; but one that is being answered stays', async () => {
      vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(300);
      await show();
      await ask(question('w1'));
      await settle();
      expect($('[data-worker-asks-small]')).toBeTruthy();
      await act(async () => $('[data-question-option="Red"]').focus());
      await settle();
      expect(host.querySelector('[data-worker-asks-small]')).toBeNull();
    });

    it('can still be turned down with the reason that was being written', async () => {
      await show();
      await ask(approval('w1'));
      await settle();
      await click($('[data-approval-deny-feedback]'));
      room = 12;
      await settle();
      expect(document.activeElement).toBe($('[data-deny-feedback-input]'));
      await click($('[data-deny-feedback-send]'));
      expect(decidePermission.mock.calls[0][1]).toBe('deny');
    });
  });

  it('Shift+Tab from the message box lands on the frame, not on the button that says no', async () => {
    await show();
    await ask(approval('w1'));
    await settle();
    const box = $('textarea');
    // as the browser does it: the key, and then the focus on the last control
    const back = (to: HTMLElement): Promise<void> =>
      act(async () => {
        (document.activeElement ?? box).dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));
        to.focus();
      });
    box.focus();
    await back($('[data-approval-deny-feedback]'));
    expect(document.activeElement).toBe(strip());
    // inside it, Shift+Tab goes from one control to the one before
    await act(async () => $('[data-approval-deny-feedback]').focus());
    await wait(1);
    await back(button('Deny'));
    expect(document.activeElement).toBe(button('Deny'));
    // and with the pointer nothing changes
    await act(async () => box.focus());
    await wait(1);
    await act(async () => button('Allow').focus());
    expect(document.activeElement).toBe(button('Allow'));
  });

  it('Enter in the free text of a request that has just come sends nothing', async () => {
    await show();
    const [a, b] = [question('w1'), question('w2')];
    await ask(a, b);
    await jump(b);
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
  it('goes at once and without a word, also for a user who was in it: he pressed nothing', async () => {
    await show();
    const a = approval('w1');
    await ask(a, approval('w2'));
    await settle();
    // "Open the session", and it is allowed there
    await pointer($('.wa-head'), 'pointerover');
    await click($('[data-worker-asks-open]'));
    await over(a);
    expect(who()).toBe('2 Title 2: needs your approval');
    await settle();
    expect(note()).toBe('');
    expect(strip().textContent).toContain('Card w2');
  });

  it('a press just after it went was meant for it: not taken, and says so, in no room of its own, for a while', async () => {
    await show();
    const a = approval('w1');
    await ask(a, approval('w2'));
    await settle();
    await over(a);
    // the text is no button
    await click($('[data-preview="command"]'));
    expect(note()).toBe('');
    await click(button('Allow'));
    expect(decidePermission).not.toHaveBeenCalled();
    expect(note()).toBe('1 Title 1: already answered, or it ran out. Nothing was sent.');
    expect(heard.at(-1)).toBe(note());
    // in the line that is always there, in the place of the session's name
    expect($('[data-worker-asks-note]').parentElement!.className).toBe('wa-line');
    expect(strip().children).toHaveLength(3);
    expect(strip().textContent).not.toContain('Card w2');
    await settle();
    await click(button('Allow'));
    expect(decidePermission).toHaveBeenCalledTimes(1);
  });

  it('a press too soon on one that comes long after it says nothing about it', async () => {
    await show();
    const a = approval('w1');
    await ask(a);
    await settle();
    await over(a);
    await wait(10_000);
    await ask(approval('w2'));
    await click(button('Allow'));
    expect(decidePermission).not.toHaveBeenCalled();
    expect(note()).toBe('');
  });

  it('those words go by themselves while another request is shown, too', async () => {
    await show();
    await ask(approval('w1'), approval('w2'));
    await settle();
    decidePermission.mockResolvedValueOnce(false);
    await click(button('Allow'));
    expect(who()).toBe('2 Title 2: needs your approval');
    expect(note()).toContain('1 Title 1: already answered');
    await wait(6_001);
    expect(note()).toBe('');
    expect(strip().textContent).toContain('Card w2');
  });

  it('a press just after the user himself went to another one is not taken, and that one was not answered', async () => {
    await show();
    const b = approval('w2');
    await ask(approval('w1'), b);
    await settle();
    await jump(b);
    await click(button('Allow'));
    expect(decidePermission).not.toHaveBeenCalled();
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

  it('a late "Approve all in this file" says so too', async () => {
    await show();
    await ask(approval('w1', { file_path: '/r/a.ts', content: 'x' }, 'Write'));
    await settle();
    allowHeldFile.mockResolvedValueOnce(false);
    await click($('[data-approval-allow-file]'));
    // what main grants is main's: `stream-permissions.test.ts`
    expect(note()).toContain('already answered');
    expect(host.querySelector('[data-worker-asks-request]')).toBeNull();
  });

  it('an answer that could not be sent keeps the request, and says so', async () => {
    await show();
    await ask(approval('w1'));
    await settle();
    decidePermission.mockRejectedValueOnce(new Error('no channel'));
    await click(button('Allow'));
    expect(who()).toBe('1 Title 1: needs your approval');
    expect(note()).toContain('could not be sent');
    await click(button('Allow'));
    expect(decidePermission).toHaveBeenCalledTimes(2);
  });
});

describe('a screen reader', () => {
  it('hears each request once, also when the strip is drawn again', async () => {
    await show();
    await ask(question('w1'));
    expect(heard).toHaveLength(1);
    expect(heard[0]).toContain('1 Title 1: 1 question');
    expect(host.querySelector('[data-testid="question-panel"] [role="status"]')).toBeNull();
    await act(async () => root.render(null));
    await show();
    expect(heard).toHaveLength(1);
    await ask(approval('w2'));
    expect(heard).toHaveLength(2);
    expect(heard[1]).toContain('2 Title 2: needs your approval');
    expect(heard[1]).not.toContain('1 Title 1: 1 question');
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
    expect(names()).toEqual(['2 review']);
    await click($('[data-board-layout="list"]'));
  });
});

describe('a session that went from one item to another', () => {
  it('is with the item it works on now', async () => {
    const ended = { ending: { kind: 'cancelled', at: AT } } as unknown as Partial<JobItem>;
    await put(job({ items: [item('2', [at('w1')]), item('1', [at('w1')], ended)] }));
    await show();
    await ask(question('w1'));
    expect(who()).toBe('2 Title 2: 1 question');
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

  it('says what is not shown of its request in the heading, where it takes no room from the command', async () => {
    const input = { command: 'x'.repeat(1501), run_in_background: true };
    await act(async () => root.render(<ApprovalBar approval={{ requestId: 'own-3', tool: 'Bash', input }} queued={0} onDecide={() => {}} />));
    const bar = $('[data-approval-bar]');
    const said = $('[data-approval-left-out]');
    expect(said.textContent).toBe('Not shown in full here: command, run_in_background.');
    expect(bar.firstElementChild!.contains(said)).toBe(true);
    // the heading, the command, the buttons
    expect(bar.children).toHaveLength(3);
    // one line, cut where it must be, and whole on hover
    expect(said.parentElement!.style.whiteSpace).toBe('nowrap');
    expect(said.parentElement!.title).toBe(said.textContent);
  });

  it('answers at once, as it always did, when no worker session asks', async () => {
    await own('own-2');
    await click(allow());
    expect(decided).toEqual(['allow']);
  });
});
