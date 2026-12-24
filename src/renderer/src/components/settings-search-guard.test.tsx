// @vitest-environment jsdom
// EVERY SETTING CAN BE FOUND (issue 2191).
//
// The search box in Settings finds what `SettingItem` and `SettingPart` put in
// the index. This draws the whole window and works out from what is DRAWN, not
// from a list kept here, what should be in it. If it fails for a setting you
// added, it wants one of these:
//
//  - a control outside any setting: put it in a `SettingItem`;
//  - two controls that each hold a value in one entry: they are two settings,
//    so wrap the second in a `SettingPart`;
//  - no everyday words: add a line to `settingsSearch.words` in `en.json`, the
//    words somebody would type who does not know what it is called here;
//  - a section that is not drawn: put it in `SettingsDialog`, and give
//    `whole-window.test-kit.tsx` the bridge it reads.
//
// WHAT IT CANNOT SEE: a control that is drawn only in a state the kit does not
// set up. The states are the kit's bridges and props, and `FORMS` below: one AI
// that is signed out, one remembered link and file type, each push service,
// nothing running, nothing failed. A control that comes only with another state
// (an error, a second screen, an AI of your own) is not checked here. If you
// add one that is a setting, add its state to the kit or to `FORMS` as well.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../shared/i18n/locales/en.json';
import { initI18nForTests } from '../i18n/test-i18n';
import { resetAisStoreForTests } from '../lib/ais-store';
import { setFileLanguage } from '../lib/language-memory';
import { findSettings, SettingsIndex, type PlacedSetting, type SettingsEntry } from '../lib/settings-index';
import { SETTINGS_SECTIONS } from '../lib/settings-sections';
import { resetSettingsTabForTests } from './SettingsDialog';
import { pushConfig, settingsWindow, stubSettingsBridges, type SettingsWindow } from './settings/whole-window.test-kit';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

/** One setting that is set with more than one control, and how many. */
const ONE_SETTING_MORE_CONTROLS: Record<string, number> = {
  // a model and the effort it runs at
  'pm-pm': 2,
  'pm-worker': 2,
  'pm-light': 2,
  // from and until
  'quiet-hours-times': 2,
  // two choices that only make up the line to copy; neither is stored
  'pm-snippet': 2,
};
/** Buttons that belong to no one setting. */
const NOT_A_SETTING = [
  // "Look again", for the lists of models of all three model settings
  '[data-pm-no-models] button',
];

const ENTRY = '[data-settings-item], [data-settings-part]';
const nameOf = (el: Element | null): string | null =>
  el && (el.getAttribute('data-settings-item') ?? el.getAttribute('data-settings-part'));

let win: SettingsWindow;
/** the index of the window that is up */
let index: SettingsIndex;
/** everything put in it, also what a second one of the same name pushed out */
let added: SettingsEntry[];

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  resetSettingsTabForTests();
  resetAisStoreForTests();
  await initI18nForTests();
  added = [];
  // eslint-disable-next-line @typescript-eslint/unbound-method -- called with its own `this` below
  const add = SettingsIndex.prototype.add;
  vi.spyOn(SettingsIndex.prototype, 'add').mockImplementation(function (this: SettingsIndex, e) {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the one the window made
    index = this;
    added.push(e);
    return add.call(this, e);
  });
  stubSettingsBridges();
  // a row in the list of languages by file type
  setFileLanguage('.xyz', 'python');
  win = settingsWindow();
  // on the PM tab: that section reads its settings when it is looked at
  await win.render({ section: 'pm' });
});
afterEach(async () => {
  await win.unmount();
  vi.restoreAllMocks();
});

const panels = (): HTMLElement[] => [...win.host.querySelectorAll<HTMLElement>('[data-settings-section]')];
const controls = (selector: string): HTMLElement[] =>
  panels()
    .flatMap((p) => [...p.querySelectorAll<HTMLElement>(selector)])
    // a picture of the list, not a control
    .filter((el) => !el.closest('[inert]'));
const words = en.settingsSearch.words as Record<string, string>;
const first = en.settingsSearch.first as Record<string, string>;
const find = (q: string): PlacedSetting[] =>
  findSettings(q, index.list(), {
    words: (n) => words[n] ?? '',
    first: (n) => first[n] ?? '',
    tab: (s) => en.settings.section[s],
  });
const describeEl = (el: Element): string => el.outerHTML.slice(0, 160);

/** The roles that make any element a control, whatever it is made of. */
const roles = (...names: string[]): string => names.map((r) => `[role="${r}"]`).join(', ');
/** Holds a value: a setting is set with one of these. */
const HOLDS_A_VALUE =
  'input, select, textarea, [contenteditable], [aria-pressed], [aria-checked], ' +
  roles('checkbox', 'switch', 'radio', 'slider', 'spinbutton', 'combobox', 'listbox', 'textbox', 'searchbox');
/** Anything somebody can use. The last one is a stop for Tab with no role at all. */
const CONTROL = `${HOLDS_A_VALUE}, button, a[href], summary, ${roles('button', 'link')}, [tabindex]:not([tabindex="-1"])`;

/** The controls that are in no setting the search box knows. */
function homeless(): HTMLElement[] {
  const indexed = new Map(index.list().map((s) => [s.el, s.name]));
  return controls(CONTROL).filter(
    (el) => !indexed.has(el.closest<HTMLElement>(ENTRY)!) && !NOT_A_SETTING.some((s) => el.matches(s))
  );
}
/** Per entry, what in it holds a value. */
function valuesPerEntry(): Map<string, Set<unknown>> {
  const perEntry = new Map<string, Set<unknown>>();
  for (const el of controls(HOLDS_A_VALUE)) {
    const entry = el.closest(ENTRY);
    // a row of a list the user makes: the list is the setting
    const row = el.closest('[role="listitem"]');
    if (!entry || (row && entry.contains(row))) continue;
    // one choice of several is one control
    const one =
      el instanceof HTMLInputElement && el.type === 'radio'
        ? `radio ${el.name}`
        : el.getAttribute('role') === 'radio'
          ? el.closest('[role="radiogroup"]')
          : el.hasAttribute('aria-pressed')
            ? el.closest('[role="group"]')
            : el;
    const name = nameOf(entry)!;
    perEntry.set(name, (perEntry.get(name) ?? new Set()).add(one));
  }
  return perEntry;
}
const wrongCounts = (): string[] =>
  [...valuesPerEntry()]
    .filter(([name, held]) => held.size !== (ONE_SETTING_MORE_CONTROLS[name] ?? 1))
    .map(([name, held]) => `${name} holds ${held.size}`);

/** The window in each form that draws something the others do not. */
const FORMS = [{ push: pushConfig('ntfy') }, { push: pushConfig('pushover') }];

describe('every setting in the window can be found', () => {
  it('draws every tab, with something in the index from each', () => {
    expect(panels().map((p) => p.dataset.settingsSection)).toEqual([...SETTINGS_SECTIONS]);
    expect([...new Set(index.list().map((s) => s.section))]).toEqual([...SETTINGS_SECTIONS]);
    expect(index.list().length).toBeGreaterThan(60);
  });

  it('every section file is drawn, and put something in the index', () => {
    const files = import.meta.glob<Record<string, unknown>>(['./settings/*Section.tsx', '!./settings/*.test.tsx'], { eager: true });
    const sections = Object.entries(files).flatMap(([file, m]) =>
      Object.entries(m).filter(([name, v]) => name.endsWith('Section') && typeof v === 'function').map(([, v]) => ({ file, v }))
    );
    expect(sections.length).toBeGreaterThanOrEqual(Object.keys(files).length);
    // React's own tree says which components are on screen, and what they drew
    interface Fiber { type: unknown; stateNode: unknown; child: Fiber | null; sibling: Fiber | null }
    const key = Object.keys(win.host).find((k) => k.startsWith('__reactContainer$'))!;
    const top = ((win.host as unknown as Record<string, Fiber>)[key].stateNode as { current: Fiber }).current;
    const indexed = new Set<unknown>(index.list().map((s) => s.el));
    const found = new Set<unknown>();
    /** is there an entry in or under this one? */
    const walk = (f: Fiber | null): boolean => {
      let any = false;
      for (let at = f; at; at = at.sibling) {
        const here = indexed.has(at.stateNode);
        const under = walk(at.child);
        if (here || under) {
          any = true;
          found.add(at.type);
        }
      }
      return any;
    };
    walk(top);
    expect(sections.filter((s) => !found.has(s.v)).map((s) => s.file)).toEqual([]);
  });

  it.each(FORMS)('no control is outside a setting (%#)', async (form) => {
    await win.render(form);
    const all = controls(CONTROL);
    expect(all.length).toBeGreaterThan(150);
    expect(homeless().map(describeEl)).toEqual([]);
    for (const s of NOT_A_SETTING) expect(all.some((el) => el.matches(s)), `${s} is gone: take it off the list`).toBe(true);
  });

  it.each(FORMS)('two controls that each hold a value are two entries (%#)', async (form) => {
    await win.render(form);
    const perEntry = valuesPerEntry();
    expect(perEntry.size).toBeGreaterThan(50);
    expect(wrongCounts()).toEqual([]);
    for (const name of Object.keys(ONE_SETTING_MORE_CONTROLS)) {
      expect(perEntry.has(name), `${name} is gone: take it off the list`).toBe(true);
    }
  });

  it.each([
    '<input type="checkbox">',
    '<input type="range">',
    '<select></select>',
    '<textarea></textarea>',
    '<div contenteditable="true"></div>',
    ...['checkbox', 'switch', 'radio', 'slider', 'spinbutton', 'combobox', 'listbox', 'textbox', 'searchbox'].map((r) => `<div role="${r}"></div>`),
  ])('a new control is noticed, whatever it is made of: %s', (html) => {
    // the check above, on a window with one more control in it
    const add = (to: Element): Element => {
      const holder = document.createElement('div');
      holder.innerHTML = html;
      return to.appendChild(holder).firstElementChild!;
    };
    expect(homeless()).toEqual([]);
    const stray = add(panels()[0]);
    expect(homeless()).toEqual([stray]);
    stray.parentElement!.remove();
    // and as a second one in a setting that has one
    add(win.host.querySelector('[data-settings-item="theme"]')!);
    expect(homeless()).toEqual([]);
    expect(wrongCounts()).toEqual(['theme holds 2']);
  });

  it('a setting says that it is only text to read when it has nothing to use, and only then', async () => {
    const said = new Set<string>();
    const bare = new Set<string>();
    for (const form of FORMS) {
      await win.render(form);
      for (const s of index.list()) {
        if (s.textOnly) said.add(s.name);
        if (!s.el.querySelector(CONTROL)) bare.add(s.name);
      }
    }
    expect([...bare]).toEqual(['quiet-hours-effect']);
    expect([...said]).toEqual([...bare]);
  });

  it('a search that has a setting it comes first for has only one, and puts it first', async () => {
    const promised = Object.entries(first).flatMap(([name, line]) => line.split(',').map((q) => [q.trim(), name]));
    expect(promised.length).toBeGreaterThan(20);
    expect(new Set(promised.map(([q]) => q)).size).toBe(promised.length);
    const kept = new Set<string>();
    for (const form of FORMS) {
      await win.render(form);
      for (const [q, name] of promised) if (find(q)[0]?.name === name) kept.add(q);
    }
    expect(promised.filter(([q]) => !kept.has(q))).toEqual([]);
  });

  it('every setting has its everyday words, and no words are left over', async () => {
    const drawn = new Set<string>();
    for (const form of FORMS) {
      await win.render(form);
      for (const s of index.list()) drawn.add(s.name);
    }
    expect(Object.keys(words).sort()).toEqual([...drawn].sort());
    for (const [name, line] of Object.entries(words)) {
      expect(line.split(',').map((w) => w.trim()).filter(Boolean).length, name).toBeGreaterThan(0);
    }
  });

  it.each(FORMS)('every setting has a title and a description, a name of its own, and is found by its title (%#)', async (form) => {
    await win.render(form);
    for (const s of index.list()) {
      expect(s.title.trim(), s.name).not.toBe('');
      expect(s.about.trim(), s.name).not.toBe('');
      // a missing string shows as its key
      expect(s.title, s.name).not.toMatch(/^[a-z][\w-]*(\.[\w-]+)+$/i);
      expect(s.about, s.name).not.toMatch(/^[a-z][\w-]*(\.[\w-]+)+$/i);
      expect(find(s.title).map((h) => h.name)).toContain(s.name);
      const same = added.filter((e) => e.name === s.name && e.el.isConnected && e.el !== s.el);
      expect(same.length, `two settings are called ${s.name}`).toBe(0);
    }
  });

  it('the words from the ticket find what they are about', () => {
    const names = (q: string): string[] => find(q).map((s) => s.name);
    expect(names('dark mode')).toContain('theme');
    expect(names('beep')).toEqual(['needs-you-sound']);
    expect(names('quiet')[0]).toBe('quiet-hours');
    expect(names('text size')[0]).toBe('conversation-text-size');
    expect(names('worktree')[0]).toBe('worktree-folder');
    expect(names('worker sessions at once')[0]).toBe('pm-atOnce');
    expect(names('beta')[0]).toBe('beta-updates');
  });
});

describe('a setting that cannot be shown is not found', () => {
  it('without the bridges behind them, and with the other push service', async () => {
    const names = (q: string): string[] => find(q).map((s) => s.name);
    expect(names('playwright')).toEqual(['test-display', 'test-no-activate']);
    expect(names('user key')).toEqual([]);
    expect(names('capture file')).toContain('perf-capture-file');
    expect(names('ntfy topic')).toContain('push-ntfy-topic');
    await win.render({ push: pushConfig('pushover') });
    expect(names('user key')).toEqual(['push-pushover-user']);
    expect(names('ntfy topic')).toEqual([]);

    await win.unmount();
    stubSettingsBridges(['testDisplay']);
    win = settingsWindow();
    await win.render({ section: 'pm', onToggleStatusPolling: undefined, onRevealCapture: undefined });
    expect(names('playwright')).toEqual([]);
    expect(names('outage')).toEqual([]);
    expect(names('capture file')).not.toContain('perf-capture-file');
    expect(names('theme')).toContain('theme');
  });
});
