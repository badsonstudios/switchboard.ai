// @vitest-environment jsdom
// A project's heading (issues 2256 and 2354): it says how the project stands,
// all its PMs added up, and a click folds it. What it counts is `projectStands`
// (pm-board.test.ts); here it is said, and kept in step with the board.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18nForTests } from '../i18n/test-i18n';
import { ProjectCard, type ProjectCardProps, type ProjectHides } from './ProjectCard';
import { ListLookContext, LIST_LOOKS, type ListLook } from '../lib/list-look';
import { NO_APPROVAL } from '../lib/approval-watch';
import { resetPmRecordsForTest, setPmRecord } from '../lib/pm-records';
import { sessionStore } from '../store/session-store';
import type { RailProject, RailSession } from '../model/types';
import type { Job, JobItem } from '../../../shared/pm';
import { GROUP_PALETTE } from '../../../shared/group-palette';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const AT = '2026-12-24T10:00:00.000Z';
const MAIN = { path: 'C:/shop', branch: 'main', primary: true, head: 'a', detached: false };
const project: RailProject = {
  id: 'p1',
  name: 'Shop',
  color: GROUP_PALETTE[0],
  commonDir: 'C:/shop/.git',
  primaryPath: MAIN.path,
  hiddenWorktrees: [],
  worktrees: [MAIN],
  pms: ['pm'],
};
const s = (id: string, status: string): RailSession =>
  ({ id, title: `Session ${id}`, folder: MAIN.path, repoKey: 'c:/shop/.git', status, liveId: `live-${id}` }) as RailSession;
const item = (id: string, stage: string, over: Partial<JobItem> = {}): JobItem => ({
  id,
  title: `Item ${id}`,
  stage,
  history: [{ stage, at: AT }],
  sessions: [{ cardId: `w${id}`, name: `w${id}`, at: AT, purpose: 'work' }],
  ...over,
});
const job = (items: JobItem[], over: Partial<Job> = {}): Job => ({
  id: 'j',
  text: 'Gift cards in the shop',
  folder: MAIN.path,
  template: { id: 'code', name: 'Code', stages: ['Queued', 'Working', 'Review', 'Done'] },
  atOnce: 5,
  overrides: {},
  state: 'running',
  startedAt: AT,
  items,
  ...over,
});
const hold = (j?: Job): void => act(() => setPmRecord({ cardId: 'pm', record: { cardId: 'pm', past: [], ...(j ? { job: j } : {}) } }));
const sessions = (...list: RailSession[]): void => act(() => sessionStore.setSessions(list));

let root: Root;
let host: HTMLElement;
let props: ProjectCardProps;
const hides = (over: Partial<ProjectHides> = {}): ProjectHides => ({ approval: NO_APPROVAL, waiting: 0, flash: false, ...over });
const draw = (over: Partial<ProjectCardProps> = {}, look: ListLook = 'boxed'): void => {
  props = {
    project,
    collapsed: false,
    onToggle: vi.fn(),
    palette: [],
    onRename: vi.fn(),
    onRecolor: vi.fn(),
    onRemove: vi.fn(),
    ...over,
  };
  act(() =>
    root.render(
      <ListLookContext.Provider value={{ look }}>
        <ProjectCard {...props} />
      </ListLookContext.Provider>
    )
  );
};
const $ = <T extends HTMLElement>(sel: string): T | null => host.querySelector<T>(sel);
const said = (): string => $('[data-project-summary]')!.textContent;
const name = (): HTMLButtonElement => $<HTMLButtonElement>('button[data-project-name]')!;
const click = (el: Element): void => act(() => void el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});
beforeEach(() => {
  resetPmRecordsForTest();
  sessionStore.setProjects([project]);
  sessionStore.setSessions([]);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  sessionStore.setProjects([]);
  sessionStore.setSessions([]);
});

describe('how a project stands, on its row', () => {
  it('counts its items as the board does, and moves with them', () => {
    hold(job([item('1', 'Working'), item('2', 'Review'), item('3', 'Working'), item('4', 'Queued', { sessions: [] })]));
    draw();
    expect(said()).toBe('3 working');
    // one of them asks: it needs you now, and is not counted as working too
    sessions(s('pm', 'idle'), s('w1', 'needs-permission'), s('w2', 'working'), s('w3', 'working'));
    expect(said()).toBe('1 needs you · 2 working');
    expect($('[data-project-need]')!.dataset.projectNeed).toBe('1');
    // answered
    sessions(s('pm', 'idle'), s('w1', 'working'), s('w2', 'working'), s('w3', 'working'));
    expect(said()).toBe('3 working');
    hold(job([item('1', 'Done', { ending: { kind: 'done', at: AT } }), item('4', 'Queued', { sessions: [] })]));
    expect(said()).toBe('calm');
    hold(job([], { state: 'finished' }));
    expect(said()).toBe('idle');
  });

  it("counts the project's other sessions that wait, which are Needs you's lines too: the PM, a plain one", () => {
    hold();
    draw();
    expect(said()).toBe('idle');
    sessions(s('pm', 'needs-input'), s('mine', 'needs-permission'), { ...s('else', 'needs-input'), repoKey: 'c:/other/.git' });
    expect(said()).toBe('2 need you');
  });

  it('is the same folded and open, and with the PM at work and nothing else it says so', () => {
    hold();
    sessions(s('pm', 'working'));
    draw();
    expect(said()).toBe('working');
    draw({ collapsed: true });
    expect(said()).toBe('working');
  });

  it('says when the work is paused', () => {
    hold(job([item('1', 'Working')], { state: 'paused' }));
    draw();
    expect(said()).toContain('paused');
  });

  it('adds up all its PMs, and says of a pause how many it is of (issue 2353)', () => {
    act(() => sessionStore.setProjects([{ ...project, pms: ['pm', 'pm2'] }]));
    hold(job([item('1', 'Working')]));
    act(() => setPmRecord({ cardId: 'pm2', record: { cardId: 'pm2', past: [], job: job([item('7', 'Review'), item('8', 'Working')], { id: 'k', text: 'The till' }) } }));
    draw();
    expect(said()).toBe('3 working');
    sessions(s('pm', 'idle'), s('pm2', 'needs-input'), s('w7', 'needs-permission'));
    expect(said()).toBe('2 need you · 2 working');
    act(() => setPmRecord({ cardId: 'pm2', record: { cardId: 'pm2', past: [], job: job([item('8', 'Queued', { sessions: [] })], { id: 'k', text: 'The till', state: 'paused' }) } }));
    sessions(s('pm', 'idle'), s('pm2', 'idle'));
    expect(said()).toBe('1 PM paused · 1 working');
    // the hover says whose is whose
    expect($('[data-project-summary]')!.title).toBe('Session pm\n1 working · 0 done of 1\nGift cards in the shop\n\nSession pm2\n1 queued · 0 done of 1\nThe till');
  });

  it('folded, it says that a PM out of sight has replied, which its row says while it is in sight', () => {
    act(() => sessionStore.setProjects([{ ...project, pms: ['pm', 'pm2'] }]));
    hold();
    sessions(s('pm', 'done'), s('pm2', 'idle'), s('mine', 'done'));
    draw();
    expect(said()).toBe('idle');
    draw({ collapsed: true });
    expect(said()).toBe('idle · PM replied');
    sessions(s('pm', 'done'), s('pm2', 'done'));
    expect(said()).toBe('idle · 2 PMs replied');
  });

  it('a project whose PM is not there yet has its heading, with nothing to say', () => {
    act(() => sessionStore.setProjects([{ ...project, pms: undefined }]));
    draw({ project: { ...project, pms: undefined } });
    expect(said()).toBe('idle');
  });
});

describe('the row is a heading', () => {
  it.each(LIST_LOOKS)('%s: a press anywhere on it folds it, once, and brings up nothing', (look) => {
    const onShow = vi.fn();
    draw({ onShow }, look);
    click($('[data-project-header]')!);
    expect(props.onToggle).toHaveBeenCalledTimes(1);
    click(name());
    expect(props.onToggle).toHaveBeenCalledTimes(2);
    click($('[data-project-chevron]')!);
    expect(props.onToggle).toHaveBeenCalledTimes(3);
    expect(onShow).not.toHaveBeenCalled();
    expect($('[data-rail-open]')).toBeNull();
  });

  it('is a heading to a screen reader, whose button says whether it is open and how the project stands', () => {
    hold(job([item('1', 'Working')]));
    draw({ rows: <i data-under /> });
    const b = name();
    expect(b.closest('[role="heading"]')!.getAttribute('aria-level')).toBe('3');
    expect(b.textContent).toBe('Shop');
    expect(b.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById(b.getAttribute('aria-describedby')!)!.textContent).toBe('1 working');
    expect(document.getElementById(b.getAttribute('aria-controls')!)!.querySelector('[data-under]')).not.toBeNull();
    // the arrow is for the eye: the button has said it
    expect($('[data-project-chevron]')!.getAttribute('aria-hidden')).toBe('true');
    // ...and what is under it is named
    expect($('[data-project-rows]')!.getAttribute('aria-label')).toBe('PMs and sessions in Shop');
  });

  it('its menu has what is done to the project, each once, and "Show project" brings it up', () => {
    draw({ onShow: vi.fn(), onAddPm: vi.fn(), onSettings: vi.fn(), onNewWorktree: vi.fn(), onWorktrees: vi.fn(), onCleanupWorktrees: vi.fn() });
    click($('[data-project-menu]')!);
    const items = [...document.querySelectorAll<HTMLElement>('[data-group-menu-item]')];
    expect(items.map((i) => i.dataset.groupMenuItem)).toEqual([
      'show', 'new-worktree', 'add-pm', 'settings', 'worktrees', 'cleanup-worktrees', 'rename', 'remove',
    ]);
    click(items[0]);
    expect(props.onShow).toHaveBeenCalledTimes(1);
    // the button for the menu is on the heading, and does not fold it
    expect(props.onToggle).not.toHaveBeenCalled();
  });

  it('its menu gives the keyboard back to what opened it: by Escape, and before what was chosen is done', () => {
    let from: Element | null = null;
    draw({ onShow: () => void (from = document.activeElement), onAddPm: vi.fn() });
    const escape = (): void => act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    const inMenu = (): boolean => !!document.activeElement?.closest('[role="menu"]');
    const dots = $('[data-project-menu]')!;
    // the ⋯ button, and Shift+F10 on the name
    for (const [el, open] of [
      [dots, () => click(dots)],
      [name(), () => act(() => void name().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })))],
    ] as const) {
      el.focus();
      open();
      expect(inMenu()).toBe(true);
      escape();
      expect(document.querySelector('[role="menu"]')).toBeNull();
      expect(document.activeElement).toBe(el);
    }
    click(dots);
    expect(inMenu()).toBe(true);
    click(document.querySelector('[data-group-menu-item="show"]')!);
    expect(from).toBe(dots);
  });

  it('+ PM is on the heading itself, and does only that', () => {
    draw({ onAddPm: vi.fn() });
    const add = $<HTMLButtonElement>('button[data-project-add-pm]')!;
    expect([add.textContent, add.getAttribute('aria-label')]).toEqual(['+ PM', 'Add a PM to Shop']);
    click(add);
    expect(props.onAddPm).toHaveBeenCalledTimes(1);
    expect(props.onToggle).not.toHaveBeenCalled();
    // nowhere to add one: no button
    draw();
    expect($('button[data-project-add-pm]')).toBeNull();
  });

  it('a double-click on its name renames the project', () => {
    draw();
    act(() => void name().dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    const field = $<HTMLInputElement>('input[data-project-rename]')!;
    expect(field.value).toBe('Shop');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'Store');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => void field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(props.onRename).toHaveBeenCalledWith('Store');
  });

  it('folded, nothing under it is there for the keyboard or a screen reader', () => {
    draw({ collapsed: true, rows: <button data-under /> });
    expect($('[data-under]')!.closest('[hidden]')).not.toBeNull();
    expect(name().getAttribute('aria-expanded')).toBe('false');
  });

  it('folded, it carries the marks of the rows out of sight', () => {
    draw({ collapsed: true, hides: hides({ need: 'crashed', waiting: 3, flash: true }) }, 'tree');
    expect($('[data-need-mark]')!.dataset.needMark).toBe('crashed');
    expect($('[data-rail-waiting]')!.textContent).toBe('3');
    expect($('[data-rail-waiting]')!.title).toContain('3 messages from other sessions');
    // two of them are kept for a closed PM (issue 2432)
    draw({ collapsed: true, hides: hides({ waiting: 3, owed: 2 }) }, 'tree');
    expect($('[data-rail-waiting]')!.title.split('\n')).toEqual([
      expect.stringContaining('1 message from another session'),
      expect.stringContaining('2 messages wait for PMs you closed'),
    ]);
    draw({ collapsed: true, hides: hides({ need: 'crashed', waiting: 3, flash: true }) }, 'tree');
    expect($('[data-project-header]')!.dataset.flash).toBe('true');
    draw({}, 'tree');
    expect($('[data-need-mark], [data-rail-waiting]')).toBeNull();
  });
});
