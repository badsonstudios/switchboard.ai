// @vitest-environment jsdom
// + PM… and "Hand to which PM?" (issue 2352): the two windows, as a user sees them.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { NewPm } from '../../../shared/project-pms';
import type { NewWorktreeRequest, ProjectBranches } from '../../../shared/projects';
import { initI18nForTests } from '../i18n/test-i18n';
import { askWhichPm, getPmQuestion } from '../lib/pm-picker';
import type { RailProject } from '../model/types';
import { sessionStore } from '../store/session-store';
import { NewPmDialog } from './NewPmDialog';
import { PmPickerHost } from './PmPicker';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const tree = (path: string, branch: string, over: object = {}) => ({ path, branch, head: 'a', detached: false, primary: false, ...over });
const SHOP = {
  id: 'shop',
  name: 'Shop',
  color: 'red',
  commonDir: '/shop/.git',
  primaryPath: '/shop',
  hiddenWorktrees: [],
  worktrees: [tree('/shop', 'main', { primary: true }), tree('/wt/docs', 'docs'), tree('/wt/gone', 'gone', { prunable: true })],
} as unknown as RailProject;
const onAdd = vi.fn<(ask: NewPm) => Promise<string | null>>();
const onMake = vi.fn<(req: Omit<NewWorktreeRequest, 'projectId'>) => Promise<string | null>>();
const loadBranches = vi.fn<() => Promise<ProjectBranches | null>>();
const onCancel = vi.fn();
const rest = { loadBranches, onAdd, onMake, onCancel };
let root: Root;

const $ = <T extends HTMLElement>(sel: string): T => document.querySelector<T>(sel)!;
const type = (el: HTMLInputElement | HTMLSelectElement, value: string): Promise<void> =>
  act(async () => {
    const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
const render = (el: React.JSX.Element): Promise<void> => act(async () => root.render(el));

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});
beforeEach(() => {
  onAdd.mockReset().mockResolvedValue(null);
  onMake.mockReset().mockResolvedValue(null);
  loadBranches.mockReset().mockResolvedValue({ local: ['main', 'docs', 'old'], remote: ['origin/main', 'origin/release/2'], defaultBase: 'origin/main' });
  onCancel.mockReset();
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it('starts with a free name, in the main folder, and offers the worktrees that are there', async () => {
  await render(<NewPmDialog project={SHOP} names={['PM: Shop']} {...rest} />);
  expect($<HTMLInputElement>('[data-new-pm-name]').value).toBe('PM: Shop 2');
  expect(document.activeElement).toBe($('[data-new-pm-name]'));
  expect([...$<HTMLSelectElement>('[data-new-pm-folder]').options].map((o) => [o.value, o.text])).toEqual([
    ['', 'The main folder'],
    ['/wt/docs', 'docs'],
    [':new', 'A new worktree for a branch…'],
  ]);
  // git is asked for its branches only when they are needed
  expect(loadBranches).not.toHaveBeenCalled();
  await act(async () => $('[data-new-pm-add]').click());
  expect(onAdd).toHaveBeenCalledWith({ name: 'PM: Shop 2' });
});

it('passes on the name and the folder, needs a name, and says what stood in the way', async () => {
  onAdd.mockResolvedValue('That folder is gone.');
  await render(<NewPmDialog project={SHOP} names={[]} {...rest} />);
  await type($<HTMLInputElement>('[data-new-pm-name]'), '   ');
  expect($<HTMLButtonElement>('[data-new-pm-add]').disabled).toBe(true);
  await type($<HTMLInputElement>('[data-new-pm-name]'), ' Docs ');
  await type($<HTMLSelectElement>('[data-new-pm-folder]'), '/wt/docs');
  await act(async () => $('[data-new-pm-add]').click());
  expect(onAdd).toHaveBeenCalledWith({ name: 'Docs', folder: '/wt/docs' });
  expect($('[data-new-pm-refused]').textContent).toBe('That folder is gone.');
  // and it can be tried again
  expect($<HTMLButtonElement>('[data-new-pm-add]').disabled).toBe(false);
});

it('Hand to which PM: names them, and answers with the one that is clicked, or with none', async () => {
  sessionStore.setSessions([{ id: 'a', title: 'Till' }, { id: 'b', title: 'Web' }] as never);
  await render(<PmPickerHost />);
  expect(document.querySelector('[data-testid="pm-picker"]')).toBeNull();
  let picked: Promise<string | undefined>;
  await act(async () => void (picked = askWhichPm(['a', 'b'])));
  expect([...document.querySelectorAll('[data-pick-pm]')].map((e) => e.textContent)).toEqual(['Till', 'Web']);
  await act(async () => $('[data-pick-pm="b"]').click());
  expect(await picked!).toBe('b');
  await act(async () => void (picked = askWhichPm(['a', 'b'])));
  await act(async () => void $('[data-testid="pm-picker"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(await picked!).toBeUndefined();
  expect(getPmQuestion()).toBeNull();
  sessionStore.setSessions([]);
});

it('a new worktree for a branch: says what it makes, and asks for that, with the PM’s name (issue 2355)', async () => {
  await render(<NewPmDialog project={{ ...SHOP, setupCommand: 'npm ci' }} names={[]} {...rest} />);
  await type($<HTMLInputElement>('[data-new-pm-name]'), 'Release');
  await type($<HTMLSelectElement>('[data-new-pm-folder]'), ':new');
  const add = $<HTMLButtonElement>('[data-new-pm-add]');
  const says = (): string | null => $('[data-new-pm-plan]').textContent;
  const base = (): HTMLInputElement => $<HTMLInputElement>('[data-new-pm-base]');
  expect(add.textContent).toBe('Make it and add PM');
  expect(add.disabled).toBe(true);
  expect(base().value).toBe('origin/main');
  expect($('[data-new-pm-setup]').textContent).toContain('npm ci');
  const branch = $<HTMLInputElement>('[data-new-pm-branch]');
  await type(branch, 'docs');
  expect(says()).toBe('docs is checked out in another folder already. Pick that worktree above, or another branch.');
  expect(add.disabled).toBe(true);
  await type(branch, 'old');
  expect(says()).toBe('Checks out your branch old in a folder of its own.');
  expect(base().disabled).toBe(true);
  await type(branch, 'next');
  expect(says()).toBe('Makes a new branch next from origin/main, in a folder of its own.');
  expect(base().disabled).toBe(false);
  await type(branch, 'release/2');
  expect(says()).toBe('Fetches origin/release/2, and checks it out as release/2 in a folder of its own.');
  await act(async () => add.click());
  expect(onMake).toHaveBeenCalledWith({ branch: 'release/2', newBranch: true, base: 'origin/release/2', title: 'Release', runSetup: true, for: 'pm' });
  expect(onAdd).not.toHaveBeenCalled();
});

it('a new worktree cannot be asked for before git has said which branches there are', async () => {
  let answer!: (b: ProjectBranches | null) => void;
  loadBranches.mockReturnValue(new Promise((r) => (answer = r)));
  await render(<NewPmDialog project={SHOP} names={[]} {...rest} />);
  await type($<HTMLSelectElement>('[data-new-pm-folder]'), ':new');
  await type($<HTMLInputElement>('[data-new-pm-branch]'), 'old');
  expect($<HTMLButtonElement>('[data-new-pm-add]').disabled).toBe(true);
  expect($('[data-new-pm-plan]').textContent).toBe('Reading branches…');
  await act(async () => answer(null));
  // git could not say: a new branch, and git itself refuses if there is one
  expect($('[data-new-pm-plan]').textContent).toBe('Makes a new branch old from the current branch, in a folder of its own.');
});

it('a PM that could not be added in the worktree made for it: asks again, in that worktree', async () => {
  await render(<NewPmDialog project={SHOP} names={[]} start={{ name: 'Docs', branch: 'docs', said: 'That did not work.' }} {...rest} />);
  expect($<HTMLSelectElement>('[data-new-pm-folder]').value).toBe('/wt/docs');
  expect($('[data-new-pm-refused]').textContent).toBe('That did not work.');
  await act(async () => $('[data-new-pm-add]').click());
  expect(onAdd).toHaveBeenCalledWith({ name: 'Docs', folder: '/wt/docs' });
});
