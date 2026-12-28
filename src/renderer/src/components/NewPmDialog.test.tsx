// @vitest-environment jsdom
// + PM… and "Hand to which PM?" (issue 2352): the two windows, as a user sees them.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { NewPm } from '../../../shared/project-pms';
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
const onCancel = vi.fn();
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
  onCancel.mockReset();
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it('starts with a free name, in the main folder, and offers the worktrees that are there', async () => {
  await render(<NewPmDialog project={SHOP} names={['PM: Shop']} onAdd={onAdd} onCancel={onCancel} />);
  expect($<HTMLInputElement>('[data-new-pm-name]').value).toBe('PM: Shop 2');
  expect(document.activeElement).toBe($('[data-new-pm-name]'));
  expect([...$<HTMLSelectElement>('[data-new-pm-folder]').options].map((o) => [o.value, o.text])).toEqual([
    ['', 'The main folder'],
    ['/wt/docs', 'docs'],
  ]);
  await act(async () => $('[data-new-pm-add]').click());
  expect(onAdd).toHaveBeenCalledWith({ name: 'PM: Shop 2' });
});

it('passes on the name and the folder, needs a name, and says what stood in the way', async () => {
  onAdd.mockResolvedValue('That folder is gone.');
  await render(<NewPmDialog project={SHOP} names={[]} onAdd={onAdd} onCancel={onCancel} />);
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
