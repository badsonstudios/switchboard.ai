// @vitest-environment jsdom
// A project's row (issue 2256): it is the row of the project's PM, it says how
// the project stands, and it folds. What it counts is `projectStands`
// (pm-board.test.ts); here it is said, and kept in step with the board.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18nForTests } from '../i18n/test-i18n';
import { ProjectCard, type ProjectCardProps, type ProjectPm } from './ProjectCard';
import { ListLookContext, LIST_LOOKS, type ListLook } from '../lib/list-look';
import { resetPmRecordsForTest, setPmRecord } from '../lib/pm-records';
import { resetWorkersForTest, setWorkers } from '../lib/session-workers';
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
  pm: 'pm',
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
const pm = (status = 'idle', over: Partial<ProjectPm> = {}): ProjectPm => ({
  session: s('pm', status),
  needsYou: false,
  finished: false,
  selected: false,
  pinned: false,
  waiting: 0,
  flash: false,
  away: false,
  helpers: { open: false, onToggle: vi.fn() },
  onOpen: vi.fn(),
  onRename: vi.fn(),
  menuItems: () => [{ id: 'board', label: 'Show the board', can: true, run: () => {} }],
  ...over,
});
const draw = (over: Partial<ProjectCardProps> = {}, look: ListLook = 'boxed'): void => {
  props = {
    project,
    pm: pm(),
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
      <ListLookContext.Provider value={{ look, narrow: false }}>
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
  resetWorkersForTest();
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
    draw({ pm: pm('working') });
    expect(said()).toBe('working');
    draw({ pm: pm('working'), collapsed: true });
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

  it('a project whose PM is not there yet has its row, with nothing to say', () => {
    draw({ pm: undefined });
    expect(said()).toBe('idle');
    expect(name().hasAttribute('data-rail-open')).toBe(false);
    // there is nothing to open: the row folds
    click(name());
    expect(props.onToggle).toHaveBeenCalledTimes(1);
  });
});

describe("the row is the PM's", () => {
  it.each(LIST_LOOKS)('%s: a press on the row or on the name opens it, and the caret only folds', (look) => {
    const one = pm();
    draw({ pm: one }, look);
    click($('[data-project-header]')!);
    click(name());
    expect(one.onOpen).toHaveBeenCalledTimes(2);
    expect(props.onToggle).not.toHaveBeenCalled();
    click($('[data-project-toggle]')!);
    expect(props.onToggle).toHaveBeenCalledTimes(1);
    expect(one.onOpen).toHaveBeenCalledTimes(2);
  });

  it('is found by its session, and says its name, its state and how the project stands to a screen reader', () => {
    hold(job([item('1', 'Working')]));
    draw({ pm: pm('needs-permission', { needsYou: true, selected: true, pinned: true }) });
    const b = name();
    expect(b.dataset.railOpen).toBe('pm');
    expect(b.getAttribute('aria-current')).toBe('true');
    expect(b.getAttribute('aria-label')).toMatch(/^Shop/);
    expect(b.getAttribute('aria-label')).toMatch(/pinned/i);
    expect(b.getAttribute('aria-label')).toMatch(/approv|permission/i);
    expect(document.getElementById(b.getAttribute('aria-describedby')!)!.textContent).toBe(said());
    const head = $('[data-project-header]')!;
    expect([head.dataset.needsYou, head.dataset.selected]).toEqual(['true', 'true']);
    const toggle = $('[data-project-toggle]')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById(toggle.getAttribute('aria-controls')!)).not.toBeNull();
  });

  it("its menu has the project's entries and the PM's, each once and each doing its own", () => {
    const run = vi.fn();
    const one = pm('idle', {
      menuItems: (rename) => [
        { id: 'board', label: 'Show the board', can: true, run },
        { id: 'rename', label: 'Rename the session', can: true, run: rename },
      ],
    });
    draw({ pm: one, onSettings: vi.fn(), onNewWorktree: vi.fn(), onWorktrees: vi.fn(), onCleanupWorktrees: vi.fn() });
    click($('[data-project-menu]')!);
    const items = [...document.querySelectorAll<HTMLElement>('[data-group-menu-item]')];
    expect(items.map((i) => i.dataset.groupMenuItem)).toEqual([
      'new-worktree', 'settings', 'worktrees', 'cleanup-worktrees', 'rename', 'pm:board', 'pm:rename', 'remove',
    ]);
    click(items.find((i) => i.dataset.groupMenuItem === 'pm:board')!);
    expect(run).toHaveBeenCalledTimes(1);
    // the two names are two things: the project's, and its PM session's own
    click($('[data-project-menu]')!);
    click(document.querySelector('[data-group-menu-item="pm:rename"]')!);
    const field = $<HTMLInputElement>('input[data-project-rename="pm"]')!;
    expect(field.value).toBe('Session pm');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'Boss');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => void field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(one.onRename).toHaveBeenCalledWith('Boss');
    expect(props.onRename).not.toHaveBeenCalled();
    act(() => void name().dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    expect($<HTMLInputElement>('input[data-project-rename="project"]')!.value).toBe('Shop');
  });

  it('a turn that is over, and a crash, are in words beside the counts; a finished one can be put away there', () => {
    draw({ pm: pm('done', { finished: true }) });
    const word = $('[data-project-line] > [data-rail-state="pm"]')!;
    expect(word.textContent).toBe('PM replied');
    expect(word.dataset.dismissWaiting).toBe('row');
    draw({ pm: pm('crashed') });
    expect($('[data-rail-state="pm"]')!.textContent).toBe('crashed');
    draw({ pm: pm('idle') });
    expect($('[data-rail-state="pm"]')).toBeNull();
  });

  it('counts its helpers on a line that opens them', () => {
    act(() => setWorkers('pm', [{ id: 'h', description: 'Look', state: 'working', startedAt: 1 }]));
    const one = pm();
    draw({ pm: one, rows: <i data-under /> });
    const line = $('[data-helpers-toggle="pm"]')!;
    expect(line.textContent).toContain('1 helper');
    expect(document.getElementById(line.getAttribute('aria-controls')!)!.querySelector('[data-under]')).not.toBeNull();
    click(line);
    expect(one.helpers.onToggle).toHaveBeenCalledTimes(1);
    expect(one.onOpen).not.toHaveBeenCalled();
  });

  it('folded, nothing under it is there for the keyboard or a screen reader', () => {
    draw({ collapsed: true, rows: <button data-under /> });
    expect($('[data-under]')!.closest('[hidden]')).not.toBeNull();
    expect($('[data-project-toggle]')!.getAttribute('aria-expanded')).toBe('false');
  });
});
