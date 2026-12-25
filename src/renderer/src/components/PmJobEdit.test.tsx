// @vitest-environment jsdom
// "Edit the job…" (issue 2194) as the user meets it: opened over a job that
// runs, changed, saved, refused, and what it says when the job moves or ends
// under it. The bridge is faked; `e2e/pm-edit.spec.ts` drives the real one.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18nForTests } from '../i18n/test-i18n';
import { CLAUDE_PROVIDER_ID } from '../../../shared/claude-extra-args';
import { pmDefaults, type Job } from '../../../shared/pm';
import { readRules, type PmRulesFile } from '../../../shared/pm-rules';
import type { RailSession } from '../model/types';
import { resetPmRecordsForTest, setPmRecord } from '../lib/pm-records';
import { openNewPmForm, openPmEdit, resetPmRolesForTest } from '../lib/pm-role';
import { PmJobHost } from './PmJobHost';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const job = (over: Partial<Job> = {}): Job => ({
  id: 'j', text: 'Close the export tickets', folder: '/r',
  template: { id: 'mine', name: 'My old stages', stages: ['Ingest', 'Shipped'] },
  atOnce: 5, overrides: { whenDone: 'keep' }, state: 'running', startedAt: '2026-12-24T10:00:00Z', items: [],
  start: { command: '/start {item}' }, finish: '/finish', ...over,
});
const SESSION: RailSession = { id: 'a', title: 'Alpha', folder: '/r', status: 'idle', liveId: 'live-a', providerId: CLAUDE_PROVIDER_ID };

let root: Root | null = null;
const editJob = vi.fn();
const rulesFor = vi.fn<(folder: string) => Promise<PmRulesFile | null>>();
const q = <T extends HTMLElement = HTMLElement>(sel: string): T => document.querySelector<T>(sel)!;
const settle = (): Promise<void> => act(async () => new Promise((r) => setTimeout(r, 0)));
const put = (j?: Job): Promise<void> => act(async () => setPmRecord({ cardId: 'a', record: { cardId: 'a', past: [], ...(j ? { job: j } : {}) } }));
const form = (): HTMLElement | null => document.querySelector('[data-testid="pm-job-dialog"]');
const save = (): HTMLButtonElement => q<HTMLButtonElement>('[data-pm-job-save]');
const said = (): string => q('[data-pm-job-status]').textContent;
const value = (sel: string): string => q<HTMLInputElement>(sel).value;
const choice = (name: string): string => `[data-pm-job-choice="${name}"]`;
const COMMAND = '[data-pm-job-command]';

async function mount(session: RailSession = SESSION): Promise<void> {
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root!.render(<PmJobHost sessions={[session]} projects={[]} activeCard="a" openCard={async () => null} />));
}
async function open(j: Job = job(), session?: RailSession): Promise<void> {
  await put(j);
  await mount(session);
  await act(async () => openPmEdit('a'));
  await settle();
}
async function set(sel: string, v: string): Promise<void> {
  const el = q(sel);
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement : HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto.prototype, 'value')?.set?.call(el, v);
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
}
async function click(el: HTMLElement): Promise<void> {
  await act(async () => el.click());
  await settle();
}
const rules = (text: string): PmRulesFile => ({ ...readRules(text), projectId: 'p', projectName: 'R', path: '/r/x.md', exists: true, text });

beforeAll(async () => initI18nForTests());
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  resetPmRolesForTest();
  resetPmRecordsForTest();
  vi.clearAllMocks();
  editJob.mockResolvedValue({ ok: true, told: 'now' });
  rulesFor.mockResolvedValue(null);
  window.switchboard = {
    pm: { all: async () => [], onChanged: () => () => {}, getSettings: async () => ({ ...pmDefaults(), atOnce: 7 }), rulesFor, editJob },
    sessions: { listModels: async () => ({ ok: false }) },
    workspace: { setUi: () => {} },
  } as unknown as typeof window.switchboard;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
});

describe('Edit the job…', () => {
  it('opens on what the job has now, with Save, the choices in sight and the keyboard on the start command', async () => {
    await open();
    expect(form()!.getAttribute('aria-label')).toBe('Edit the job of “Alpha”');
    expect(value(COMMAND)).toBe('/start {item}');
    expect(document.activeElement).toBe(q(COMMAND));
    expect(value('[data-pm-job-at-once]')).toBe('5');
    expect(value('[data-pm-job-ending="finishCommand"]')).toBe('/finish');
    expect(value(choice('done'))).toBe('keep');
    // this one follows Settings, and says so
    expect(q<HTMLSelectElement>(choice('failed')).selectedOptions[0].textContent).toContain('Settings: ');
    expect(form()!.textContent).toContain('counts from the next worker session that starts');
    expect(save().textContent).toContain('Save');
    expect(q('[data-pm-job-start]')).toBeNull();
  });

  it('the job’s text and its stages are there to read, also a template that is not in Settings any more', async () => {
    await open();
    const box = q<HTMLTextAreaElement>('[data-pm-job-text]');
    expect([box.value, box.readOnly]).toEqual(['Close the export tickets', true]);
    const template = q<HTMLSelectElement>('[data-pm-job-template]');
    expect([template.disabled, template.selectedOptions[0].textContent]).toEqual([true, 'My old stages']);
    expect(q('[data-pm-job-stages]').textContent).toBe('Ingest → Shipped');
    expect(form()!.textContent).toContain('It stays as it is while the job runs');
    expect(form()!.textContent).toContain('tell the PM session in its chat');
  });

  it('Save sends what was changed and nothing else, and the form goes', async () => {
    await open();
    await set(COMMAND, '/other {item}');
    await set(choice('failed'), 'close-keep');
    await click(save());
    expect(editJob.mock.calls).toEqual([['a', 'j', { startCommand: '/other {item}', overrides: { whenFailed: 'close-keep' } }]]);
    expect(form()).toBeNull();
  });

  it('Save with nothing changed asks for nothing; Ctrl+Enter is Save', async () => {
    await open();
    await act(async () => {
      q(COMMAND).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    });
    await settle();
    expect(editJob).not.toHaveBeenCalled();
    expect(form()).toBeNull();
  });

  it('an unusable command is said in the words of the start form, and Save waits', async () => {
    await open();
    await set(COMMAND, 'start {item}');
    expect(said()).toBe('A start command begins with “/” and a command’s name, such as /start-ticket.');
    expect(save().disabled).toBe(true);
    await set(COMMAND, '/config');
    expect(said()).toContain('settings commands');
    await set(COMMAND, '/start');
    await set('[data-pm-job-ending="wrapUpCommand"]', '/wrap {item}');
    expect(said()).toContain('runs once for the whole job');
    await set('[data-pm-job-ending="wrapUpCommand"]', '');
    await set('[data-pm-job-at-once]', '');
    expect(said()).toContain('must be a number');
    await set('[data-pm-job-at-once]', '2');
    expect(save().disabled).toBe(false);
  });

  it('a stored command that can not be used is shown with the reason, and can be cleared', async () => {
    // one that is there and is no command: in its box, and Save waits
    await open(job({ start: { command: 'rm -rf' } }));
    expect(value(COMMAND)).toBe('rm -rf');
    expect(said()).toContain('begins with “/”');
    expect(save().disabled).toBe(true);
    await set(COMMAND, '');
    await click(save());
    expect(editJob.mock.calls).toEqual([['a', 'j', { startCommand: '' }]]);
  });

  it('...and one that is not even text is shown beside its box, with a button for none', async () => {
    await open(job({ start: { command: '' }, finish: '', unread: { start: '["/a"]', finish: '' } }));
    const notice = (f: string): HTMLElement => q(`[data-pm-job-unread="${f}"]`);
    expect(notice('startCommand').textContent).toContain('can’t be read as a command: ["/a"]');
    expect(notice('finishCommand').textContent).toContain('nothing is left of it');
    expect(q<HTMLInputElement>(COMMAND).placeholder).not.toContain('None');
    expect(q('[data-pm-job-unread="wrapUpCommand"]')).toBeNull();
    await click(notice('startCommand').querySelector('button')!);
    expect(q('[data-pm-job-unread="startCommand"]')).toBeNull();
    expect(q<HTMLInputElement>(COMMAND).placeholder).toContain('None');
    expect(document.activeElement).toBe(q(COMMAND));
    await click(save());
    expect(editJob.mock.calls).toEqual([['a', 'j', { startCommand: '' }]]);
  });

  describe('opened a second time, from another window (issue 2194)', () => {
    /** a popped-out window; `shut` closes it */
    const popout = (): { view: Window; body: () => HTMLElement; shut: () => Promise<void> } => {
      const frame = document.createElement('iframe');
      document.body.appendChild(frame);
      const view = frame.contentWindow!;
      return {
        view,
        body: () => view.document.body,
        shut: () => act(async () => void view.dispatchEvent(new Event('pagehide'))),
      };
    };
    const setIn = (body: HTMLElement, sel: string, v: string): Promise<void> =>
      act(async () => {
        const el = body.querySelector(sel)!;
        const view = body.ownerDocument.defaultView as unknown as typeof globalThis;
        Object.getOwnPropertyDescriptor(view.HTMLInputElement.prototype, 'value')?.set?.call(el, v);
        el.dispatchEvent(new view.Event('input', { bubbles: true }));
      });
    const editing = async (): Promise<ReturnType<typeof popout>> => {
      await put(job());
      await mount();
      const out = popout();
      await act(async () => openPmEdit('a', out.view));
      await settle();
      await setIn(out.body(), COMMAND, '/typed {item}');
      return out;
    };

    it('the form comes along with what was typed and not saved', async () => {
      const out = await editing();
      expect(form()).toBeNull();
      await act(async () => openPmEdit('a'));
      await settle();
      expect(out.body().querySelector('[data-testid="pm-job-dialog"]')).toBeNull();
      expect(value(COMMAND)).toBe('/typed {item}');
      await click(save());
      expect(editJob.mock.calls).toEqual([['a', 'j', { startCommand: '/typed {item}' }]]);
      // saved is not unsaved any more
      await act(async () => openPmEdit('a'));
      await settle();
      expect(value(COMMAND)).toBe('/start {item}');
    });

    it.each([
      ['another job of the same PM session', 'a', job({ id: 'j2', start: { command: '/second {item}' } })],
      // no two jobs should have one id, but a store that was copied or edited can
      ['the job of another PM session, also with the same id', 'b', job({ start: { command: '/second {item}' } })],
    ])('%s does not get what was typed for this one', async (_what, cardId, other) => {
      await editing();
      await act(async () => setPmRecord({ cardId, record: { cardId, past: [], job: other } }));
      await act(async () => openPmEdit(cardId));
      await settle();
      expect(value(COMMAND)).toBe('/second {item}');
      expect(save().disabled).toBe(false);
      await click(save());
      expect(editJob).not.toHaveBeenCalledWith(cardId, other.id, expect.objectContaining({ startCommand: '/typed {item}' }));
    });

    it('a form for something else waits its turn behind it, and brings it back', async () => {
      await editing();
      await act(async () => openNewPmForm());
      await settle();
      expect(form()!.querySelector(COMMAND)).not.toBeNull();
      expect(form()!.textContent).not.toContain('Edit the job');
      await click([...form()!.querySelectorAll('button')].find((b) => b.textContent === 'Cancel')!);
      const back = document.querySelector('iframe')!.contentDocument!.body;
      expect(back.querySelector<HTMLInputElement>(COMMAND)!.value).toBe('/typed {item}');
    });

    it('that window closes: with something typed the form goes on in the main one, without it goes too', async () => {
      const out = await editing();
      await out.shut();
      await settle();
      expect(value(COMMAND)).toBe('/typed {item}');
      await click([...form()!.querySelectorAll('button')].find((b) => b.textContent === 'Cancel')!);
      expect(form()).toBeNull();
      const second = popout();
      await act(async () => openPmEdit('a', second.view));
      await settle();
      expect(second.body().querySelector<HTMLInputElement>(COMMAND)!.value).toBe('/start {item}');
      await second.shut();
      expect(form()).toBeNull();
    });
  });

  it('what main says no to is in the form, with what was typed', async () => {
    await open();
    await set(COMMAND, '/other');
    editJob.mockResolvedValueOnce({ ok: false, reason: 'bad-command', message: 'x' });
    await click(save());
    expect(said()).toBe('One of the commands cannot be used. Each has to be one line that begins with “/”.');
    expect(value(COMMAND)).toBe('/other');
    editJob.mockRejectedValueOnce(new Error('gone'));
    await click(save());
    expect(said()).toContain('Look at the board');
    expect(save().disabled).toBe(false);
  });

  it('the number that was changed on the board meanwhile is shown, and not put back', async () => {
    await open();
    await set(COMMAND, '/other');
    await put(job({ atOnce: 2 }));
    expect(value('[data-pm-job-at-once]')).toBe('2');
    expect(value(COMMAND)).toBe('/other');
    await click(save());
    expect(editJob).toHaveBeenCalledWith('a', 'j', { startCommand: '/other' });
  });

  it.each([
    ['ended', job({ state: 'finished' })],
    ['made way for another', job({ id: 'j2' })],
    ['went with the PM role', undefined],
  ])('a job that %s while the form was open: it says so, and there is no Save', async (_how, next) => {
    await open();
    await set(COMMAND, '/other');
    await put(next);
    expect(q('[data-pm-job-over]').textContent).toBe('This job is over, so there is nothing left to change.');
    expect(value(COMMAND)).toBe('/other');
    expect(save().disabled).toBe(true);
    await click(q('[data-pm-job-cancel]'));
    expect(form()).toBeNull();
    expect(editJob).not.toHaveBeenCalled();
  });

  it('is not opened for a finished job', async () => {
    await open(job({ state: 'finished' }));
    expect(form()).toBeNull();
  });

  it('a PM session that is closed is told later, and the form says that', async () => {
    await open(job({ state: 'paused' }), { ...SESSION, status: 'suspended', liveId: undefined });
    expect(q('[data-pm-job-asleep]').textContent).toContain('told what you changed when it runs again');
    await set(COMMAND, '/other');
    expect(save().disabled).toBe(false);
  });

  it('the start command goes, and what it decided can be chosen again', async () => {
    await open();
    expect(q<HTMLSelectElement>(choice('merge')).disabled).toBe(true);
    await set(COMMAND, '');
    expect(q<HTMLSelectElement>(choice('merge')).disabled).toBe(false);
    expect(q('[data-pm-job-own-branch]')).toBeNull();
    await click(save());
    expect(editJob).toHaveBeenCalledWith('a', 'j', { startCommand: '' });
  });
});

describe('the project’s rules beside the job', () => {
  it('have another command: the form says which, and one press takes it', async () => {
    rulesFor.mockResolvedValue(rules('Start command: /new {item}\nStart command makes its own branch and worktree: yes\nFinish command: /finish\n'));
    await open();
    expect([...document.querySelectorAll<HTMLElement>('[data-pm-job-differs]')].map((e) => e.dataset.pmJobDiffers)).toEqual(['startCommand']);
    expect(q('[data-pm-job-differs="startCommand"]').textContent).toContain('another command: /new {item}');
    // what the job has stays until the user says otherwise
    expect(value(COMMAND)).toBe('/start {item}');
    await click(q('[data-pm-job-use-rule="startCommand"]'));
    expect(value(COMMAND)).toBe('/new {item}');
    expect(q<HTMLInputElement>('[data-pm-job-own-branch]').checked).toBe(true);
    expect(q('[data-pm-job-differs]')).toBeNull();
    // the same command, and only who makes the worktree is another
    await click(q('[data-pm-job-own-branch]'));
    expect(q('[data-pm-job-differs="startCommand"]').textContent).toContain('makes its own branch and worktree');
    await click(q('[data-pm-job-own-branch]'));
    await click(save());
    expect(editJob).toHaveBeenCalledWith('a', 'j', { startCommand: '/new {item}', ownBranch: true });
  });
});
