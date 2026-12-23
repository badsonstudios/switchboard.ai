// @vitest-environment jsdom
// "Edit PM rules…" (issue 2145), mounted over a fake bridge that keeps a file
// the way main does: it writes nothing when the text is not what was shown.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18nForTests } from '../i18n/test-i18n';
import { pmDefaults } from '../../../shared/pm';
import { readRules, writeRules, type PmRulesFile, type ProjectRules } from '../../../shared/pm-rules';
import { PmRulesDialog, resetRulesDraftsForTests } from './PmRulesDialog';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let text: string | null;
let root: Root;
const onClose = vi.fn();
const fileNow = (): PmRulesFile => {
  const { rules, problems, lock } = readRules(text ?? '');
  return { projectId: 'p1', projectName: 'App', path: '/r/.switchboard/pm-rules.md', exists: text !== null, text: text ?? '', rules, problems, ...(lock ? { lock } : {}) };
};
const pm = {
  getSettings: vi.fn(() => Promise.resolve(pmDefaults())),
  getRules: vi.fn(() => Promise.resolve<PmRulesFile | null>(fileNow())),
  setRules: vi.fn((_id: string, rules: ProjectRules, seen: string) => {
    if (seen !== (text ?? '')) return Promise.resolve({ saved: false, changed: true, file: fileNow() });
    text = writeRules(rules, text ?? undefined);
    return Promise.resolve({ saved: true, file: fileNow() });
  }),
  openRules: vi.fn(() => Promise.resolve('no-editor')),
};

const q = <T extends HTMLElement>(sel: string): T => document.querySelector<T>(sel)!;
const field = <T extends HTMLElement = HTMLInputElement>(name: string): T => q<T>(`[data-pm-rule="${name}"]`);
const has = (sel: string): boolean => document.querySelector(sel) !== null;
const settle = (): Promise<void> => act(async () => new Promise((r) => setTimeout(r, 0)));
const save = (): HTMLButtonElement => q('[data-pm-rules-save]');

async function mount(): Promise<void> {
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<PmRulesDialog projectId="p1" onClose={onClose} />));
  await settle();
}
async function close(): Promise<void> {
  await act(async () => root.unmount());
}
async function click(el: HTMLElement): Promise<void> {
  await act(async () => el.click());
  await settle();
}
async function type(name: string, value: string): Promise<void> {
  const el = field(name);
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto.prototype, 'value')?.set?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const clash = (n: 0 | 1): HTMLButtonElement => document.querySelectorAll<HTMLButtonElement>('[data-pm-text-clash] button')[n];

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});
beforeEach(() => {
  text = null;
  resetRulesDraftsForTests();
  vi.clearAllMocks();
  window.switchboard = { pm } as unknown as typeof window.switchboard;
});
afterEach(async () => {
  await close();
  document.body.innerHTML = '';
});

describe('"Edit PM rules…"', () => {
  it('a project with none: says the file is made on the first save, and makes it', async () => {
    await mount();
    expect(q('[data-pm-rules-path]').textContent).toBe('/r/.switchboard/pm-rules.md (made when you first save)');
    expect(q<HTMLButtonElement>('[data-pm-rules-open]').disabled).toBe(true);
    expect(save().disabled).toBe(true);
    expect(field('startCommand').placeholder).toBe('/start-ticket {item}');
    await type('startCommand', '/start-ticket {item}');
    await click(field('ownBranch'));
    await type('playbook', 'One at a time.');
    await click(save());
    expect(readRules(text!).rules).toMatchObject({
      startCommand: '/start-ticket {item}',
      ownBranch: true,
      playbook: 'One at a time.',
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('says when the finish and wrap-up commands run, and what stops anything from being closed', async () => {
    await mount();
    const said = document.body.textContent ?? '';
    expect(said).not.toContain('does not run it yet');
    expect(said).toContain('Once an item is Done, its worker session runs this, and only then is anything closed');
    expect(said).toContain('the item needs you and nothing is closed');
    expect(said).toContain('the PM session runs this once, before it writes its report');
    // the slot is shown as it is typed
    expect(said).toContain('{item} is the item’s id');
  });

  it('a change made outside meanwhile is never written over without asking', async () => {
    text = '- Start command: /one\n';
    await mount();
    await type('startCommand', '/mine');
    text = '- Start command: /theirs\n';
    await click(save());
    expect(text).toBe('- Start command: /theirs\n');
    expect(onClose).not.toHaveBeenCalled();
    expect(has('[data-pm-text-clash]')).toBe(true);
    expect(field('startCommand').value).toBe('/mine');
    await click(clash(0));
    expect(readRules(text).rules.startCommand).toBe('/mine');
  });

  it('…and theirs can be taken instead', async () => {
    text = '- Start command: /one\n';
    await mount();
    await type('startCommand', '/mine');
    text = '- Start command: /theirs\n';
    await click(save());
    await click(clash(1));
    expect(field('startCommand').value).toBe('/theirs');
    expect(has('[data-pm-text-clash]')).toBe(false);
    expect(save().disabled).toBe(true);
  });

  it('what was not saved is there when it is opened again', async () => {
    await mount();
    await type('workerBrief', 'half a thought');
    await close();
    await mount();
    expect(field('workerBrief').value).toBe('half a thought');
    expect(q('[data-pm-rules-said]').textContent).toBe('Not saved yet');
  });

  it('a field that cannot be used is not saved, and says why', async () => {
    await mount();
    await type('startCommand', 'start-ticket');
    expect(q('[data-pm-rules-wrong]').textContent).toContain('Start command has to begin with');
    expect(save().disabled).toBe(true);
  });

  it('names what the file has wrong, by its line, and the rest is still there', async () => {
    text = '- Start command: rm -rf /\n- Finish command: /finish {item}\n';
    await mount();
    expect(q('[data-pm-rules-problems]').textContent).toContain('Line 1: Start command has to begin with');
    expect(field('startCommand').value).toBe('');
    expect(field('finishCommand').value).toBe('/finish {item}');
  });

  it('an unfinished merge is read-only here: there is no telling which half to keep', async () => {
    text = '<<<<<<< HEAD\n- Start command: /a\n=======\n- Start command: /b\n>>>>>>> x\n';
    await mount();
    expect(q('[data-pm-rules-lock]').dataset.pmRulesLock).toBe('conflict');
    expect(field('startCommand').readOnly).toBe(true);
    expect(save().disabled).toBe(true);
  });

  it('a file that could not be read says so, and nothing can be typed over it', async () => {
    pm.getRules.mockResolvedValueOnce(null);
    await mount();
    expect(q('[data-pm-rules-said]').textContent).toContain('could not be read');
    expect(field('startCommand').readOnly).toBe(true);
  });

  it('a save that failed keeps the words and says so', async () => {
    await mount();
    await type('startCommand', '/mine');
    pm.setRules.mockRejectedValueOnce(new Error('disk'));
    await click(save());
    expect(q('[data-pm-rules-said]').dataset.pmRulesSaid).toBe('failed');
    expect(field('startCommand').value).toBe('/mine');
  });

  it('opens the file in the editor, or says there is none', async () => {
    text = '- Start command: /one\n';
    await mount();
    await click(q('[data-pm-rules-open]'));
    expect(pm.openRules).toHaveBeenCalledWith('p1', 'editor');
    expect(q('[data-pm-rules-said]').textContent).toContain('No editor found');
  });
});
