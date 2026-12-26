// @vitest-environment jsdom
// The job form (issue 2143, part B), as the user meets it: opened by + PM or by
// a session's menu, filled in, started, refused, handed back. The bridge is
// faked; `e2e/pm-form.spec.ts` drives the real one.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { CLAUDE_PROVIDER_ID } from '../../../shared/claude-extra-args';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import { readRules, type PmRulesFile } from '../../../shared/pm-rules';
import { pathKey } from '../../../shared/projects';
import { pmDefaults, type PmChange, type PmRecord } from '../../../shared/pm';
import type { RailProject, RailSession } from '../model/types';
import { resetNewSessionModeForTests } from '../lib/new-session-mode';
import { emptyDraft, loadJobDraft, resetJobDraftsForTest, saveJobDraft } from '../lib/pm-job-draft';
import type { Clicked } from '../lib/pm-project';
import { openNewPmForm, pmMenuItems, pmRoleOf, resetPmRolesForTest } from '../lib/pm-role';
import { PmJobHost, jobFolders } from './PmJobHost';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const project = (id: string, folder: string): RailProject => ({
  id,
  name: id.toUpperCase(),
  color: GROUP_PALETTE[0],
  commonDir: `${folder}/.git`,
  primaryPath: folder,
  hiddenWorktrees: [],
  worktrees: null,
});
const PROJECTS = [project('app', '/app'), project('web', '/web')];
const SESSIONS: RailSession[] = [
  { id: 'a', title: 'Alpha', folder: '/web/wt', repoKey: '/web/.git', status: 'idle', liveId: 'live-a', providerId: CLAUDE_PROVIDER_ID },
  { id: 'z', title: 'Zed', folder: '/loose', status: 'suspended', providerId: CLAUDE_PROVIDER_ID },
];

/** what the form comes with, for a user who has nothing to say yet (issue 2193) */
const WAIT = 'I will tell you what to work on here, and you will manage it. Wait for my first instruction.';

let root: Root | null = null;
let push: (c: PmChange) => void;
const openCard = vi.fn<(folder: string, title: string, startId: string) => Promise<string | null>>();
const pm = {
  all: vi.fn<() => Promise<PmRecord[]>>(),
  create: vi.fn(),
  startJob: vi.fn(),
  setRole: vi.fn(),
  control: vi.fn(),
  getSettings: vi.fn(),
  rulesFor: vi.fn<(folder: string) => Promise<PmRulesFile | null>>(),
  onChanged: (cb: (c: PmChange) => void) => {
    push = cb;
    return () => {};
  },
};
const pickFolder = vi.fn();
const listModels = vi.fn();

const q = <T extends HTMLElement>(sel: string): T => document.querySelector<T>(sel)!;
const settle = (): Promise<void> => act(async () => new Promise((r) => setTimeout(r, 0)));

async function mount(
  activeCard: string | null = 'a',
  over: { projects?: RailProject[]; clicked?: () => Clicked } = {}
): Promise<void> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <PmJobHost
        sessions={SESSIONS}
        projects={over.projects ?? PROJECTS}
        activeCard={activeCard}
        {...(over.clicked ? { lastClicked: over.clicked } : {})}
        openCard={openCard}
      />
    );
  });
}
/** the same host, drawn again: as after anything in the window changed */
async function mountAgain(clicked: () => Clicked, projects = PROJECTS): Promise<void> {
  await act(async () => {
    root!.render(<PmJobHost sessions={SESSIONS} projects={projects} activeCard="a" lastClicked={clicked} openCard={openCard} />);
  });
}
/** the + PM on a project */
async function openOn(projectId: string): Promise<void> {
  await act(async () => openNewPmForm(projectId));
  await settle();
}
async function open(cardId?: string): Promise<void> {
  await act(async () => {
    if (cardId) pmMenuItems(SESSIONS.find((s) => s.id === cardId)!, (k) => k)[0].run();
    else openNewPmForm();
  });
  await settle();
}
/** React's own value setter, so its onChange fires */
async function set(sel: string, value: string): Promise<void> {
  const el = q(sel);
  const proto =
    el.tagName === 'TEXTAREA' ? HTMLTextAreaElement : el.tagName === 'SELECT' ? HTMLSelectElement : HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto.prototype, 'value')?.set?.call(el, value);
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
}
async function click(sel: string): Promise<void> {
  await act(async () => q(sel).click());
  await settle();
}
const form = (): HTMLElement | null => document.querySelector('[data-testid="pm-job-dialog"]');
const text = (): string => q<HTMLTextAreaElement>('[data-pm-job-text]').value;
const choice = (name: string): string => `[data-pm-job-choice="${name}"]`;
const running = (cardId: string): PmChange => ({
  cardId,
  record: {
    cardId,
    past: [],
    job: {
      id: 'j', text: 'x', folder: '/r', template: { id: 'code', name: 'Code', stages: ['Queued', 'Done'] },
      atOnce: 5, overrides: {}, state: 'running', startedAt: '2026-12-22T10:00:00Z', items: [],
    },
  },
});

beforeAll(async () => initI18nForTests());
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  resetPmRolesForTest();
  resetJobDraftsForTest();
  resetNewSessionModeForTests();
  vi.clearAllMocks();
  pm.all.mockResolvedValue([]);
  pm.getSettings.mockResolvedValue({ ...pmDefaults(), atOnce: 7 });
  pm.create.mockResolvedValue({ ok: true, startId: 's-1', folder: '/web', title: 'do it' });
  pm.rulesFor.mockResolvedValue(null);
  pm.startJob.mockResolvedValue({ ok: true, jobId: 'j' });
  pm.setRole.mockResolvedValue({ ok: true });
  openCard.mockResolvedValue('new-card');
  listModels.mockResolvedValue({ ok: true, response: { models: [{ value: 'haiku', displayName: 'Haiku' }] } });
  window.switchboard = {
    pm,
    sessions: { pickFolder, listModels },
    workspace: { setUi: () => {} },
  } as unknown as typeof window.switchboard;
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
});

describe('+ PM', () => {
  it('starts at the project in front of you, the first template and the setting\'s number, folded', async () => {
    await mount();
    await open();
    expect(q<HTMLSelectElement>('[data-pm-job-folder]').value).toBe('/web');
    expect(q('[data-pm-job-stages]').textContent).toBe('Queued → Working → QA → PR → Done');
    expect(q<HTMLInputElement>('[data-pm-job-at-once]').value).toBe('7');
    expect(document.querySelector('[data-pm-job-choices]')).toBeNull();
    expect(document.activeElement).toBe(q('[data-pm-job-text]'));
  });

  it('sends every field, opens the card with the start, and keeps the words until the job is there', async () => {
    resetNewSessionModeForTests('auto-edit');
    await mount();
    await open();
    await set('[data-pm-job-text]', 'do 1 and 2');
    await set('[data-pm-job-folder]', '/app');
    await set('[data-pm-job-template]', 'simple');
    await set('[data-pm-job-at-once]', '3');
    await click('[data-pm-job-more]');
    await set(choice('merge'), 'open-pr');
    await set(choice('qa'), 'reviewer');
    await set(choice('rounds'), '2');
    await set(choice('done'), 'keep');
    await set(choice('failed'), 'close-keep');
    await set(choice('mode'), 'plan');
    await set(choice('worker-model'), 'haiku');
    await set(choice('light-effort'), 'low');
    await click('[data-pm-job-start]');
    expect(pm.create).toHaveBeenCalledWith({
      folder: '/app',
      // the window's mode for new sessions, not a fixed one
      mode: 'auto-edit',
      text: 'do 1 and 2',
      templateId: 'simple',
      atOnce: 3,
      overrides: {
        mergePolicy: 'open-pr',
        qa: { mode: 'reviewer', maxRounds: 2 },
        whenDone: 'keep',
        whenFailed: 'close-keep',
        workerMode: 'plan',
        // the half that was not chosen is Settings' own
        worker: { model: 'haiku', effort: 'high' },
        light: { model: 'sonnet', effort: 'low' },
      },
    });
    expect(openCard).toHaveBeenCalledWith('/web', 'do it', 's-1');
    expect(form()).toBeNull();
    expect(loadJobDraft('new-card')?.text).toBe('do 1 and 2');
    await act(async () => push(running('new-card')));
    expect(loadJobDraft('new-card')).toBeUndefined();
    expect(pmRoleOf('new-card')).toBe('running');
  });

  it('a refusal is said in the form, and nothing typed is lost', async () => {
    pm.create.mockResolvedValue({ ok: false, reason: 'not-a-folder', message: 'x' });
    await mount();
    await open();
    await set('[data-pm-job-text]', 'my job');
    await click('[data-pm-job-start]');
    expect(q('[data-pm-job-status]').textContent).toBe('That folder is not there any more. Pick another one.');
    expect(text()).toBe('my job');
    expect(openCard).not.toHaveBeenCalled();
    // no answer at all is said too, and the button is alive again
    pm.create.mockRejectedValue(new Error('gone'));
    await click('[data-pm-job-start]');
    expect(q('[data-pm-job-status]').textContent).toContain('did not answer');
    expect(q<HTMLButtonElement>('[data-pm-job-start]').disabled).toBe(false);
  });

  it('a session that would not take its job brings the form back with everything in it', async () => {
    await mount();
    await open();
    await set('[data-pm-job-text]', 'my job');
    await set('[data-pm-job-at-once]', '2');
    await click('[data-pm-job-start]');
    await act(async () => push({ cardId: 'new-card', record: { cardId: 'new-card', past: [] }, notSent: 'my job' }));
    await settle();
    expect(text()).toBe('my job');
    expect(q<HTMLInputElement>('[data-pm-job-at-once]').value).toBe('2');
    expect(q('[data-pm-job-note]').textContent).toContain('did not take its job');
    // it is that session's form now, not another new one
    expect(document.querySelector('[data-pm-job-folder]')).toBeNull();
    await click('[data-pm-job-start]');
    expect(pm.startJob).toHaveBeenCalledWith('new-card', expect.objectContaining({ text: 'my job', atOnce: 2 }));
    expect(form()).toBeNull();
  });

  it('a second + PM while the first job is being handed over is an empty form, not the same job', async () => {
    openCard.mockResolvedValue('a');
    await mount();
    await open();
    await set('[data-pm-job-text]', 'my job');
    await click('[data-pm-job-start]');
    // its card is live already, and main has not said the job began
    await open();
    expect(text()).toBe(WAIT);
    expect(loadJobDraft('a')?.text).toBe('my job');
  });

  it('a job main already has on record when the window loads is not offered again', async () => {
    saveJobDraft({ ...emptyDraft(), text: 'my job', sent: true }, 'a');
    pm.all.mockResolvedValue([running('a').record!]);
    await mount();
    await settle();
    await open();
    expect(text()).toBe(WAIT);
  });

  it('a model chosen for the job shows both halves it fixes, and "Settings:" hands both back', async () => {
    const value = (name: string): string => q<HTMLSelectElement>(choice(name)).value;
    await mount();
    await open('a');
    await set('[data-pm-job-text]', 'go');
    await click('[data-pm-job-more]');
    const asSettings = value('worker-model');
    await set(choice('worker-effort'), 'low');
    expect([value('worker-model'), value('worker-effort')]).toEqual([pmDefaults().worker.model, 'low']);
    expect(loadJobDraft('a')?.overrides.worker).toEqual({ ...pmDefaults().worker, effort: 'low' });
    await set(choice('worker-model'), asSettings);
    expect([value('worker-model'), value('worker-effort')]).toEqual([asSettings, asSettings]);
    expect(loadJobDraft('a')?.overrides).toEqual({});
  });

  it('handed back while another form is open, it waits its turn', async () => {
    await mount();
    await open('a');
    await set('[data-pm-job-text]', 'for alpha');
    await act(async () => push({ cardId: 'late', record: { cardId: 'late', past: [] }, notSent: 'the late one' }));
    await settle();
    expect(text()).toBe('for alpha');
    await click('[data-pm-job-cancel]');
    expect(text()).toBe('the late one');
  });

  it('closing the form keeps the words for next time', async () => {
    await mount();
    await open();
    await set('[data-pm-job-text]', 'half a thou');
    await act(async () => {
      q('[data-pm-job-text]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(form()).toBeNull();
    await open();
    expect(text()).toBe('half a thou');
  });

  it('Ctrl+Enter starts it, once', async () => {
    await mount();
    await open();
    await set('[data-pm-job-text]', 'go');
    await act(async () => {
      for (let i = 0; i < 2; i++) {
        q('[data-pm-job-text]').dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true })
        );
      }
    });
    await settle();
    expect(pm.create).toHaveBeenCalledTimes(1);
  });

  it('a folder that is not a project can be picked', async () => {
    pickFolder.mockResolvedValue('/elsewhere');
    await mount();
    await open();
    await set('[data-pm-job-text]', 'go');
    await click('[data-pm-job-browse]');
    expect(q<HTMLSelectElement>('[data-pm-job-folder]').value).toBe('/elsewhere');
    await click('[data-pm-job-start]');
    expect(pm.create).toHaveBeenCalledWith(expect.objectContaining({ folder: '/elsewhere' }));
  });

  it('a project picked by hand is that project, however the picker spelled it', async () => {
    pickFolder.mockResolvedValue('/WEB/');
    await mount('z');
    await open();
    await click('[data-pm-job-browse]');
    const spelledTheSame = pathKey('/WEB/') === pathKey('/web');
    expect(q<HTMLSelectElement>('[data-pm-job-folder]').value).toBe(spelledTheSame ? '/web' : '/WEB/');
  });

  it('names the projects once each, and a loose session\'s own folder', () => {
    expect(jobFolders(PROJECTS, '/app', '/loose', undefined, '/loose').map((f) => f.name)).toEqual(['APP', 'WEB', 'loose']);
  });
});

describe('where a new PM session works (issue 2193)', () => {
  const folder = (): string => q<HTMLSelectElement>('[data-pm-job-folder]').value;
  const start = (): HTMLButtonElement => q<HTMLButtonElement>('[data-pm-job-start]');

  it('the project clicked in the list, whatever session is in front, and the session is made there', async () => {
    await mount('a', { clicked: () => ({ project: 'app' }) });
    await open();
    expect(folder()).toBe('/app');
    await click('[data-pm-job-start]');
    expect(pm.create).toHaveBeenCalledWith(expect.objectContaining({ folder: '/app' }));
  });

  it('a draft from another project keeps its words and choices, not its project', async () => {
    let clicked = 'app';
    await mount('a', { clicked: () => ({ project: clicked }) });
    await open();
    await set('[data-pm-job-text]', 'half a thought');
    await set('[data-pm-job-at-once]', '2');
    await click('[data-pm-job-cancel]');
    clicked = 'web';
    await open();
    expect([folder(), text()]).toEqual(['/web', 'half a thought']);
    expect(q<HTMLInputElement>('[data-pm-job-at-once]').value).toBe('2');
  });

  it('nothing points at one of several: none is picked, it says so, and Start waits for one', async () => {
    await mount(null);
    await open();
    expect(folder()).toBe('');
    expect(q<HTMLSelectElement>('[data-pm-job-folder]').selectedOptions[0].textContent).toBe('Pick a project or a folder');
    expect(start().disabled).toBe(true);
    expect(q('[data-pm-job-status]').textContent).toBe('Pick a project or a folder to work in.');
    await set('[data-pm-job-folder]', '/app');
    expect(start().disabled).toBe(false);
  });

  it('a session in no project is its own folder, with several projects open and with one', async () => {
    await mount('z');
    await open();
    expect(folder()).toBe('/loose');
    expect([...q<HTMLSelectElement>('[data-pm-job-folder]').options].map((o) => o.value)).toEqual(['/app', '/web', '/loose']);
    await click('[data-pm-job-cancel]');
    await mountAgain(() => ({ session: 'z' }), [PROJECTS[0]]);
    await open();
    expect(folder()).toBe('/loose');
  });

  it('a project picked by hand is not changed by a click behind the open form', async () => {
    let clicked = 'web';
    await mount('a', { clicked: () => ({ project: clicked }) });
    await open();
    await set('[data-pm-job-folder]', '/app');
    clicked = 'web';
    await mountAgain(() => ({ project: clicked }));
    await set('[data-pm-job-text]', 'go');
    expect(folder()).toBe('/app');
  });

  it('+ PM on a project is for that project, said and not asked, with a draft shown in it', async () => {
    saveJobDraft({ ...emptyDraft(), text: 'my draft' });
    await mount('a', { clicked: () => ({ project: 'web' }) });
    await openOn('app');
    expect(q('[data-pm-job-only]').textContent).toBe('APP');
    expect(q('[data-pm-job-path]').textContent).toBe('/app');
    expect(document.querySelector('[data-pm-job-folder]')).toBeNull();
    expect(document.querySelector('[data-pm-job-browse]')).toBeNull();
    expect(text()).toBe('my draft');
    await click('[data-pm-job-start]');
    expect(pm.create).toHaveBeenCalledWith(expect.objectContaining({ folder: '/app', text: 'my draft' }));
  });

  it('+ PM on a project that is closed meanwhile still names the session after it', async () => {
    await mount();
    await openOn('app');
    await mountAgain(() => null, [PROJECTS[1]]);
    expect(q('[data-pm-job-only]').textContent).toBe('APP');
    await click('[data-pm-job-start]');
    expect(pm.create).toHaveBeenCalledWith(expect.objectContaining({ folder: '/app', title: 'APP PM' }));
  });
});

describe('a job a new session never began (issue 2193)', () => {
  const folder = (): string => q<HTMLSelectElement>('[data-pm-job-folder]').value;
  const forWeb = (): void => saveJobDraft({ ...emptyDraft(), text: 'the web job', folder: '/web', sent: true }, 'gone');

  it('comes back in the top form with its own project, whatever was clicked since', async () => {
    forWeb();
    await mount('a', { clicked: () => ({ project: 'app' }) });
    await open();
    expect([text(), folder()]).toEqual(['the web job', '/web']);
    expect(q('[data-pm-job-note]').textContent).toContain('never began');
    await click('[data-pm-job-start]');
    expect(pm.create).toHaveBeenCalledWith(expect.objectContaining({ text: 'the web job', folder: '/web' }));
    // started: it is owed by the new card now, and by nobody else
    expect(loadJobDraft('gone')).toBeUndefined();
    expect(loadJobDraft('new-card')).toMatchObject({ text: 'the web job', folder: '/web' });
  });

  it('is not taken up by another project’s + PM, and is offered where it belongs after that', async () => {
    forWeb();
    await mount('a');
    await openOn('app');
    expect(text()).toBe(WAIT);
    expect(document.querySelector('[data-pm-job-note]')).toBeNull();
    await click('[data-pm-job-start]');
    expect(pm.create.mock.calls[0][0]).toMatchObject({ text: WAIT, folder: '/app' });
    expect(loadJobDraft('gone')?.text).toBe('the web job');
    await openOn('web');
    expect(text()).toBe('the web job');
    await click('[data-pm-job-start]');
    expect(pm.create.mock.calls[1][0]).toMatchObject({ text: 'the web job', folder: '/web' });
  });

  it('looked at and closed again, it is still that project’s job and no draft for any other', async () => {
    forWeb();
    await mount('a');
    await open();
    await set('[data-pm-job-text]', 'the web job, and more');
    await click('[data-pm-job-cancel]');
    await openOn('app');
    expect(text()).toBe(WAIT);
    await click('[data-pm-job-cancel]');
    await open();
    expect([text(), folder()]).toEqual(['the web job, and more', '/web']);
  });

  it('emptied, it is given up: what is typed next is an ordinary draft', async () => {
    forWeb();
    await mount('a');
    await open();
    await set('[data-pm-job-text]', '');
    expect(document.querySelector('[data-pm-job-note]')).toBeNull();
    await set('[data-pm-job-text]', 'something else');
    await click('[data-pm-job-cancel]');
    expect(loadJobDraft('gone')).toBeUndefined();
    expect(loadJobDraft()).toEqual({ ...emptyDraft(), text: 'something else' });
  });

  it('that begins after all while the form offers it, is not owed any more', async () => {
    forWeb();
    await mount('a');
    await open();
    await act(async () => push(running('gone')));
    expect(document.querySelector('[data-pm-job-note]')).toBeNull();
    await set('[data-pm-job-text]', 'another one');
    await click('[data-pm-job-cancel]');
    expect(loadJobDraft('gone')).toBeUndefined();
    expect(loadJobDraft()).toEqual({ ...emptyDraft(), text: 'another one' });
  });

  it('for a folder in a worktree of the project, it is that project’s', async () => {
    saveJobDraft({ ...emptyDraft(), text: 'in a worktree', folder: '/web/wt', sent: true }, 'gone');
    const web = { ...PROJECTS[1], worktrees: [{ path: '/web/wt', primary: false, branch: 'x', head: 'a', detached: false }] };
    await mount('a', { projects: [PROJECTS[0], web] });
    await openOn('web');
    expect(text()).toBe('in a worktree');
    expect(q('[data-pm-job-path]').textContent).toBe('/web/wt');
  });
});

describe('the text a new job starts with (issue 2193)', () => {
  it('can be started as it is, is selected so that typing replaces it, and names the session after the project', async () => {
    await mount();
    await open();
    const box = q<HTMLTextAreaElement>('[data-pm-job-text]');
    expect(text()).toBe(WAIT);
    expect([box.selectionStart, box.selectionEnd]).toEqual([0, WAIT.length]);
    expect(q<HTMLButtonElement>('[data-pm-job-start]').disabled).toBe(false);
    await click('[data-pm-job-start]');
    expect(pm.create).toHaveBeenCalledWith(expect.objectContaining({ folder: '/web', text: WAIT, title: 'WEB PM' }));
  });

  it('left alone it is no draft, also with a choice made beside it', async () => {
    await mount();
    await open();
    await set('[data-pm-job-at-once]', '2');
    await click('[data-pm-job-cancel]');
    expect(loadJobDraft()).toBeUndefined();
  });

  it('changed, it is the user’s: kept, and a job of their own names the session as ever', async () => {
    await mount();
    await open();
    await set('[data-pm-job-text]', `${WAIT} Be brief.`);
    await click('[data-pm-job-cancel]');
    await open();
    expect(text()).toBe(`${WAIT} Be brief.`);
    await set('[data-pm-job-text]', 'Tickets 12 to 14');
    await click('[data-pm-job-start]');
    expect(pm.create.mock.calls[0][0]).not.toHaveProperty('title');
  });

  it('with tickets added under it, the session is still named after the project', async () => {
    await mount();
    await open();
    await set('[data-pm-job-text]', `${WAIT}\nTickets 12, 13 and 14`);
    await click('[data-pm-job-start]');
    expect(pm.create).toHaveBeenCalledWith(expect.objectContaining({ title: 'WEB PM', text: `${WAIT}\nTickets 12, 13 and 14` }));
  });

  it('the words over the box are true for it too', async () => {
    await mount();
    await open();
    expect(form()!.textContent).toContain('If the job only says to wait, it waits for your first message.');
  });

  it('cleared, the box stays empty and Start waits; the next form has the text again', async () => {
    await mount();
    await open();
    await set('[data-pm-job-text]', '');
    await set('[data-pm-job-at-once]', '3');
    expect(text()).toBe('');
    expect(q<HTMLButtonElement>('[data-pm-job-start]').disabled).toBe(true);
    await click('[data-pm-job-cancel]');
    await open();
    expect(text()).toBe(WAIT);
  });

  it('a session that never began with it does not come back as something the user wrote', async () => {
    saveJobDraft({ ...emptyDraft(), text: WAIT, sent: true }, 'gone');
    await mount();
    await open();
    expect(text()).toBe(WAIT);
    expect(document.querySelector('[data-pm-job-note]')).toBeNull();
    expect(loadJobDraft()).toBeUndefined();
  });

  it('is not put into the form of a session that is already there', async () => {
    await mount();
    await open('a');
    expect(text()).toBe('');
  });
});

describe('a session\'s own form', () => {
  it('has no project to choose, and starts the job in that session', async () => {
    await mount();
    await open('a');
    expect(form()!.getAttribute('aria-label')).toBe('Make “Alpha” a PM session');
    expect(document.querySelector('[data-pm-job-folder]')).toBeNull();
    await set('[data-pm-job-text]', 'go');
    await click('[data-pm-job-start]');
    expect(pm.startJob).toHaveBeenCalledWith('a', { text: 'go', templateId: 'code', atOnce: 7 });
    expect(pm.create).not.toHaveBeenCalled();
    expect(form()).toBeNull();
    expect(loadJobDraft('a')).toBeUndefined();
  });

  it('says at once that a session that is not running must be resumed first', async () => {
    await mount();
    await open('z');
    expect(q('[data-pm-job-asleep]').textContent).toContain('Resume it first');
  });

  it('is drawn in the popped-out window the menu was in, and goes with it', async () => {
    await mount();
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    const view = frame.contentWindow!;
    await act(async () => pmMenuItems(SESSIONS[0], (k) => k, view)[0].run());
    await settle();
    expect(form()).toBeNull();
    expect(view.document.querySelector('[data-testid="pm-job-dialog"]')).not.toBeNull();
    await act(async () => {
      view.dispatchEvent(new Event('pagehide'));
    });
    expect(view.document.querySelector('[data-testid="pm-job-dialog"]')).toBeNull();
  });
});

describe('turning the role off', () => {
  const off = async (): Promise<void> => {
    await act(async () => pmMenuItems(SESSIONS[0], (k) => k).find((i) => i.id === 'pm-off')!.run());
    await settle();
  };

  it('asks main, and says why when main will not', async () => {
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    pm.all.mockResolvedValue([{ cardId: 'a', past: [] }]);
    await mount();
    await off();
    expect(pm.setRole).toHaveBeenCalledWith('a', false);
    expect(alert).not.toHaveBeenCalled();
    pm.setRole.mockResolvedValue({ ok: false, reason: 'job-running', message: 'x' });
    await off();
    expect(alert).toHaveBeenLastCalledWith(expect.stringContaining('can be turned off once every item has ended'));
    pm.setRole.mockRejectedValue(new Error('gone'));
    await off();
    expect(alert).toHaveBeenLastCalledWith(expect.stringContaining('may still be on'));
  });
});

describe('Resume in the menu (issue 2172)', () => {
  const paused = { id: 'j', text: 'x', state: 'paused' } as unknown as PmRecord['job'];
  const resume = async (): Promise<void> => {
    await act(async () => pmMenuItems(SESSIONS[0], (k) => k).find((i) => i.id === 'pm-resume')!.run());
    await settle();
  };

  it('asks main what the board’s button asks, once, and says why when main will not', async () => {
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    pm.all.mockResolvedValue([{ cardId: 'a', past: [], job: paused }]);
    pm.control.mockResolvedValue({ ok: true });
    await mount();
    await resume();
    expect(pm.control.mock.calls).toEqual([['a', 'resume']]);
    expect(alert).not.toHaveBeenCalled();
    pm.control.mockResolvedValue({ ok: false, reason: 'job-finished', message: 'x' });
    await resume();
    expect(alert).toHaveBeenLastCalledWith('This job has finished.');
    pm.control.mockResolvedValue({ ok: false, reason: 'not-running', message: 'x' });
    await resume();
    expect(alert).toHaveBeenLastCalledWith(expect.stringContaining('is not running'));
    for (const [reason, words] of [
      ['folder-gone', 'The folder of its PM session is not there any more'],
      ['not-opened', 'could not be opened'],
      ['paused-again', 'paused again'],
    ] as const) {
      pm.control.mockResolvedValue({ ok: false, reason, message: 'x' });
      await resume();
      expect(alert).toHaveBeenLastCalledWith(expect.stringContaining('still paused'));
      expect(alert).toHaveBeenLastCalledWith(expect.stringContaining(words));
    }
    pm.control.mockRejectedValue(new Error('gone'));
    await resume();
    expect(alert).toHaveBeenLastCalledWith(expect.stringContaining('may still be paused'));
  });
});

describe('the start command (issue 2145)', () => {
  const rulesFile = (text: string): PmRulesFile => {
    const { rules, problems, lock } = readRules(text);
    return { projectId: 'p1', projectName: 'App', path: '/r/.switchboard/pm-rules.md', exists: true, text, rules, problems, ...(lock ? { lock } : {}) };
  };
  const command = (): HTMLInputElement => q('[data-pm-job-command]');
  const RULES = '- Start command: /start-ticket {item}\n- The start command makes its own branch and worktree: yes\n- Stage template: Simple\n';

  it('comes from the rules of the project chosen, takes its stages, and decides about the merge', async () => {
    pm.rulesFor.mockImplementation((folder) => Promise.resolve(folder === '/web' ? rulesFile(RULES) : null));
    await mount();
    await open();
    expect(command().value).toBe('/start-ticket {item}');
    expect(q('[data-pm-job-command-from]').textContent).toContain('From this project’s rules');
    expect(q('[data-pm-job-command-from]').textContent).toContain('Switchboard makes none, and never removes the ones the command made');
    expect(q('[data-pm-job-stages]').textContent).toBe('Queued → Working → Done');
    await click('[data-pm-job-more]');
    const merge = q<HTMLSelectElement>(choice('merge'));
    expect(merge.disabled).toBe(true);
    expect(merge.selectedOptions[0].textContent).toBe('Let the start command decide');
    // the same words as in Settings: a cancelled item goes by this one too
    expect(q(choice('failed')).closest('label')!.textContent).toContain('When an item Fails or is Cancelled');
    // another project, with no rules
    await set('[data-pm-job-folder]', '/app');
    await settle();
    expect(command().value).toBe('');
    expect(command().placeholder).toContain('follow the worker brief');
    expect(merge.disabled).toBe(false);
  });

  it('Start pressed before the rules were read waits for them, for the stages too', async () => {
    let answer: (f: PmRulesFile) => void = () => {};
    pm.rulesFor.mockReturnValue(new Promise((r) => (answer = r)));
    await mount();
    await open();
    await set('[data-pm-job-text]', 'go');
    await click('[data-pm-job-start]');
    expect(pm.create).not.toHaveBeenCalled();
    await act(async () => answer(rulesFile(RULES)));
    await settle();
    expect(pm.create).toHaveBeenCalledWith(
      expect.objectContaining({ startCommand: '/start-ticket {item}', ownBranch: true, templateId: 'simple' })
    );
  });

  it('typed here is for this job; the project’s own is sent as it was shown', async () => {
    pm.rulesFor.mockResolvedValue(rulesFile(RULES));
    await mount();
    await open();
    await set('[data-pm-job-text]', 'go');
    await click('[data-pm-job-start]');
    expect(pm.create.mock.calls[0][0]).toMatchObject({ startCommand: '/start-ticket {item}', ownBranch: true });
    await open();
    await set('[data-pm-job-text]', 'go');
    await set('[data-pm-job-command]', '/other {item}');
    expect(q('[data-pm-job-command-from]').textContent).toContain('For this job only');
    await click('[data-pm-job-start]');
    expect(pm.create).toHaveBeenLastCalledWith(expect.objectContaining({ startCommand: '/other {item}' }));
  });

  it('the finish and wrap-up commands are folded away with the other choices, and can be this job’s own', async () => {
    pm.rulesFor.mockResolvedValue(rulesFile('- Finish command: /finish {item}\n- Wrap-up command: /wrap-up\n'));
    const ending = (f: string): HTMLInputElement => q<HTMLInputElement>(`[data-pm-job-ending="${f}"]`);
    await mount();
    await open();
    await set('[data-pm-job-text]', 'go');
    expect(document.querySelector('[data-pm-job-ending]')).toBeNull();
    await click('[data-pm-job-more]');
    expect(ending('finishCommand').value).toBe('/finish {item}');
    expect(ending('finishCommand').closest('label')!.textContent).toContain('before anything is closed');
    await set('[data-pm-job-ending="wrapUpCommand"]', '/wrap-up {item}');
    expect(form()!.textContent).toContain('it can’t have {item} in it');
    expect(q<HTMLButtonElement>('[data-pm-job-start]').disabled).toBe(true);
    await set('[data-pm-job-ending="wrapUpCommand"]', '');
    expect(ending('wrapUpCommand').closest('label')!.textContent).toContain('Off for this job.');
    await click('[data-pm-job-start]');
    expect(pm.create.mock.calls[0][0]).toMatchObject({ finishCommand: '/finish {item}', wrapUpCommand: '' });
  });

  // issue 2248
  it('starts from what the project chose, from Settings where it chose nothing, and sends what it showed', async () => {
    pm.rulesFor.mockImplementation((folder) =>
      Promise.resolve(folder === '/web' ? rulesFile('- Stage template: General\n- Merge: open the PR and wait\n- Rounds of fixes: 2\n') : null)
    );
    await mount();
    await open();
    await set('[data-pm-job-text]', 'go');
    expect(q<HTMLSelectElement>('[data-pm-job-template]').value).toBe('general');
    // not only behind the fold
    expect(q('[data-pm-job-project-chose]').textContent).toBe(
      'From the project rules: Open the PR and wait for me · 2 rounds of fixes at most'
    );
    await click('[data-pm-job-more]');
    expect(document.querySelector('[data-pm-job-project-chose]')).toBeNull();
    const first = (name: string): string | null => q<HTMLSelectElement>(choice(name)).selectedOptions[0].textContent;
    expect(first('merge')).toBe('Project rules: Open the PR and wait for me');
    // the project chose the rounds only
    expect(first('qa')).toBe('Settings: A separate reviewer');
    expect(q('[data-pm-job-rounds-from]').textContent).toBe('2 rounds of fixes at most, from the project rules.');
    expect(first('done')).toBe('Settings: Close, remove worktree');
    // another project, which says nothing
    await set('[data-pm-job-folder]', '/app');
    await settle();
    expect(q<HTMLSelectElement>('[data-pm-job-template]').value).toBe('code');
    expect(first('merge')).toBe('Settings: Merge on green CI');
    expect(first('qa')).toBe('Settings: A separate reviewer');
    await set('[data-pm-job-folder]', '/web');
    await settle();
    await click('[data-pm-job-start]');
    expect(pm.create.mock.calls[0][0]).toMatchObject({
      templateId: 'general',
      overrides: { mergePolicy: 'open-pr', qa: { mode: 'reviewer', maxRounds: 2 } },
    });
  });

  it('a file that cannot be used: work waits for the user, and Start before it was read shows why first', async () => {
    let answer: (f: PmRulesFile) => void = () => {};
    pm.rulesFor.mockReturnValue(new Promise((r) => (answer = r)));
    await mount();
    await open();
    await set('[data-pm-job-text]', 'go');
    await click('[data-pm-job-start]');
    await act(async () => answer(rulesFile('<<<<<<< HEAD\n- Merge: open the PR and wait\n=======\n>>>>>>> x\n')));
    await settle();
    expect(pm.create).not.toHaveBeenCalled();
    expect(q('[data-pm-job-rules-problem]').textContent).toContain('unfinished merge');
    expect(q('[data-pm-job-project-chose]').textContent).toContain('Open the PR and wait for me');
    await click('[data-pm-job-start]');
    expect(pm.create.mock.calls[0][0]).toMatchObject({ startCommand: '', overrides: { mergePolicy: 'open-pr' } });
  });

  it('says so when the project names a template that is not in Settings', async () => {
    pm.rulesFor.mockResolvedValue(rulesFile('- Stage template: Ours\n'));
    await mount();
    await open();
    expect(q('[data-pm-job-no-template]').textContent).toBe('The project rules name “Ours”, which is not in your Settings.');
    await set('[data-pm-job-template]', 'general');
    expect(document.querySelector('[data-pm-job-no-template]')).toBeNull();
  });

  it('one that is not a command stops the start and says so', async () => {
    await mount();
    await open();
    await set('[data-pm-job-text]', 'go');
    await set('[data-pm-job-command]', 'start-ticket');
    expect(form()!.textContent).toContain('begins with');
    expect(q<HTMLButtonElement>('[data-pm-job-start]').disabled).toBe(true);
  });

  it('says which of the project’s rules are not used', async () => {
    pm.rulesFor.mockResolvedValue(rulesFile('- Start command: start-ticket\n'));
    await mount();
    await open();
    expect(command().value).toBe('');
    expect(q('[data-pm-job-rules-problem]').textContent).toContain('Line 1: Start command has to begin with');
  });
});

it('a model Settings names is written like the ones on the list (issue 2145)', async () => {
  listModels.mockResolvedValue({
    ok: true,
    response: { models: [{ value: 'default', displayName: 'Default' }, { value: 'sonnet', displayName: 'Sonnet' }] },
  });
  await mount();
  await open('a');
  await click('[data-pm-job-more]');
  const first = (name: string): string | null => q<HTMLSelectElement>(choice(name)).options[0].textContent;
  expect(first('worker-model')).toBe('Settings: Opus');
  expect(first('light-model')).toBe('Settings: Sonnet');
});
