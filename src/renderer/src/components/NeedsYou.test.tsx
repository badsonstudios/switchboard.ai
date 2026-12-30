// @vitest-environment jsdom
// The Needs you block (issue 2249), mounted over the real store. The real app,
// with the answer arriving in the right session, is `e2e/needs-you.spec.ts`.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ASK_USER_QUESTION_TOOL } from '../../../shared/ask-user-question';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import type { PermissionRequestDto } from '../../../shared/ipc/permissions';
import { EXIT_PLAN_MODE_TOOL } from '../../../shared/plan-mode';
import { pathKey } from '../../../shared/projects';
import { DEFAULT_PANEL_ID } from '../extensibility/contributions';
import { initI18nForTests } from '../i18n/test-i18n';
import { resetProjectColoursForTests } from '../lib/project-colours';
import { resetAnnouncementsForTest, subscribeAnnouncements } from '../lib/live-region';
import { LOOK_MS } from '../lib/moved-under';
import { needsYouLines } from '../lib/needs-you';
import { REARM_CEILING_MS, REARM_MS } from '../lib/rearm';
import { resetSessionOpenerForTest, setSessionOpener } from '../lib/session-link';
import type { RailProject, RailSession } from '../model/types';
import { sessionStore } from '../store/session-store';
import { NeedsYou } from './NeedsYou';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const project = (id: string, color: string): RailProject => ({
  id,
  name: `Project ${id}`,
  color,
  commonDir: `/${id}/.git`,
  primaryPath: `/${id}`,
  hiddenWorktrees: [],
  worktrees: null,
});
const PROJECTS = [project('a', GROUP_PALETTE[0]), project('b', GROUP_PALETTE[1])];
const session = (id: string, repo?: string): RailSession => ({
  id,
  title: `Card ${id}`,
  status: 'working',
  liveId: `live-${id}`,
  folder: `/${repo ?? 'plain'}`,
  ...(repo ? { repoKey: pathKey(`/${repo}/.git`) } : {}),
});
const SESSIONS = [session('one', 'a'), session('two', 'b'), session('loose')];

let host: HTMLDivElement;
let root: Root;
let n = 0;
const heard: string[] = [];
const opened: string[] = [];
const decidePermission = vi.fn<(...args: unknown[]) => Promise<unknown>>();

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
/** main says that it holds the request no more, whoever answered, or nobody */
const over = (r: PermissionRequestDto): Promise<void> => act(async () => sessionStore.removePendingPermission(r.requestId));
const wait = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const settle = (): Promise<void> => wait(REARM_MS + LOOK_MS);

const $ = <T extends HTMLElement = HTMLElement>(sel: string): T => host.querySelector<T>(sel)!;
const block = (): HTMLElement => $('[data-needs-you-block]');
const lines = (): HTMLElement[] => [...host.querySelectorAll<HTMLElement>('[data-needs-line]')];
const line = (r: PermissionRequestDto): HTMLElement => $(`[data-needs-line="${r.requestId}"]`);
const text = (el: ParentNode, sel: string): string | undefined => el.querySelector(sel)?.textContent ?? undefined;
const click = (el: Element): Promise<void> =>
  act(async () => {
    (el as HTMLElement).focus();
    (el as HTMLElement).click();
  });
/** open a line, and wait until it takes an answer */
const open = async (r: PermissionRequestDto): Promise<HTMLElement> => {
  await click(line(r).querySelector('[data-needs-toggle]')!);
  await settle();
  return line(r);
};
const allow = (r: PermissionRequestDto): HTMLElement => line(r).querySelector<HTMLElement>('[data-needs-allow]')!;
const deny = (r: PermissionRequestDto): HTMLElement => line(r).querySelector<HTMLElement>('[data-needs-deny]')!;
const reader = (): HTMLElement | null => document.querySelector('[data-testid="approval-reader"]');
/** give an element a size and a place, which jsdom has not */
const measured = (el: Element, client: number, scroll: number, top = 0): void => {
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: client });
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: scroll });
  el.getBoundingClientRect = () => ({ top, bottom: top + client, left: 0, right: 200, height: client, width: 200, x: 0, y: top, toJSON: () => ({}) });
};

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date'] });
  heard.length = 0;
  opened.length = 0;
  decidePermission.mockReset().mockResolvedValue(true);
  (window as unknown as { switchboard: unknown }).switchboard = { sessions: { decidePermission } };
  sessionStore.setProjects(PROJECTS);
  sessionStore.setSessions(SESSIONS);
  setSessionOpener((cardId, via) => opened.push(`${cardId} ${via}`));
  subscribeAnnouncements((words) => heard.push(words));
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => root.render(<><NeedsYou /><textarea /></>));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  for (const r of [...sessionStore.getState().pendingPermissions]) sessionStore.removePendingPermission(r.requestId);
  for (const s of SESSIONS) sessionStore.forgetPresentation(s.id);
  sessionStore.setSessions([]);
  sessionStore.setProjects([]);
  resetSessionOpenerForTest();
  resetAnnouncementsForTest();
  resetProjectColoursForTests();
  vi.useRealTimers();
});

describe('what is in it', () => {
  it('has nothing in it, and no name, while nothing waits', () => {
    expect(block().childElementCount).toBe(0);
    expect(block().hasAttribute('aria-label')).toBe(false);
  });

  it('shows an approval and a question of two projects, oldest first, each with its project and colour', async () => {
    const one = approval('one', { command: 'npm ci' });
    const two = question('two');
    await ask(one, two);
    expect(lines()).toHaveLength(2);
    expect(text(block(), '[data-needs-you-count]')).toBe('Needs you · 2');
    expect(text(line(one), '[data-needs-project]')).toBe('Project a');
    expect(line(one).querySelector('[data-needs-colour]')?.getAttribute('data-needs-colour')).toBe(GROUP_PALETTE[0]);
    expect(text(line(one), '[data-needs-session]')).toBe('Card one');
    expect(text(line(one), '[data-needs-want]')).toBe('Allow Bash: npm ci');
    expect(text(line(two), '[data-needs-project]')).toBe('Project b');
    expect(text(line(two), '[data-needs-want]')).toBe('Which colour?');
    expect(lines()[0]).toBe(line(one));
    // the whole of it for a screen reader, on the button that opens it
    expect(line(one).querySelector('[data-needs-toggle]')?.getAttribute('aria-label')).toBe(
      'Project a, Card one: Allow Bash: npm ci'
    );
  });

  it('a session in no project has a line without a project', async () => {
    const r = approval('loose');
    await ask(r);
    expect(text(line(r), '[data-needs-session]')).toBe('Card loose');
    expect(line(r).querySelector('[data-needs-project]')).toBeNull();
    expect(line(r).querySelector('[data-needs-colour]')).toBeNull();
  });

  it('counts the questions behind the first one, and does not put a plan in one line', async () => {
    const q = approval(
      'one',
      { questions: ['A?', 'B?', 'C?'].map((x) => ({ question: x, options: [{ label: 'Yes' }, { label: 'No' }] })) },
      ASK_USER_QUESTION_TOOL
    );
    const plan = approval('two', { plan: '# The plan\n\nDo it' }, EXIT_PLAN_MODE_TOOL);
    await ask(q, plan);
    expect(text(line(q), '[data-needs-want]')).toBe('A? (and 2 more questions)');
    expect(text(line(plan), '[data-needs-want]')).toBe('Approve its plan');
  });

  it('a request that names no card is found by its session, and one of a session that is gone has no line', () => {
    const bare = approval('one');
    delete bare.cardId;
    const gone = approval('nobody');
    const got = needsYouLines([bare, gone], SESSIONS, PROJECTS, new Map([['one', 'a']]));
    expect(got.map((l) => [l.cardId, l.project?.name])).toEqual([['one', 'Project a']]);
  });

  it('a request that ends elsewhere, or runs out, leaves, and the block with it', async () => {
    const one = approval('one');
    const two = approval('two');
    await ask(one, two);
    await open(one);
    await over(one);
    expect(lines()).toEqual([line(two)]);
    // nobody pressed anything here, and the next one does not open by itself
    expect(block().querySelector('[data-needs-you-note]')).toBeNull();
    expect(block().querySelector('[data-needs-request]')).toBeNull();
    await over(two);
    expect(block().childElementCount).toBe(0);
  });

  it('the requests of a session that ends leave with it', async () => {
    await ask(approval('one'), approval('two'));
    await act(async () => sessionStore.dropPendingPermissionsForLive('live-one'));
    expect(lines().map((l) => text(l, '[data-needs-session]'))).toEqual(['Card two']);
  });
});

describe('answering', () => {
  it('opens in place, one line at a time, and closes again; a double click leaves it open', async () => {
    const one = approval('one');
    const two = approval('two');
    await ask(one, two);
    await open(one);
    expect(text(line(one), '[data-preview="command"]')).toBe('run-one');
    await open(two);
    expect(line(one).querySelector('[data-needs-request]')).toBeNull();
    await act(async () => void line(two).querySelector('.ny-line')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 })));
    expect(line(two).querySelector('[data-needs-request]')).not.toBeNull();
    await click(line(two).querySelector('[data-needs-toggle]')!);
    expect(line(two).querySelector('[data-needs-request]')).toBeNull();
    // looking at a session's request goes nowhere
    expect(opened).toEqual([]);
    expect(decidePermission).not.toHaveBeenCalled();
  });

  it('Allow and Deny answer the request itself, and there is nothing else to press', async () => {
    const one = approval('one');
    const two = approval('two');
    await ask(one, two);
    await open(one);
    expect([...line(one).querySelectorAll('.ny-body button')].map((b) => b.textContent)).toEqual(['Allow', 'Deny']);
    await click(allow(one));
    expect(decidePermission.mock.calls).toEqual([[one.requestId, 'allow', undefined, undefined]]);
    await over(one);
    await open(two);
    await click(deny(two));
    expect(decidePermission.mock.calls[1]).toEqual([two.requestId, 'deny', undefined, undefined]);
  });

  it("a question's choice is sent with the question", async () => {
    const q = question('two');
    await ask(q);
    await open(q);
    await click(line(q).querySelector('[data-question-option="Blue"]')!);
    await click(line(q).querySelector('[data-testid="question-submit"]')!);
    expect(decidePermission).toHaveBeenCalledTimes(1);
    const [id, decision, , input] = decidePermission.mock.calls[0];
    expect([id, decision]).toEqual([q.requestId, 'allow']);
    expect(input).toMatchObject({ answers: { 'Which colour?': 'Blue' } });
  });

  it('takes no answer in the first moment, by mouse or by keyboard', async () => {
    const one = approval('one');
    await ask(one);
    await click(line(one).querySelector('[data-needs-toggle]')!);
    await click(allow(one));
    await act(async () => void allow(one).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
    expect(decidePermission).not.toHaveBeenCalled();
    await settle();
    await click(allow(one));
    expect(decidePermission).toHaveBeenCalledTimes(1);
  });

  it('takes no press on a button that has just moved, and does a moment later', async () => {
    const one = approval('one');
    await ask(one);
    await open(one);
    measured(allow(one), 20, 20, 100);
    await wait(LOOK_MS);
    // the line above it went, and it slid up under the pointer
    measured(allow(one), 20, 20, 60);
    await click(allow(one));
    expect(decidePermission).not.toHaveBeenCalled();
    await settle();
    await click(allow(one));
    expect(decidePermission).toHaveBeenCalledTimes(1);
  });

  it('is sent once, and an answer that never lands gives the buttons back', async () => {
    decidePermission.mockReturnValue(new Promise(() => {}));
    const one = approval('one');
    await ask(one);
    await open(one);
    await click(allow(one));
    await click(deny(one));
    expect(decidePermission).toHaveBeenCalledTimes(1);
    await wait(REARM_CEILING_MS);
    await click(deny(one));
    expect(decidePermission).toHaveBeenCalledTimes(2);
  });

  it('says so when the press came too late, and when it could not be sent', async () => {
    const one = approval('one');
    const two = approval('two');
    await ask(one, two);
    decidePermission.mockResolvedValueOnce(false);
    await open(one);
    await click(allow(one));
    expect(text(block(), '[data-needs-you-note]')).toBe('Project a, Card one: already answered, or it ran out. Nothing was sent.');
    expect(heard).toEqual(['Project a, Card one: already answered, or it ran out. Nothing was sent.']);
    expect(lines()).toEqual([line(two)]);
    decidePermission.mockRejectedValueOnce(new Error('gone'));
    await open(two);
    await click(allow(two));
    expect(text(block(), '[data-needs-you-note]')).toContain('could not be sent');
    // still open, and answerable
    await click(allow(two));
    expect(decidePermission).toHaveBeenCalledTimes(3);
  });

  it('when the button that had the focus goes, the focus stays in the block; it is never taken from elsewhere', async () => {
    const one = approval('one');
    const two = approval('two');
    await ask(one, two);
    await open(one);
    await click(allow(one));
    await over(one);
    expect(document.activeElement).toBe(block());
    const box = $<HTMLTextAreaElement>('textarea');
    await act(async () => box.focus());
    await over(two);
    await ask(approval('one'));
    expect(document.activeElement).toBe(box);
  });
});

describe('Allow is held while any of it is out of sight', () => {
  const heldBack = async (r: PermissionRequestDto): Promise<void> => {
    expect(allow(r).getAttribute('aria-disabled')).toBe('true');
    await click(allow(r));
    expect(decidePermission).not.toHaveBeenCalled();
  };

  it('a command longer than its box; "Read all of it" shows it, with an Allow of its own', async () => {
    const one = approval('one', { command: 'a long command' });
    await ask(one);
    await open(one);
    expect(allow(one).hasAttribute('aria-disabled')).toBe(false);
    measured(line(one).querySelector('[data-needs-approval]')!, 300, 300);
    measured(line(one).querySelector('[data-preview]')!, 180, 400);
    await wait(LOOK_MS);
    expect(text(line(one), '[data-needs-held]')).toContain('Not all of it fits here.');
    await heldBack(one);
    await click(line(one).querySelector('[data-approval-read-all]')!);
    expect(reader()?.textContent).toContain('a long command');
    await settle();
    await click(reader()!.querySelector('[data-approval-reader-allow]')!);
    expect(decidePermission.mock.calls).toEqual([[one.requestId, 'allow', undefined, undefined]]);
    expect(reader()).toBeNull();
  });

  it('a command that is scrolled out of the block', async () => {
    const one = approval('one');
    await ask(one);
    await open(one);
    measured($('[data-needs-you-list]'), 200, 400, 100);
    measured(line(one).querySelector('[data-needs-approval]')!, 150, 150, 60);
    measured(line(one).querySelector('[data-approval-name]')!, 12, 12, 104);
    const command = line(one).querySelector('[data-preview]')!;
    measured(command, 40, 40, 80);
    await wait(LOOK_MS);
    await heldBack(one);
    measured(command, 40, 40, 120);
    await wait(LOOK_MS);
    expect(allow(one).hasAttribute('aria-disabled')).toBe(false);
  });

  it('text that runs off sideways, in the plan, the reason or a box inside one', async () => {
    const wide = (el: Element, client: number, scroll: number): void => {
      Object.defineProperty(el, 'clientWidth', { configurable: true, value: client });
      Object.defineProperty(el, 'scrollWidth', { configurable: true, value: scroll });
    };
    const plan = approval('one', { plan: 'Run:\n\n```\nbuild && remove\n```' }, EXIT_PLAN_MODE_TOOL);
    const why = { ...approval('two'), reason: 'C:/a/very/long/path' };
    await ask(plan, why);
    for (const [r, sel] of [[plan, '[data-approval-plan] pre'], [why, '[data-approval-reason]'], [why, '[data-approval-name]']] as const) {
      if (!line(r).querySelector('[data-needs-request]')) await open(r);
      measured(line(r).querySelector('[data-needs-approval]')!, 300, 300);
      const el = line(r).querySelector(sel)!;
      wide(el, 200, 200);
      await wait(LOOK_MS);
      expect(allow(r).hasAttribute('aria-disabled'), sel).toBe(false);
      wide(el, 200, 320);
      await wait(LOOK_MS);
      await heldBack(r);
      wide(el, 200, 200);
    }
  });

  it('a plan with a part folded away, or with a comment that is drawn nowhere', async () => {
    const folded = approval('one', { plan: 'Do it\n\n<details><summary>More</summary>and delete it</details>' }, EXIT_PLAN_MODE_TOOL);
    const comment = approval('two', { plan: 'Do it\n\n<!-- and delete it -->' }, EXIT_PLAN_MODE_TOOL);
    await ask(folded, comment);
    await open(folded);
    await heldBack(folded);
    await open(comment);
    await heldBack(comment);
  });

  it("the tool's whole name is in the open line, and a long request is not read out whole for its label", async () => {
    const tool = 'mcp__a_calendar_with_a_long_name__delete_event';
    const r = approval('one', { id: 'x'.repeat(280) }, tool);
    await ask(r);
    expect(line(r).querySelector('[data-needs-toggle]')!.getAttribute('aria-label')!.length).toBeLessThanOrEqual(201);
    await open(r);
    expect(text(line(r), '[data-approval-name]')).toBe(`Allow ${tool}?`);
  });

  it('it is looked at again at the press itself', async () => {
    const one = approval('one');
    await ask(one);
    await open(one);
    measured(line(one).querySelector('[data-needs-approval]')!, 300, 300);
    measured(line(one).querySelector('[data-preview]')!, 180, 400);
    await click(allow(one));
    expect(decidePermission).not.toHaveBeenCalled();
  });

  it('a field that is not shown is named, a plan that goes on is held, and Deny works all the same', async () => {
    const edit = approval('one', { file_path: '/a/b.ts', old_string: 'x', new_string: 'y', replace_all: true }, 'Edit');
    const plan = approval('two', { plan: 'Do it' }, EXIT_PLAN_MODE_TOOL);
    await ask(edit, plan);
    await open(edit);
    expect(text(line(edit), '[data-approval-argument]')).toBe('/a/b.ts');
    expect(text(line(edit), '[data-needs-held]')).toContain('Not shown in full here: replace_all.');
    await heldBack(edit);
    await open(plan);
    measured(line(plan).querySelector('[data-needs-approval]')!, 400, 400);
    measured(line(plan).querySelector('[data-approval-plan]')!, 300, 900);
    await wait(LOOK_MS);
    await heldBack(plan);
    await click(deny(plan));
    expect(decidePermission).toHaveBeenCalledWith(plan.requestId, 'deny', undefined, undefined);
  });
});

describe('Open session', () => {
  it('is on every line, open or not, and goes to the conversation of that session', async () => {
    const one = approval('one');
    const two = question('two');
    await ask(one, two);
    await act(async () => sessionStore.setPresentation('two', { view: 'changes' }));
    expect(host.querySelectorAll('[data-needs-open-session]')).toHaveLength(2);
    await click(line(two).querySelector('[data-needs-open-session]')!);
    expect(opened).toEqual(['two needs-you']);
    expect(sessionStore.getPresentation('two').view).toBe(DEFAULT_PANEL_ID);
    // it is another button than the one that opens the line
    expect(line(two).querySelector('[data-needs-request]')).toBeNull();
  });

  it('counts as a visit for Ctrl+Space, of what is asked and of nothing else on that card', async () => {
    const one = approval('one');
    const two = question('two');
    await ask(one, two);
    const at = '2026-12-30T10:00:00.000Z';
    await act(async () => {
      sessionStore.mapLiveToCard('ev-one', 'one');
      sessionStore.mapLiveToCard('ev-two', 'two');
      sessionStore.setEvents([
        { id: 1, sessionId: 'ev-one', kind: 'needs-permission', at },
        { id: 2, sessionId: 'ev-two', kind: 'needs-input', at },
        { id: 3, sessionId: 'ev-one', kind: 'looping', at },
      ]);
    });
    await click(line(one).querySelector('[data-needs-open-session]')!);
    expect([...sessionStore.getState().visited]).toEqual([1]);
    // the walk goes on from there, and comes back round to it
    expect([1, 2, 3].map(() => sessionStore.advanceQueue()?.id)).toEqual([2, 3, 1]);
    await act(async () => sessionStore.setEvents([]));
    sessionStore.advanceQueue();
  });

  it('is no visit when the session could not be opened', async () => {
    const one = approval('one');
    await ask(one);
    await act(async () => {
      sessionStore.mapLiveToCard('ev-one', 'one');
      sessionStore.setEvents([{ id: 1, sessionId: 'ev-one', kind: 'needs-permission', at: '2026-12-30T10:00:00.000Z' }]);
    });
    resetSessionOpenerForTest();
    await click(line(one).querySelector('[data-needs-open-session]')!);
    expect(sessionStore.getState().visited.size).toBe(0);
    await act(async () => sessionStore.setEvents([]));
  });

  it('says so when the session cannot be opened', async () => {
    const one = approval('one');
    await ask(one);
    resetSessionOpenerForTest();
    await click(line(one).querySelector('[data-needs-open-session]')!);
    expect(text(block(), '[data-needs-you-note]')).toBe('Card one is no longer open.');
  });
});
