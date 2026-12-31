// @vitest-environment jsdom
// Settings > PM sessions (issue 2143). Main is played by the REAL rules
// (`changePmSettings`, `resetPmSettings`, `samePmText`), so what this page
// sends is judged as main judges it. Surviving a relaunch is
// `pm-ipc.test.ts` and `e2e/pm-settings.spec.ts`.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { initI18nForTests } from '../../i18n/test-i18n';
import en from '../../../../shared/i18n/locales/en.json';
import {
  PM_SETTINGS_KEYS,
  PM_TEXT_MAX,
  changePmSettings,
  pmDefaults,
  resetPmSettings,
  samePmText,
  stageSnippet,
  type PmSettings,
  type PmSettingsKey,
  type PmText,
  type PmTextKey,
  type PmTextSave,
} from '../../../../shared/pm';
import type { AiListItem } from '../../../../shared/ais';
import { resetAisStoreForTests } from '../../lib/ais-store';
import { resetModelOffersForTests } from '../../lib/pm-model-offers';
import { PmSessionsSection } from './PmSessionsSection';
import { resetPmDraftsForTests } from './pm/PmTextEditor';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const MODELS = [
  { value: 'default', displayName: 'Default (recommended)', supportedEffortLevels: ['low', 'high', 'max'] },
  { value: 'opus', displayName: 'Opus', supportedEffortLevels: ['low', 'medium', 'high', 'max'] },
  { value: 'sonnet', displayName: 'Sonnet', supportedEffortLevels: ['low', 'medium'] },
  { value: 'haiku', displayName: 'Haiku' },
];

let root: Root | null = null;
let host: HTMLElement;
/** what main holds */
let held: PmSettings;
let files: Record<PmTextKey, PmText>;
let cards: Array<{ providerId?: string; liveId?: string }>;
let confirmed: string[];
let sayYes: boolean;
/** set to a list: main answers nothing until `answerNext` is called */
let waiting: Array<() => void> | null;
let told: ((s: PmSettings) => void) | null;
const answerNext = async (): Promise<void> => {
  await act(async () => waiting!.shift()!());
};
const setSettings = vi.fn();
const listModels = vi.fn();
const openText = vi.fn();

const file = (key: PmTextKey, text: string, more: Partial<PmText> = {}): PmText => ({
  key,
  path: `/data/pm-sessions/${key}.md`,
  text,
  builtIn: text === `# Built in ${key}`,
  ...more,
});
function writeText(key: PmTextKey, text: string, seen?: string): PmTextSave {
  if (seen !== undefined && !samePmText(files[key].text, seen)) return { saved: false, changed: true, text: files[key] };
  files[key] = file(key, text);
  return { saved: true, text: files[key] };
}

async function mount(shown = true): Promise<void> {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await show(shown);
}
const show = async (shown: boolean): Promise<void> => {
  await act(async () => root!.render(<PmSessionsSection shown={shown} />));
};
const unmount = async (): Promise<void> => {
  await act(async () => root!.unmount());
  root = null;
};

const $ = <T extends HTMLElement = HTMLElement>(sel: string, within: ParentNode = host): T => {
  const el = within.querySelector<T>(sel);
  if (!el) throw new Error(`nothing matches ${sel}`);
  return el;
};
const item = (key: string): HTMLElement => $(`[data-settings-item="pm-${key}"]`);
const resetOf = (key: string): HTMLButtonElement => $(`[data-pm-reset="${key}"] button`);
const field = <T extends HTMLElement = HTMLInputElement>(name: string): T => $<T>(`[data-settings-field="${name}"]`);
const option = (choice: string, value: string): HTMLInputElement =>
  $(`[data-pm-choice="${choice}"] [data-pm-option="${value}"]`);
const button = (within: HTMLElement, words: string): HTMLButtonElement => {
  const b = Array.from(within.querySelectorAll('button')).find((x) => x.textContent === words);
  if (!b) throw new Error(`no button "${words}"`);
  return b;
};
const click = async (el: HTMLElement): Promise<void> => {
  await act(async () => el.click());
};
async function type(el: HTMLElement, text: string): Promise<void> {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, text);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}
const leave = async (el: HTMLElement): Promise<void> => {
  await act(async () => {
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
};

beforeAll(async () => {
  await initI18nForTests();
});

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  resetModelOffersForTests();
  resetPmDraftsForTests();
  held = pmDefaults();
  files = {
    playbook: file('playbook', '# Built in playbook'),
    workerBrief: file('workerBrief', '# Built in workerBrief'),
  };
  cards = [{ providerId: 'codex', liveId: 'x' }, { providerId: 'claude-code' }, { providerId: 'claude-code', liveId: 'c1' }];
  confirmed = [];
  sayYes = true;
  waiting = null;
  told = null;
  setSettings.mockReset().mockImplementation((patch: unknown) => {
    // as main does it: changed at once, pushed, and only then answered
    const next = changePmSettings(held, patch);
    held = next.settings;
    const answer = (): typeof next => {
      told?.(next.settings);
      return next;
    };
    if (!waiting) return Promise.resolve(answer());
    const line = waiting;
    return new Promise((done) => line.push(() => done(answer())));
  });
  listModels.mockReset().mockResolvedValue({ ok: true, response: { models: MODELS } });
  openText.mockReset().mockResolvedValue('opened');
  vi.stubGlobal('confirm', (words: string) => {
    confirmed.push(words);
    return sayYes;
  });
  (window as unknown as { switchboard: unknown }).switchboard = {
    sessions: { cards: async () => cards, listModels },
    pm: {
      getSettings: async () => held,
      setSettings,
      resetSettings: async (keys?: PmSettingsKey[]) => (held = resetPmSettings(held, keys)),
      onSettingsChanged: (cb: (s: PmSettings) => void) => {
        told = cb;
        return () => (told = null);
      },
      getTexts: async () => [files.playbook, files.workerBrief],
      setText: async (k: PmTextKey, text: string, seen?: string) => writeText(k, text, seen),
      resetText: async (k: PmTextKey, seen?: string) => writeText(k, `# Built in ${k}`, seen),
      openText,
    },
  };
});

afterEach(async () => {
  if (root) await unmount();
  vi.unstubAllGlobals();
});

describe('every setting is on the page, stored by itself, and has its own reset', () => {
  /** one change per setting, made the way a person makes it */
  const CHANGES: Array<[PmSettingsKey, () => Promise<void>, unknown]> = [
    ['atOnce', async () => { await type(field('atOnce'), '9'); await leave(field('atOnce')); }, 9],
    ['pm', () => type(field('pm.model'), 'haiku'), { model: 'haiku', effort: '' }],
    ['worker', () => type(field('worker.effort'), 'max'), { model: 'opus', effort: 'max' }],
    ['light', () => type(field('light.effort'), 'low'), { model: 'sonnet', effort: 'low' }],
    ['workerMode', () => click(option('workerMode', 'plan')), 'plan'],
    ['slowDown', () => click(field('slowDown.on')), { on: false, percent: 90 }],
    ['sleepFinished', () => click(field('sleepFinished')), false],
    ['qa', () => click(option('qa.mode', 'self')), { mode: 'self', maxRounds: 3 }],
    ['mergePolicy', () => click(option('mergePolicy', 'open-pr')), 'open-pr'],
    ['whenDone', () => click(option('whenDone', 'keep')), 'keep'],
    ['whenFailed', () => click(option('whenFailed', 'close-keep')), 'close-keep'],
    ['boardLayout', () => click(option('boardLayout', 'columns')), 'columns'],
    ['stageTemplates', () => click($('[data-pm-template="simple"] [data-pm-template-delete]')), pmDefaults().stageTemplates.slice(0, 2)],
    ['defaultTemplate', () => type(field('defaultTemplate'), 'general'), 'general'],
  ];

  it('no setting is missing from the list above', () => {
    expect(CHANGES.map(([k]) => k).sort()).toEqual([...PM_SETTINGS_KEYS].sort());
  });

  it.each(CHANGES)('%s', async (key, change, want) => {
    await mount();
    expect(resetOf(key).disabled).toBe(true);
    await change();
    expect(held).toEqual({ ...pmDefaults(), [key]: want });
    // one key per control: nothing else is sent along
    expect(Object.keys(setSettings.mock.calls[0][0] as object)).toEqual([key]);
    expect(resetOf(key).disabled).toBe(false);
    expect(resetOf(key).getAttribute('aria-label')).toContain($('span', item(key)).textContent);
    await click(resetOf(key));
    expect(held).toEqual(pmDefaults());
    expect(resetOf(key).disabled).toBe(true);
  });

  // issue 2248
  it('the default template is marked in the list, and another takes its place when it is deleted', async () => {
    const marked = (): (string | undefined)[] =>
      [...host.querySelectorAll<HTMLElement>('[data-pm-template-default]')].map((el) => el.closest<HTMLElement>('[data-pm-template]')?.dataset.pmTemplate);
    await mount();
    expect(marked()).toEqual(['code']);
    await type(field('defaultTemplate'), 'general');
    expect(marked()).toEqual(['general']);
    await click($('[data-pm-template="general"] [data-pm-template-delete]'));
    expect(marked()).toEqual(['code']);
    expect(field('defaultTemplate').value).toBe('code');
  });

  it('shows what main holds when it is opened', async () => {
    held = { ...pmDefaults(), atOnce: 3, mergePolicy: 'leave-branch', slowDown: { on: true, percent: 75 } };
    await mount();
    expect(field('atOnce').value).toBe('3');
    expect(option('mergePolicy', 'leave-branch').checked).toBe(true);
    expect(field('slowDown.percent').value).toBe('75');
  });

  it('is read only once the tab is showing, and again each time it is', async () => {
    await mount(false);
    expect($('[data-pm-settings]').dataset.pmSettings).toBe('loading');
    expect(field('atOnce').disabled).toBe(true);
    await show(true);
    expect(field('atOnce').value).toBe('5');
    await show(false);
    held = { ...held, atOnce: 8 };
    await show(true);
    expect(field('atOnce').value).toBe('8');
  });
});

describe('a value that is not taken', () => {
  it('refused: the old one is back and it says so beside the control', async () => {
    await mount();
    await type(field('atOnce'), '');
    await leave(field('atOnce'));
    expect(held.atOnce).toBe(5);
    expect(field('atOnce').value).toBe('5');
    expect($('[data-pm-not-saved="atOnce"]', item('atOnce')).textContent).toBe(en.pmSettings.notSaved.refused);
    // and gone once one is taken
    await type(field('atOnce'), '6');
    await leave(field('atOnce'));
    expect(host.querySelector('[data-pm-not-saved]')).toBeNull();
  });

  it('outside the limits: it says what it was set to', async () => {
    await mount();
    await type(field('atOnce'), '50');
    await leave(field('atOnce'));
    expect(field('atOnce').value).toBe('20');
    expect($('[data-pm-limited="atOnce"]').textContent).toBe('It has to be from 1 to 20, so it is now 20.');
    // the same limit again changes nothing in main, and still says so
    await type(field('atOnce'), '99');
    await leave(field('atOnce'));
    expect(field('atOnce').value).toBe('20');
    expect(host.querySelector('[data-pm-limited="atOnce"]')).not.toBeNull();
  });

  it('what a limit did is not said about another number', async () => {
    await mount();
    await type(field('atOnce'), '50');
    await leave(field('atOnce'));
    await click(resetOf('atOnce'));
    expect(field('atOnce').value).toBe('5');
    expect(host.querySelector('[data-pm-limited]')).toBeNull();
  });

  it('a call that fails keeps the old one and says so', async () => {
    setSettings.mockRejectedValue(new Error('no'));
    await mount();
    await click(option('mergePolicy', 'open-pr'));
    expect(option('mergePolicy', 'merge-on-green').checked).toBe(true);
    expect($('[data-pm-not-saved="mergePolicy"]').textContent).toBe(en.pmSettings.notSaved.failed);
  });

  it('a number left in its box when Settings closes is stored', async () => {
    await mount();
    await type(field('qa.maxRounds'), '7');
    await unmount();
    expect(held.qa).toEqual({ mode: 'reviewer', maxRounds: 7 });
  });

  it('settings that cannot be read at all leave the page up and say so', async () => {
    (window as unknown as { switchboard: unknown }).switchboard = {};
    await mount();
    expect(host.querySelector('[data-pm-unreadable]')).not.toBeNull();
    expect(field('atOnce').disabled).toBe(true);
  });
});

// Main answers in a millisecond or two, so a second change usually comes after
// the first answer. When it is busy it does not, and nothing may be lost then.
describe('main is slow to answer', () => {
  it('a number, then a click beside it: both are kept', async () => {
    await mount();
    waiting = [];
    await type(field('qa.maxRounds'), '7');
    await leave(field('qa.maxRounds'));
    await click(option('qa.mode', 'self'));
    expect(option('qa.mode', 'self').checked).toBe(true);
    await answerNext();
    await answerNext();
    expect(held.qa).toEqual({ mode: 'self', maxRounds: 7 });
    expect(field('qa.maxRounds').value).toBe('7');

    await type(field('slowDown.percent'), '60');
    await leave(field('slowDown.percent'));
    await click(field('slowDown.on'));
    await answerNext();
    await answerNext();
    expect(held.slowDown).toEqual({ on: false, percent: 60 });
  });

  it('a number typed on while the last one is being stored is not put back', async () => {
    await mount();
    waiting = [];
    await type(field('atOnce'), '7');
    await leave(field('atOnce'));
    await type(field('atOnce'), '8');
    await answerNext();
    expect(field('atOnce').value).toBe('8');
    await leave(field('atOnce'));
    await answerNext();
    expect(held.atOnce).toBe(8);
    expect(field('atOnce').value).toBe('8');
  });

  it('a stage typed on, and one moved there and back, end as they are on screen', async () => {
    await mount();
    waiting = [];
    const box = (i: number): HTMLInputElement =>
      $(`[data-pm-template="simple"] [data-pm-stage="${i}"] [data-pm-stage-box]`);
    await type(box(1), 'Build');
    await leave(box(1));
    await type(box(1), 'Building');
    await answerNext();
    expect(box(1).value).toBe('Building');
    await leave(box(1));
    await answerNext();
    expect(held.stageTemplates[2].stages).toEqual(['Queued', 'Building', 'Done']);

    await click($('[data-pm-template="simple"] [data-pm-stage="0"] [data-pm-stage-down]'));
    await click($('[data-pm-template="simple"] [data-pm-stage="1"] [data-pm-stage-up]'));
    await answerNext();
    await answerNext();
    expect(box(0).value).toBe('Queued');
    expect(held.stageTemplates[2].stages).toEqual(['Queued', 'Building', 'Done']);
  });

  it('three changes to the list, the third between two answers', async () => {
    await mount();
    waiting = [];
    await click($('[data-pm-template="code"] [data-pm-template-delete]'));
    await click(button(item('stageTemplates'), en.pmSettings.templates.add));
    await answerNext();
    await click($('[data-pm-template="general"] [data-pm-template-delete]'));
    await answerNext();
    await answerNext();
    expect(held.stageTemplates.map((x) => x.name)).toEqual(['Simple', 'New template']);
  });

  it('text typed on while it is being saved stays, still unsaved', async () => {
    await mount();
    const text = $<HTMLTextAreaElement>('[data-pm-text="playbook"]');
    let done = (): void => {};
    const pm = (window as unknown as { switchboard: { pm: { setText: unknown } } }).switchboard.pm;
    pm.setText = (k: PmTextKey, words: string, seen?: string) =>
      new Promise((ok) => (done = () => ok(writeText(k, words, seen))));
    await type(text, '# Mine');
    await click(button(item('playbook'), en.pmSettings.text.save));
    await type(text, '# Mine, and more');
    await act(async () => done());
    expect(files.playbook.text).toBe('# Mine');
    expect(text.value).toBe('# Mine, and more');
    expect($('[data-pm-text-state]', item('playbook')).dataset.pmTextState).toBe('unsaved');
    expect(host.querySelector('[data-pm-text-clash]')).toBeNull();
  });
});

describe('models and efforts', () => {
  const options = (name: string): string[] =>
    Array.from(field<HTMLSelectElement>(name).options).map((o) => o.value);

  it('come from a running Claude session, each model with its own efforts', async () => {
    await mount();
    expect(listModels.mock.calls).toEqual([['c1']]);
    expect(options('pm.model')).toEqual(['', 'default', 'opus', 'sonnet', 'haiku']);
    expect(options('pm.effort')).toEqual(['', 'low', 'medium', 'high', 'max']);
    expect(options('light.effort')).toEqual(['', 'low', 'medium']);
    // an effort the new model has is kept; one it lacks goes back to its own
    await type(field('worker.model'), 'default');
    expect(held.worker).toEqual({ model: 'default', effort: 'high' });
    await type(field('worker.model'), 'sonnet');
    expect(held.worker).toEqual({ model: 'sonnet', effort: '' });
    await type(field('worker.model'), 'haiku');
    expect(field<HTMLSelectElement>('worker.effort').disabled).toBe(true);
  });

  it('with no Claude session running it says so, still shows what is set, and can look again', async () => {
    cards = [];
    await mount();
    expect($('[data-pm-no-models]').dataset.pmNoModels).toBe('none');
    expect(field<HTMLSelectElement>('pm.model').value).toBe('opus');
    expect(field<HTMLSelectElement>('pm.effort').value).toBe('high');
    cards = [{ providerId: 'claude-code', liveId: 'c2' }];
    await click(button($('[data-pm-no-models]'), en.pmSettings.models.again));
    expect(host.querySelector('[data-pm-no-models]')).toBeNull();
    expect(options('pm.model')).toContain('sonnet');
  });

  it('a session that will not answer is passed over for the next one', async () => {
    cards = [{ providerId: 'claude-code', liveId: 'c1' }, { providerId: 'claude-code', liveId: 'c2' }];
    listModels.mockResolvedValueOnce({ ok: false, reason: 'not-stream' });
    await mount();
    expect(listModels.mock.calls).toEqual([['c1'], ['c2']]);
    expect(options('pm.model')).toContain('sonnet');
  });

  it('a set model that is not on the list is shown, and said not to be on it', async () => {
    held = { ...pmDefaults(), pm: { model: 'opus-9', effort: 'high' } };
    await mount();
    expect(field<HTMLSelectElement>('pm.model').value).toBe('opus-9');
    expect($('[data-pm-unlisted="pm"]').textContent).toContain('opus-9');
    expect(host.querySelector('[data-pm-unlisted="worker"]')).toBeNull();
  });
});

// Issue 2344
describe('the AI of worker sessions', () => {
  const ai = (id: string, more: Partial<AiListItem> = {}): AiListItem =>
    ({ kind: 'provider', entry: { id, name: { 'claude-code': 'Claude Code', codex: 'Codex' }[id] ?? id }, providerId: id, registered: true, ...more }) as AiListItem;
  const listed = (...others: AiListItem[]): void => resetAisStoreForTests({ items: [ai('claude-code', { pmLimits: true }), ...others], defaultId: 'claude-code' });
  const startOffers = vi.fn(async (): Promise<unknown> => [{ value: 'gpt-x', efforts: ['low', 'ultra'] }]);
  const notes = (key: string): (string | null)[] => [...item(key).querySelectorAll('[data-pm-ai-note]')].map((e) => e.textContent);
  const menu = (key: string): string[] =>
    Array.from(field<HTMLSelectElement>(`${key}.ai`).options).map((o) => `${o.value}${o.disabled ? ' (greyed)' : ''}`);
  beforeEach(() => {
    startOffers.mockClear();
    (window.switchboard as unknown as { ais: unknown }).ais = { startOffers };
  });
  afterEach(() => resetAisStoreForTests());

  it('is no question while Claude is the only one', async () => {
    listed();
    await mount();
    expect(host.querySelector('[data-settings-field="worker.ai"]')).toBeNull();
    expect(startOffers).not.toHaveBeenCalled();
  });

  it('Codex brings its own models and efforts, and Claude its own back', async () => {
    listed(ai('codex', { pmLimits: true }));
    await mount();
    expect(field<HTMLSelectElement>('worker.ai').value).toBe('claude-code');
    // nothing is asked of an AI that nobody chose
    expect(startOffers).not.toHaveBeenCalled();
    // what it means is there before it is picked
    expect(notes('worker')).toEqual([expect.stringMatching(/^Codex asks you before each commit, each push and anything on the internet.*five minutes is a no\.$/)]);
    expect(notes('light')).toEqual([]);
    await type(field('worker.ai'), 'codex');
    expect(held.worker).toEqual({ model: '', effort: '', ai: 'codex' });
    expect(held.light).toEqual(pmDefaults().light);
    expect(startOffers).toHaveBeenCalledWith('codex');
    const values = (name: string): string[] => Array.from(field<HTMLSelectElement>(name).options).map((o) => o.value);
    expect(values('worker.model')).toEqual(['', 'gpt-x']);
    expect(field<HTMLSelectElement>('worker.model').options[0].textContent).toBe("Codex's own default");
    await type(field('worker.model'), 'gpt-x');
    expect(values('worker.effort')).toEqual(['', 'low', 'ultra']);
    await type(field('worker.effort'), 'ultra');
    expect(held.worker).toEqual({ model: 'gpt-x', effort: 'ultra', ai: 'codex' });
    await type(field('worker.ai'), 'claude-code');
    expect(held.worker).toEqual(pmDefaults().worker);
  });

  it('one that cannot be used is greyed, and it says why', async () => {
    listed(
      ai('my-own'),
      ai('codex', { pmLimits: true, detection: { installed: true, login: 'logged-out', probedAt: 1 } }),
      ai('far', { pmLimits: true, detection: { installed: false, login: 'unknown', probedAt: 1 } })
    );
    await mount();
    expect(menu('worker')).toEqual(['claude-code', 'my-own (greyed)', 'codex (greyed)', 'far (greyed)']);
    expect(notes('worker')).toEqual([
      'Switchboard cannot limit what my-own does without asking, so only a PM in full-auto can start it.',
      'Codex is not signed in. Sign in under Settings ▸ AIs.',
      'far is not installed on this computer.',
    ]);
  });

  it('what is set stays on show when that AI is gone, or does not say its models', async () => {
    startOffers.mockResolvedValueOnce(null);
    listed();
    held = { ...pmDefaults(), light: { model: 'gpt-x', effort: '', ai: 'codex' } };
    await mount();
    expect(field<HTMLSelectElement>('light.ai').selectedOptions[0].textContent).toBe('codex (not set up here)');
    expect(field<HTMLSelectElement>('light.model').value).toBe('gpt-x');
    expect($('[data-pm-no-ai-models="light"]').textContent).toBe('codex did not say which models it has. What is set is still shown.');
  });
});

describe('stage templates', () => {
  const row = (id: string): HTMLElement => $(`[data-pm-template="${id}"]`);
  const boxes = (id: string): HTMLInputElement[] =>
    Array.from(row(id).querySelectorAll<HTMLInputElement>('[data-pm-stage-box]'));
  const names = (): string[] => held.stageTemplates.map((x) => x.name);
  const stages = (id: string): string[] | undefined => held.stageTemplates.find((x) => x.id === id)?.stages;

  it('each opens to its stages; renaming the template or a stage is stored on leaving the box', async () => {
    await mount();
    expect($('[data-pm-template-trail]', row('simple')).textContent).toBe('Queued → Working → Done');
    expect($('[data-pm-template-toggle]', row('code')).getAttribute('aria-expanded')).toBe('false');
    await click($('[data-pm-template-toggle]', row('code')));
    expect($('[data-pm-template-toggle]', row('code')).getAttribute('aria-expanded')).toBe('true');
    expect(boxes('code')[0].closest('[hidden]')).toBeNull();
    expect(boxes('general')[0].closest('[hidden]')).not.toBeNull();

    await type(boxes('code')[2], ' Checks ');
    expect(stages('code')).toEqual(['Queued', 'Working', 'QA', 'PR', 'Done']);
    await leave(boxes('code')[2]);
    expect(stages('code')).toEqual(['Queued', 'Working', 'Checks', 'PR', 'Done']);
    expect(boxes('code')[2].value).toBe('Checks');

    const name = $<HTMLInputElement>('[data-pm-template-name]', row('code'));
    await type(name, 'My code');
    await leave(name);
    expect(names()).toEqual(['My code', 'General', 'Simple']);
  });

  it('stages are added before the last one, moved and removed', async () => {
    await mount();
    await click($('[data-pm-stage-add]', row('simple')));
    // nameless: kept here with the reason, and not stored
    expect(boxes('simple').map((b) => b.value)).toEqual(['Queued', 'Working', '', 'Done']);
    expect(document.activeElement).toBe(boxes('simple')[2]);
    expect($('[data-pm-template-problem]', row('simple')).textContent).toBe(en.pmSettings.templates.problem['empty-stage']);
    // the box at fault is the one marked, and the folded line says it is not saved
    expect(boxes('simple').map((b) => b.getAttribute('aria-invalid'))).toEqual([null, null, 'true', null]);
    expect($('[data-pm-template-name]', row('simple')).getAttribute('aria-invalid')).toBeNull();
    expect(row('simple').querySelector('[data-pm-template-toggle] [data-pm-template-unsaved]')).not.toBeNull();
    expect(stages('simple')).toEqual(['Queued', 'Working', 'Done']);
    await type(boxes('simple')[2], 'Proof');
    await leave(boxes('simple')[2]);
    expect(stages('simple')).toEqual(['Queued', 'Working', 'Proof', 'Done']);

    await click($('[data-pm-stage="2"] [data-pm-stage-up]', row('simple')));
    expect(stages('simple')).toEqual(['Queued', 'Proof', 'Working', 'Done']);
    expect(document.activeElement).toBe($('[data-pm-stage="1"] [data-pm-stage-up]', row('simple')));
    await click($('[data-pm-stage="1"] [data-pm-stage-remove]', row('simple')));
    expect(stages('simple')).toEqual(['Queued', 'Working', 'Done']);
  });

  it.each([
    ['', 'no-name'],
    ['general', 'name-taken'],
  ])('a template called "%s" is not stored, says why, holds up no other, and can be undone', async (bad, problem) => {
    await mount();
    const name = $<HTMLInputElement>('[data-pm-template-name]', row('code'));
    await type(name, bad);
    await leave(name);
    expect($('[data-pm-template-problem]', row('code')).dataset.pmTemplateProblem).toBe(problem);
    expect(names()).toEqual(['Code', 'General', 'Simple']);
    await click($('[data-pm-template-down]', row('general')));
    expect(names()).toEqual(['Code', 'Simple', 'General']);
    expect(name.value).toBe(bad);
    await click($('[data-pm-template-undo]', row('code')));
    expect(name.value).toBe('Code');
    expect(document.activeElement).toBe(name);
    expect(host.querySelector('[data-pm-template-problem]')).toBeNull();
  });

  it('added open with a free name; deleting your own asks first, deleting a built-in one does not', async () => {
    await mount();
    await click(button(item('stageTemplates'), en.pmSettings.templates.add));
    await click(button(item('stageTemplates'), en.pmSettings.templates.add));
    expect(names()).toEqual(['Code', 'General', 'Simple', 'New template', 'New template 2']);
    const mine = held.stageTemplates[3].id;
    expect($('[data-pm-template-toggle]', row(mine)).getAttribute('aria-expanded')).toBe('true');
    sayYes = false;
    await click($('[data-pm-template-delete]', row(mine)));
    expect(confirmed).toHaveLength(1);
    expect(names()).toContain('New template');
    sayYes = true;
    await click($('[data-pm-template-delete]', row(mine)));
    expect(names()).toEqual(['Code', 'General', 'Simple', 'New template 2']);
    await click($('[data-pm-template-delete]', row('general')));
    expect(confirmed).toHaveLength(2);
    // Reset brings the built-in one back and keeps yours
    await click(resetOf('stageTemplates'));
    expect(names()).toEqual(['Code', 'General', 'Simple', 'New template 2']);
    expect(resetOf('stageTemplates').disabled).toBe(true);
  });

  it('a built-in one you changed is your work: deleting or restoring it asks first', async () => {
    const [code, ...rest] = pmDefaults().stageTemplates;
    held = { ...pmDefaults(), stageTemplates: [{ ...code, name: 'My code' }, ...rest] };
    await mount();
    sayYes = false;
    await click($('[data-pm-template-delete]', row('code')));
    await click(resetOf('stageTemplates'));
    expect(confirmed).toHaveLength(2);
    expect(confirmed[1]).toContain('My code');
    expect(names()[0]).toBe('My code');
    sayYes = true;
    await click(resetOf('stageTemplates'));
    expect(names()).toEqual(['Code', 'General', 'Simple']);
    expect($<HTMLInputElement>('[data-pm-template-name]', row('code')).value).toBe('Code');
  });

  it('two spaces in a name are stored as one, and the box you moved on to is still there', async () => {
    await mount();
    const name = $<HTMLInputElement>('[data-pm-template-name]', row('code'));
    const next = boxes('code')[0];
    await type(name, 'My  code');
    await leave(name);
    expect(names()[0]).toBe('My code');
    expect(name.value).toBe('My code');
    expect(boxes('code')[0]).toBe(next);
  });

  it('no more can be added than leaves room to restore the built-in ones', async () => {
    const own = Array.from({ length: 27 }, (_, i) => ({ id: `o${i}`, name: `Mine ${i}`, stages: ['A', 'B'] }));
    held = { ...pmDefaults(), stageTemplates: own };
    await mount();
    expect(button(item('stageTemplates'), en.pmSettings.templates.add).disabled).toBe(true);
    await click(resetOf('stageTemplates'));
    expect(held.stageTemplates).toHaveLength(30);
  });

  it('the last one cannot be deleted', async () => {
    held = { ...pmDefaults(), stageTemplates: pmDefaults().stageTemplates.slice(0, 1) };
    await mount();
    expect($<HTMLButtonElement>('[data-pm-template-delete]', row('code')).disabled).toBe(true);
  });

  it('an edit and a click that follows it at once are both kept', async () => {
    await mount();
    const name = $<HTMLInputElement>('[data-pm-template-name]', row('code'));
    await type(name, 'First');
    // no wait between them: main has not answered the first when the second goes
    await act(async () => {
      name.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      $('[data-pm-template-down]', row('code')).click();
    });
    expect(names()).toEqual(['General', 'First', 'Simple']);
  });
});

describe('the line for your own skills', () => {
  const text = (): string => $('[data-pm-snippet-text]').textContent;
  const pick = (which: string): HTMLSelectElement => $<HTMLSelectElement>(`[data-pm-snippet-${which}]`);
  const said = (): string | undefined => $('[data-pm-snippet] [role="status"]').dataset.pmSnippetSaid;

  it('names the stages of the template that is picked, or the one step it goes in, and copies what it shows', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await mount();
    expect(text()).toBe(stageSnippet(['Queued', 'Working', 'QA', 'PR', 'Done']));
    expect($('[data-pm-snippet-left-out]').textContent).toContain('Queued, Done');
    await type(pick('template'), 'general');
    expect(text()).toContain('"Working", "Review"');
    await type(pick('at'), 'Review');
    expect(text()).toContain('set to "Review"');
    await click(button($('[data-pm-snippet]'), 'Copy'));
    expect(writeText.mock.calls).toEqual([[text()]]);
    expect(said()).toBe('copied');
    // another template has no such stage: the line for all of its stages, not copied yet
    await type(pick('template'), 'simple');
    expect(text()).toBe(stageSnippet(['Queued', 'Working', 'Done']));
    expect(said()).toBeUndefined();
  });

  it('follows an edit of the template, and a template that is gone', async () => {
    await mount();
    await type(pick('template'), 'general');
    held = { ...held, stageTemplates: [{ id: 'mine', name: 'Mine', stages: ['Ingest', 'Plan', 'Done'] }] };
    await act(async () => told!(held));
    expect(pick('template').value).toBe('mine');
    expect(text()).toContain('"Ingest", "Plan"');
    expect($('[data-pm-snippet-left-out]').textContent).toContain('Done');
  });

  it('a copy that was refused says so', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: () => Promise.reject(new Error('no')) } });
    await mount();
    await click(button($('[data-pm-snippet]'), 'Copy'));
    expect(said()).toBe('failed');
  });
});

describe('the playbook and the worker brief', () => {
  const box = (key: PmTextKey): HTMLTextAreaElement => $(`[data-pm-text="${key}"]`);
  const stateOf = (key: PmTextKey): string | undefined => $('[data-pm-text-state]', item(key)).dataset.pmTextState;

  it('shows the text, the path and whether it is the built-in one; Save stores it', async () => {
    await mount();
    expect(box('playbook').value).toBe('# Built in playbook');
    expect($('[data-pm-text-path]', item('playbook')).textContent).toBe('/data/pm-sessions/playbook.md');
    expect(stateOf('playbook')).toBe('builtIn');
    const save = button(item('playbook'), en.pmSettings.text.save);
    expect(save.disabled).toBe(true);
    await type(box('playbook'), '# Mine');
    expect(stateOf('playbook')).toBe('unsaved');
    expect(files.playbook.text).toBe('# Built in playbook');
    await click(save);
    expect(files.playbook.text).toBe('# Mine');
    expect(stateOf('playbook')).toBe('changed');
    expect(files.workerBrief.text).toBe('# Built in workerBrief');
  });

  it('reset asks first, and only then throws the text away', async () => {
    files.workerBrief = file('workerBrief', '# Mine');
    await mount();
    sayYes = false;
    await click(button(item('workerBrief'), en.pmSettings.text.reset));
    expect(confirmed).toHaveLength(1);
    expect(files.workerBrief.text).toBe('# Mine');
    sayYes = true;
    await click(button(item('workerBrief'), en.pmSettings.text.reset));
    expect(box('workerBrief').value).toBe('# Built in workerBrief');
    expect(button(item('workerBrief'), en.pmSettings.text.reset).disabled).toBe(true);
  });

  it('an edit made outside is picked up when the page or the window comes back', async () => {
    await mount();
    files.playbook = file('playbook', '# From my editor');
    await act(async () => void window.dispatchEvent(new Event('focus')));
    expect(box('playbook').value).toBe('# From my editor');
    await show(false);
    files.playbook = file('playbook', '# Again');
    await show(true);
    expect(box('playbook').value).toBe('# Again');
  });

  it('an outside change is never written over silently: you pick which text to keep', async () => {
    await mount();
    await type(box('playbook'), '# Mine');
    files.playbook = file('playbook', '# Theirs'); // and nothing told the page
    await click(button(item('playbook'), en.pmSettings.text.save));
    expect(files.playbook.text).toBe('# Theirs');
    expect(box('playbook').value).toBe('# Mine');
    const clash = $('[data-pm-text-clash]', item('playbook'));
    expect(button(item('playbook'), en.pmSettings.text.save).disabled).toBe(true);
    await click(button(clash, en.pmSettings.text.keepMine));
    expect(files.playbook.text).toBe('# Mine');

    await type(box('playbook'), '# Mine again');
    files.playbook = file('playbook', '# Theirs again');
    await act(async () => void window.dispatchEvent(new Event('focus')));
    await click(button($('[data-pm-text-clash]', item('playbook')), en.pmSettings.text.useFile));
    expect(box('playbook').value).toBe('# Theirs again');
    expect(files.playbook.text).toBe('# Theirs again');
  });

  it('a reset does not throw away an outside change nobody has seen', async () => {
    files.playbook = file('playbook', '# Mine');
    await mount();
    files.playbook = file('playbook', '# Theirs');
    await click(button(item('playbook'), en.pmSettings.text.reset));
    expect(files.playbook.text).toBe('# Theirs');
    expect(box('playbook').value).toBe('# Theirs');
    expect($('[data-pm-text-said]', item('playbook')).dataset.pmTextSaid).toBe('changed');
  });

  it('unsaved text is still there when Settings is opened again', async () => {
    await mount();
    await type(box('playbook'), '# Half a thought');
    await unmount();
    expect(files.playbook.text).toBe('# Built in playbook');
    await mount();
    expect(box('playbook').value).toBe('# Half a thought');
    expect(stateOf('playbook')).toBe('unsaved');
  });

  it('too much text cannot be saved, and a file only partly shown cannot be changed here', async () => {
    files.workerBrief = file('workerBrief', 'x', { problem: 'too-long' });
    await mount();
    await type(box('playbook'), 'x'.repeat(PM_TEXT_MAX + 1));
    expect($('[data-pm-text-over]', item('playbook')).textContent).toBe('1 character too long. The limit is 60,000.');
    expect(button(item('playbook'), en.pmSettings.text.save).disabled).toBe(true);
    expect(box('workerBrief').readOnly).toBe(true);
    expect(host.querySelector('[data-pm-text-problem="too-long"]')).not.toBeNull();
    // Reset is the way out
    expect(button(item('workerBrief'), en.pmSettings.text.reset).disabled).toBe(false);
  });

  it('files that could not be read at all are said to be, not shown as blank', async () => {
    const pm = (window as unknown as { switchboard: { pm: { getTexts: unknown } } }).switchboard.pm;
    pm.getTexts = async () => Promise.reject(new Error('no'));
    await mount();
    expect(host.querySelector('[data-pm-texts-unread]')).not.toBeNull();
    expect(box('playbook').readOnly).toBe(true);
  });

  it('opens outside the app, and says when there is no editor', async () => {
    await mount();
    await click(button(item('playbook'), en.pmSettings.text.folder));
    expect(openText).toHaveBeenLastCalledWith('playbook', 'folder');
    openText.mockResolvedValue('no-editor');
    await click(button(item('playbook'), en.pmSettings.text.open));
    expect(openText).toHaveBeenLastCalledWith('playbook', 'editor');
    expect($('[data-pm-text-said]', item('playbook')).textContent).toBe(en.pmSettings.text.said['no-editor']);
  });
});
