// @vitest-environment jsdom
// "Project settings…" (issues 1506, 2145, 2248): one window, a part saved in the
// app and a part saved in the repository. Mounted over a fake bridge that keeps
// the rules file the way main does: it writes nothing when the text is not what
// was shown.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18nForTests } from '../i18n/test-i18n';
import { pmDefaults } from '../../../shared/pm';
import { NO_RULES, readRules, writeRules, type PmRulesFile, type ProjectRules } from '../../../shared/pm-rules';
import type { ProjectSettingProblem } from '../../../shared/projects';
import type { RailProject } from '../model/types';
import { resetAisStoreForTests } from '../lib/ais-store';
import { ProjectSettingsDialog } from './ProjectSettingsDialog';
import { resetRulesDraftsForTests } from './project-settings/RulesPart';
import type { ProjectSettingsPatch } from './project-settings/WorktreesPart';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let text: string | null;
let root: Root;
const onClose = vi.fn();
const onSave = vi.fn<(patch: ProjectSettingsPatch) => Promise<ProjectSettingProblem[] | null>>();
const PROJECT = { id: 'p1', name: 'App', primaryPath: '/r', copyFiles: ['.env'], setupCommand: 'npm ci' } as unknown as RailProject;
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
const save = (): HTMLButtonElement => q('[data-project-settings-save]');
const tab = (part: 'worktrees' | 'rules'): HTMLButtonElement => q(`[data-project-settings-tab="${part}"]`);
const showing = (): string | undefined => q('[role="tab"][aria-selected="true"]').dataset.projectSettingsTab;
const trees = <T extends HTMLElement = HTMLInputElement>(name: string): T => q<T>(`[data-project-settings-${name}]`);

async function mountWindow(project: RailProject = PROJECT): Promise<void> {
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () =>
    root.render(
      <ProjectSettingsDialog
        project={project}
        appRoot={null}
        loadBranches={() => Promise.resolve(null)}
        pickFolder={() => Promise.resolve(null)}
        onSave={onSave}
        onClose={onClose}
      />
    )
  );
  await settle();
}
/** The window, with its Project rules part showing. */
async function mount(): Promise<void> {
  await mountWindow();
  await click(tab('rules'));
}
async function close(): Promise<void> {
  await act(async () => root.unmount());
}
async function click(el: HTMLElement): Promise<void> {
  await act(async () => el.click());
  await settle();
}
async function put(el: HTMLElement, value: string): Promise<void> {
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement : el.tagName === 'SELECT' ? HTMLSelectElement : HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto.prototype, 'value')?.set?.call(el, value);
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
}
const type = (name: string, value: string): Promise<void> => put(field(name), value);
const clash = (n: 0 | 1): HTMLButtonElement => document.querySelectorAll<HTMLButtonElement>('[data-pm-text-clash] button')[n];

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});
beforeEach(() => {
  text = null;
  resetRulesDraftsForTests();
  vi.clearAllMocks();
  onSave.mockResolvedValue([]);
  window.switchboard = { pm } as unknown as typeof window.switchboard;
});
afterEach(async () => {
  await close();
  document.body.innerHTML = '';
});

describe('the window', () => {
  it('has two parts, and opens on the worktrees', async () => {
    await mountWindow();
    expect([...document.querySelectorAll('[role="tab"]')].map((x) => x.textContent)).toEqual(['Worktrees', 'Project rules']);
    expect(showing()).toBe('worktrees');
    expect(document.activeElement).toBe(trees('base'));
    expect(q('[data-testid="project-settings-dialog"]').textContent).toContain('Saved in the app, not in the repo.');
    await act(async () => {
      tab('worktrees').focus();
      tab('worktrees').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(showing()).toBe('rules');
    expect(document.activeElement).toBe(tab('rules'));
    expect(trees('base').closest<HTMLElement>('[role="tabpanel"]')!.hidden).toBe(true);
  });

  it('one Save saves what is different in either part, and only that', async () => {
    await mountWindow();
    await click(save());
    expect(onSave).not.toHaveBeenCalled();
    expect(pm.setRules).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);

    await put(trees('copy'), '.env\nlocal.cfg');
    expect(tab('worktrees').textContent).toContain('not saved yet');
    await click(tab('rules'));
    await type('mergePolicy', 'open-pr');
    await click(save());
    expect(onSave).toHaveBeenCalledExactlyOnceWith({
      baseRef: null,
      worktreeRoot: null,
      copyFiles: ['.env', 'local.cfg'],
      sharedDirs: [],
      setupCommand: 'npm ci',
    });
    expect(readRules(text!).rules).toEqual({ ...NO_RULES, mergePolicy: 'open-pr' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('a part that could not be saved is shown, and does not hold up the other', async () => {
    onSave.mockResolvedValue([{ code: 'share-not-ignored', field: 'share', entry: 'README.md' }]);
    await mountWindow();
    await put(trees('share'), 'README.md');
    await click(tab('rules'));
    await type('playbook', 'One at a time.');
    await click(save());
    expect(onClose).not.toHaveBeenCalled();
    expect(showing()).toBe('worktrees');
    expect(trees('problems').textContent).toContain('README.md');
    expect(readRules(text!).rules.playbook).toBe('One at a time.');

    // the other way round
    onSave.mockResolvedValue([]);
    await click(tab('rules'));
    await type('startCommand', 'no slash');
    await click(tab('worktrees'));
    await click(save());
    expect(onClose).not.toHaveBeenCalled();
    expect(showing()).toBe('rules');
    expect(q('[data-pm-rules-wrong]').textContent).toContain('Start command has to begin with');
  });

  it('Cancel gives up what was typed in both', async () => {
    await mount();
    await type('playbook', 'half a thought');
    await click(q('[data-project-settings-cancel]'));
    await close();
    await mountWindow();
    expect(showing()).toBe('worktrees');
    expect(field('playbook').value).toBe('');
    expect(text).toBeNull();
  });
});

describe('the project’s own choices (issue 2248)', () => {
  const words = (name: string): string | null => field<HTMLSelectElement>(name).selectedOptions[0].textContent;

  it('say what counts while the project says nothing', async () => {
    pm.getSettings.mockResolvedValueOnce({ ...pmDefaults(), defaultTemplate: 'general', mergePolicy: 'leave-branch' });
    await mount();
    expect(words('template')).toBe('Default template: General');
    expect(words('mergePolicy')).toBe('Settings: Leave the branch, no PR');
    expect(words('qaMode')).toBe('Settings: A separate reviewer');
    expect(words('qaRounds')).toBe('Settings: 3');
    expect(save().disabled).toBe(false);
  });

  it('the template is the one its last job had before the update, while that is in Settings (issue 2260)', async () => {
    await mountWindow({ ...PROJECT, template: 'general' });
    await click(tab('rules'));
    expect(words('template')).toBe('What its last job had before the update: General');
    await close();
    await mountWindow({ ...PROJECT, template: 'Gone' });
    await click(tab('rules'));
    expect(words('template')).toMatch(/^Default template: /);
  });

  it('are saved in the file, and handed back to Settings', async () => {
    await mount();
    await type('template', 'General');
    await type('mergePolicy', 'open-pr');
    await type('qaMode', 'self');
    await type('qaRounds', '2');
    await click(save());
    expect(readRules(text!).rules).toEqual({ ...NO_RULES, template: 'General', mergePolicy: 'open-pr', qaMode: 'self', qaRounds: 2 });
    await close();
    await mount();
    expect(words('mergePolicy')).toBe('Open the PR and wait for me');
    await type('mergePolicy', '');
    await click(save());
    expect(readRules(text!).rules).toMatchObject({ template: 'General', mergePolicy: '', qaRounds: 2 });
  });

  // issue 2344
  it('the AI of worker sessions, by name; one that is not here is kept, and said', async () => {
    const ai = (id: string, name: string, more: object = {}): object => ({ kind: 'provider', entry: { id, name }, providerId: id, registered: true, ...more });
    resetAisStoreForTests({ items: [ai('claude-code', 'Claude Code'), ai('codex', 'Codex', { pmLimits: true }), ai('own', 'My own')] as never, defaultId: null });
    try {
      await mount();
      expect(words('workerAi')).toBe('Settings: Claude Code');
      expect([...field<HTMLSelectElement>('workerAi').options].filter((o) => o.disabled).map((o) => o.value)).toEqual(['My own']);
      const note = (): string => field('workerAi').parentElement!.textContent;
      expect(note()).toContain('Codex asks you before each commit');
      expect(note()).toContain('Switchboard cannot limit what My own does without asking, so only a PM in full-auto can start it.');
      await type('workerAi', 'Codex');
      await click(save());
      expect(text).toContain('- Worker AI: Codex\n');
      await close();
      text = '- Worker AI: Gemini\n- Start command: /go {item}\n';
      await mount();
      expect(words('workerAi')).toBe('Gemini (not set up here)');
      expect(note()).toContain('Gemini is not set up here, so the PM starts no worker session');
      await close();
      text = '- Worker AI: codex\n- Start command: /go {item}\n';
      await mount();
      expect(words('workerAi')).toBe('Codex');
      expect(note()).toContain('The start command only works on Claude Code');
    } finally {
      resetAisStoreForTests();
    }
  });

  it('a merge line nobody can read says that jobs wait until it is put right', async () => {
    text = '- Merge: never without me\n';
    await mount();
    expect(q('[data-pm-rules-problems]').textContent).toContain('Line 1: “never without me” is not something');
    expect(q('[data-pm-rules-problems]').textContent).toContain('new jobs open the pull request and wait for you');
    expect(q('[data-pm-rules-problems]').textContent).toContain('“merge on green CI”, “open the PR and wait”, “leave the branch”');
    expect(words('mergePolicy')).toBe('Can’t be read: work waits for you');
    // the answer it stands for can be picked, and puts the line right
    await type('mergePolicy', 'open-pr');
    await click(save());
    expect(text).toBe('- Merge: open the PR and wait\n');
  });
});

describe('the project rules', () => {
  it('a project with none: says the file is made on the first save, and makes it', async () => {
    await mount();
    expect(q('[data-pm-rules-path]').textContent).toBe('/r/.switchboard/pm-rules.md (made when you first save)');
    expect(q<HTMLButtonElement>('[data-pm-rules-open]').disabled).toBe(true);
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
    expect(said).toContain('the item is stuck and nothing is closed');
    expect(said).toContain('the PM runs this once, before it writes its report');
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
    expect(tab('rules').textContent).toBe('Project rules');
  });

  it('what was not saved is there when it is opened again, and the window opens on it', async () => {
    await mount();
    await type('workerBrief', 'half a thought');
    await close();
    await mountWindow();
    expect(showing()).toBe('rules');
    expect(document.activeElement).toBe(tab('rules'));
    expect(tab('rules').textContent).toBe('Project rules · not saved yet');
    expect(field('workerBrief').value).toBe('half a thought');
    expect(q('[data-pm-rules-said]').textContent).toBe('Not saved yet');
  });

  it('Save never closes over words that did not get into the file', async () => {
    await mount();
    await type('workerBrief', 'half a thought');
    await close();
    const conflict = '<<<<<<< HEAD\n- Start command: /a\n=======\n- Start command: /b\n>>>>>>> x\n';
    text = conflict;
    await mountWindow();
    expect(tab('rules').textContent).toContain('not saved yet');
    await click(save());
    expect(onClose).not.toHaveBeenCalled();
    expect(text).toBe(conflict);
    expect(q('[data-pm-rules-said]').textContent).toContain('What you typed here earlier is not saved');
    await close();
    // and not before the file is read either
    pm.getRules.mockReturnValueOnce(new Promise(() => {}));
    await mountWindow();
    await click(save());
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a save that failed leaves the keyboard in the window', async () => {
    await mount();
    await type('startCommand', '/mine');
    pm.setRules.mockImplementationOnce(() => {
      // what Chromium does when the button that was pressed goes off
      (document.activeElement as HTMLElement | null)?.blur();
      return Promise.reject(new Error('disk'));
    });
    await click(save());
    expect(document.activeElement).toBe(tab('rules'));
  });

  it('a field that cannot be used is not saved, and says why', async () => {
    await mount();
    await type('startCommand', 'start-ticket');
    expect(q('[data-pm-rules-wrong]').textContent).toContain('Start command has to begin with');
    await click(save());
    expect(pm.setRules).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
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
    expect(field<HTMLSelectElement>('mergePolicy').disabled).toBe(true);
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
