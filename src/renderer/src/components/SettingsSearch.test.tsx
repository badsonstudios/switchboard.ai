// @vitest-environment jsdom
// The search box in Settings, in the window (issue 2191): the keys, the way
// back, and going to a result. What it finds is `lib/settings-index.test.ts`;
// that it finds everything is `settings-search-guard.test.tsx`.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18nForTests } from '../i18n/test-i18n';
import { resetAisStoreForTests } from '../lib/ais-store';
import { LANDED_ATTR } from '../lib/landing-flash';
import { SETTINGS_SECTIONS } from '../lib/settings-sections';
import { resetSettingsTabForTests } from './SettingsDialog';
import { resetPmDraftsForTests } from './settings/pm/PmTextEditor';
import { settingsWindow, settle, stubSettingsBridges, type SettingsWindow } from './settings/whole-window.test-kit';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let win: SettingsWindow;
const $ = <T extends HTMLElement = HTMLElement>(sel: string): T => {
  const el = win.host.querySelector<T>(sel);
  if (!el) throw new Error(`nothing matches ${sel}`);
  return el;
};
const all = (sel: string): HTMLElement[] => [...win.host.querySelectorAll<HTMLElement>(sel)];
const dialog = (): HTMLElement => $('[role="dialog"]');
const box = (): HTMLInputElement => $<HTMLInputElement>('[data-settings-search]');
const scroller = (): HTMLElement => $('[data-settings-body]');
const results = (): string[] => all('[data-settings-result]').map((r) => r.dataset.settingsResult!);
const chosen = (): string | undefined => all('[role="option"][aria-selected="true"]')[0]?.dataset.settingsResult;
const showing = (): string[] => SETTINGS_SECTIONS.filter((id) => !$(`[data-settings-section="${id}"]`).hidden);
const said = (): string => $('[data-settings-found]').textContent ?? '';

async function type(el: HTMLInputElement | HTMLTextAreaElement, text: string): Promise<void> {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
/** Pressed where the keyboard is. */
async function key(k: string, more: KeyboardEventInit = {}, type: 'keydown' | 'keyup' = 'keydown'): Promise<KeyboardEvent> {
  const e = new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true, ...more });
  await act(async () => {
    document.activeElement!.dispatchEvent(e);
  });
  return e;
}
const click = async (el: HTMLElement): Promise<void> => {
  await act(async () => el.click());
};

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  // jsdom has no layout
  Element.prototype.scrollIntoView = vi.fn();
  resetSettingsTabForTests();
  resetAisStoreForTests();
  resetPmDraftsForTests();
  await initI18nForTests();
  stubSettingsBridges();
  win = settingsWindow();
  await win.render();
});
afterEach(async () => {
  await win.unmount();
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

describe('the box', () => {
  it('opening Settings leaves the keyboard on the window, as before; Ctrl+F takes it to the box', async () => {
    expect(document.activeElement).toBe(dialog());
    const e = await key('f', { ctrlKey: true });
    expect(e.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(box());
    // again: what is in it is selected, to type over
    await type(box(), 'sound');
    $('[data-settings-tab="general"]').focus();
    await key('F', { metaKey: true });
    expect(document.activeElement).toBe(box());
    expect([box().selectionStart, box().selectionEnd]).toEqual([0, 5]);
  });

  it('is a named combobox, first in the window, before the tabs', () => {
    expect(box().getAttribute('aria-label')).toBe('Search settings');
    expect(box().getAttribute('role')).toBe('combobox');
    expect(box().getAttribute('aria-expanded')).toBe('false');
    expect(dialog().querySelector('input, button, select, textarea')).toBe(box());
  });
});

describe('the results', () => {
  it('take the place of the tab’s content, which stays as it was; the tabs stay', async () => {
    const theme = $('[data-settings-item="theme"]');
    scroller().scrollTop = 123;
    await type(box(), 'beep');
    expect(results()).toEqual(['needs-you-sound']);
    const under = scroller().parentElement!;
    expect(under.style.visibility).toBe('hidden');
    expect(under.hasAttribute('inert')).toBe(true);
    expect(all('[role="tab"]')).toHaveLength(SETTINGS_SECTIONS.length);
    expect(all('[role="tab"]').every((el) => !el.closest('[inert]'))).toBe(true);

    await click($('[data-settings-search-clear]'));
    expect(box().value).toBe('');
    expect(document.activeElement).toBe(box());
    expect(under.style.visibility).toBe('');
    expect(under.hasAttribute('inert')).toBe(false);
    expect(scroller().scrollTop).toBe(123);
    expect($('[data-settings-item="theme"]')).toBe(theme);
    expect(showing()).toEqual(['appearance']);
  });

  it('say the title, the tab, the setting a part is in, and what it does', async () => {
    await type(box(), 'beta releases');
    const row = $('[data-settings-result="beta-updates"]');
    expect(row.querySelector('.settings-found-title')!.textContent).toBe('Get beta releases');
    expect(row.querySelector('.settings-found-place')!.textContent).toBe('General ▸ Updates');
    expect(row.querySelector('.settings-found-about')!.textContent).toMatch(/^Be offered early builds/);
    await type(box(), 'keep awake');
    expect($('[data-settings-result="keep-awake"] .settings-found-place').textContent).toBe('Notifications');
  });

  it('are not a stop of their own for Tab: the arrows scroll them from the box', async () => {
    await type(box(), 'session');
    // a scrolling box with nothing in it to press is a stop in Chromium unless it says no
    expect($('.settings-found').getAttribute('tabindex')).toBe('-1');
    expect(all('.settings-found [tabindex="0"], .settings-found button')).toEqual([]);
  });

  it('are counted out loud, politely, and nothing found says so', async () => {
    expect($('[data-settings-found]').getAttribute('role')).toBe('status');
    expect(said()).toBe('');
    await type(box(), 'beep');
    expect(said()).toBe('1 setting found');
    await type(box(), 'worktree');
    expect(said()).toBe(`${results().length} settings found`);
    await type(box(), 'xyzzy');
    expect(said()).toBe('No settings found');
    expect($('[data-settings-none]').textContent).toContain('“xyzzy”');
    await key('Enter'); // nothing to go to
    expect(box().value).toBe('xyzzy');
    // only spaces is not a search
    await type(box(), '  ');
    expect(said()).toBe('');
    expect(scroller().parentElement!.style.visibility).toBe('');
  });

  it('Down and Up move through them from the box and wrap; a new search starts at the first', async () => {
    box().focus();
    await type(box(), 'worktree');
    const names = results();
    expect(names.length).toBeGreaterThan(2);
    expect(chosen()).toBe(names[0]);
    await key('ArrowDown');
    expect(chosen()).toBe(names[1]);
    expect(document.activeElement).toBe(box());
    const active = document.getElementById(box().getAttribute('aria-activedescendant')!);
    expect(active?.dataset.settingsResult).toBe(names[1]);
    await key('ArrowUp');
    await key('ArrowUp');
    expect(chosen()).toBe(names.at(-1));
    await key('ArrowDown');
    expect(chosen()).toBe(names[0]);
    await key('ArrowDown');
    await type(box(), 'worktre');
    expect(chosen()).toBe(results()[0]);
  });
});

describe('the way back', () => {
  it('Escape clears first and closes second, wherever the keyboard is', async () => {
    box().focus();
    await type(box(), 'beep');
    await key('Escape');
    expect(box().value).toBe('');
    expect(win.onClose).not.toHaveBeenCalled();
    await key('Escape');
    expect(win.onClose).toHaveBeenCalledTimes(1);

    win.onClose.mockClear();
    await type(box(), 'beep');
    $('[data-settings-tab="appearance"]').focus();
    await key('Escape');
    expect(box().value).toBe('');
    expect(document.activeElement).toBe(box());
    expect(win.onClose).not.toHaveBeenCalled();
  });

  it('Escape that only ends a word being composed changes nothing', async () => {
    box().focus();
    await type(box(), 'beep');
    await key('Escape', { isComposing: true });
    expect(box().value).toBe('beep');
    expect(results()).toEqual(['needs-you-sound']);
    expect(win.onClose).not.toHaveBeenCalled();
    // in an empty box it does not close the window either
    await type(box(), '');
    await key('Escape', { isComposing: true });
    expect(win.onClose).not.toHaveBeenCalled();
  });

  it('Escape held down clears and stops there: closing is a press of its own', async () => {
    box().focus();
    await type(box(), 'beep');
    await key('Escape');
    await key('Escape', { repeat: true });
    expect(box().value).toBe('');
    expect(win.onClose).not.toHaveBeenCalled();
    await key('Escape');
    expect(win.onClose).toHaveBeenCalledTimes(1);
  });

  it('a tab is a way out too: it shows, and the search is over', async () => {
    await type(box(), 'beep');
    await click($('[data-settings-tab="general"]'));
    expect(box().value).toBe('');
    expect(showing()).toEqual(['general']);
    // also the tab that was showing already
    await type(box(), 'beep');
    await click($('[data-settings-tab="general"]'));
    expect(box().value).toBe('');
  });

  it('text that was typed and not saved is still there', async () => {
    await click($('[data-settings-tab="pm"]'));
    await settle();
    const playbook = $<HTMLTextAreaElement>('[data-pm-text="playbook"]');
    await type(playbook, 'my own words');
    // the name of a stage template, which is held in its row until it is left
    const name = $<HTMLInputElement>('[data-pm-template-name]');
    await type(name, 'Half a na');
    await type(box(), 'beep');
    await key('Enter');
    expect($('[data-pm-text="playbook"]')).toBe(playbook);
    expect(playbook.value).toBe('my own words');
    expect($('[data-pm-template-name]')).toBe(name);
    expect(name.value).toBe('Half a na');
  });

  it('closing with something in the box opens the window without it', async () => {
    await type(box(), 'beep');
    await win.render({ open: false });
    await win.render({ open: true });
    expect(box().value).toBe('');
    expect(showing()).toEqual(['appearance']);
  });
});

describe('going to a result', () => {
  it('Enter opens its tab, puts the keyboard on its first control and marks it', async () => {
    box().focus();
    await type(box(), 'beep');
    await key('Enter');
    expect(showing()).toEqual(['attention']);
    expect(box().value).toBe('');
    expect((document.activeElement as HTMLElement).dataset.settingsField).toBe('needs-you-sound');
    expect($('[data-settings-item="needs-you-sound"]').hasAttribute(LANDED_ATTR)).toBe(true);
    // and from there one Escape closes the window
    await key('Escape');
    expect(win.onClose).toHaveBeenCalledTimes(1);
  });

  it('the Enter that went there does nothing else until it is let go', async () => {
    box().focus();
    await type(box(), 'dark mode');
    await key('Enter');
    const control = document.activeElement as HTMLElement;
    expect(control.tagName).toBe('BUTTON'); // the first theme: an Enter on it picks it
    const heard: string[] = [];
    for (const what of ['keydown', 'keyup'] as const) control.addEventListener(what, (e) => heard.push(`${e.type} ${e.key}`));
    for (let i = 0; i < 3; i++) expect((await key('Enter', { repeat: true })).defaultPrevented).toBe(true);
    // any other key is nobody's business
    expect((await key('a')).defaultPrevented).toBe(false);
    expect((await key('Enter', {}, 'keyup')).defaultPrevented).toBe(true);
    expect(heard).toEqual(['keydown a']);
    // let go: from here Enter is the control's
    expect((await key('Enter')).defaultPrevented).toBe(false);
    expect((await key('Enter', {}, 'keyup')).defaultPrevented).toBe(false);
    expect(heard).toEqual(['keydown a', 'keydown Enter', 'keyup Enter']);
  });

  it('an Enter whose release was never heard does not cost the next one', async () => {
    box().focus();
    await type(box(), 'dark mode');
    await key('Enter');
    // let go in another program
    expect((await key('Enter')).defaultPrevented).toBe(false);
    expect((await key('Enter', { repeat: true })).defaultPrevented).toBe(false);
  });

  it('opens the one the arrows are on, and the one that is clicked', async () => {
    box().focus();
    await type(box(), 'worktree');
    const second = results()[1];
    await key('ArrowDown');
    await key('Enter');
    expect(all(`[${LANDED_ATTR}]`).map((el) => el.dataset.settingsItem ?? el.dataset.settingsPart)).toEqual([second]);

    await type(box(), 'dark mode');
    await click($('[data-settings-result="theme"]'));
    expect(showing()).toEqual(['appearance']);
    expect($('[data-settings-item="theme"]').contains(document.activeElement)).toBe(true);
  });

  it('goes again to a setting on the tab that is showing already', async () => {
    for (let i = 0; i < 2; i++) {
      box().focus();
      await type(box(), 'dark mode');
      await click($('[data-settings-result="theme"]'));
      expect($('[data-settings-item="theme"]').contains(document.activeElement)).toBe(true);
    }
  });

  it('goes to a part of a setting, not to the setting it is in', async () => {
    box().focus();
    await type(box(), 'get beta releases');
    await key('Enter');
    expect(showing()).toEqual(['general']);
    expect((document.activeElement as HTMLElement).dataset.settingsField).toBe('beta-updates');
    expect($('[data-settings-part="beta-updates"]').hasAttribute(LANDED_ATTR)).toBe(true);
    expect($('[data-settings-item="updates"]').hasAttribute(LANDED_ATTR)).toBe(false);
  });

  it('waits for a control that is greyed out until its answer comes, and is not a Reset', async () => {
    // the PM tab has not been looked at, so nothing on it has been read yet
    expect($<HTMLInputElement>('[data-settings-field="atOnce"]').disabled).toBe(true);
    box().focus();
    await type(box(), 'worker sessions at once');
    await key('Enter');
    await settle();
    await settle();
    expect(showing()).toEqual(['pm']);
    expect((document.activeElement as HTMLElement).dataset.settingsField).toBe('atOnce');
  });

  it('a setting with nothing to press holds the keyboard itself', async () => {
    box().focus();
    await type(box(), 'what quiet hours stop');
    await key('Enter');
    expect(document.activeElement).toBe($('[data-settings-item="quiet-hours-effect"]'));
    await key('Escape');
    expect(win.onClose).toHaveBeenCalledTimes(1);
  });

  it('an Enter that ends a word being composed goes nowhere', async () => {
    box().focus();
    await type(box(), 'beep');
    await key('Enter', { isComposing: true });
    expect(box().value).toBe('beep');
    expect(showing()).toEqual(['appearance']);
  });
});

// What somebody types who does not know what it is called here, and the
// setting that has to be on top. A word of yours that is missing: add it to
// `settingsSearch.words` in en.json, or to `settingsSearch.first` when the
// setting should be the first one for it.
const EVERYDAY: [typed: string, first: string][] = [
  ['theme', 'theme'],
  ['dark mode', 'theme'],
  ['light mode', 'theme'],
  ['appearance', 'theme'],
  ['color', 'project-colours'],
  ['colour', 'project-colours'],
  ['colors', 'project-colours'],
  ['colours', 'project-colours'],
  ['note color', 'note-colours'],
  ['sidebar', 'sessions-placement'],
  ['spinner', 'working-look'],
  ['sessions list look', 'list-look'],
  ['list look', 'list-look'],
  ['compact', 'list-look'],
  ['tree', 'list-look'],
  ['boxes', 'list-look'],
  ['plain list', 'list-look'],
  ['density', 'list-look'],
  ['context', 'context-meter'],
  ['font', 'conversation-text-size'],
  ['font size', 'conversation-text-size'],
  ['text size', 'conversation-text-size'],
  ['zoom', 'conversation-text-size'],
  ['label size', 'task-label-size'],
  ['language', 'language'],
  ['languages', 'language'],
  ['editor', 'editor'],
  ['vs code', 'editor'],
  ['vscode', 'editor'],
  ['worktree', 'worktree-folder'],
  ['worktrees', 'worktree-folder'],
  ['link', 'app-links'],
  ['links', 'app-links'],
  ['update', 'updates'],
  ['updates', 'updates'],
  ['new version', 'updates'],
  ['beta', 'beta-updates'],
  ['outage', 'status-polling'],
  ['ai', 'ais'],
  ['ais', 'ais'],
  ['login', 'ais'],
  ['default ai', 'ais-default'],
  ['command line', 'claude-extra-args'],
  ['sound', 'needs-you-sound'],
  ['sounds', 'needs-you-sound'],
  ['notification', 'needs-you-sound'],
  ['notifications', 'needs-you-sound'],
  ['alerts', 'needs-you-sound'],
  ['turn off notifications', 'needs-you-sound'],
  ['disable sounds', 'needs-you-sound'],
  ['beep', 'needs-you-sound'],
  ['badge', 'app-badge'],
  ['taskbar', 'app-badge'],
  ['sleep', 'keep-awake'],
  ['voice', 'speak-voice'],
  ['quiet hours', 'quiet-hours'],
  ['do not disturb', 'quiet-hours'],
  ['mute', 'quiet-hours'],
  ['phone', 'push'],
  ['push notifications', 'push'],
  ['phone notifications', 'push'],
  ['ntfy', 'push-ntfy-topic'],
  ['webhooks', 'webhook'],
  ['permission', 'new-session-mode'],
  ['permissions', 'new-session-mode'],
  ['permission mode', 'new-session-mode'],
  ['pin', 'pinned-cards'],
  ['pinned', 'pinned-cards'],
  ['worker permissions', 'pm-workerMode'],
  ['snippets', 'quick-phrases'],
  ['paste', 'paste-fold'],
  ['autocomplete', 'prompt-suggestions'],
  ['remote control', 'remote-control-auto'],
  ['api key', 'api-key-badge'],
  ['model', 'pm-pm'],
  ['models', 'pm-pm'],
  ['worker model', 'pm-worker'],
  ['weekly limit', 'pm-slowDown'],
  ['memory', 'pm-sleepFinished'],
  ['reviewer', 'pm-qa'],
  ['merge', 'pm-mergePolicy'],
  ['pr', 'pm-mergePolicy'],
  ['pull requests', 'pm-mergePolicy'],
  ['playbook', 'pm-playbook'],
  ['kanban', 'pm-boardLayout'],
  ['diagnostics', 'perf-capture'],
  ['slow', 'perf-capture'],
  ['fork', 'experimental-fork'],
  ['forks', 'experimental-fork'],
];

describe('everyday searches', () => {
  it('put the setting they are about on top', async () => {
    const got: [string, string | undefined][] = [];
    for (const [typed] of EVERYDAY) {
      await type(box(), typed);
      got.push([typed, results()[0]]);
    }
    expect(got).toEqual(EVERYDAY);
  });

  it.each([
    ['sound', 'sounds'],
    ['notification', 'notifications'],
    ['permission', 'permissions'],
    ['color', 'colors', 'colour', 'colours'],
    ['gray', 'grey'],
    ['update', 'updates'],
    ['worktree', 'worktrees'],
    ['link', 'links'],
    ['model', 'models'],
    ['note', 'notes'],
    ['ai', 'ais'],
    ['diagnostic', 'diagnostics'],
  ])('one or many, or the other spelling, is the same search: %s, %s', async (...typed) => {
    const lists: string[][] = [];
    for (const t of typed) {
      await type(box(), t);
      lists.push(results());
    }
    expect(lists[0].length).toBeGreaterThan(0);
    for (const l of lists) expect(l).toEqual(lists[0]);
  });

  it('the name of a tab finds what is on it', async () => {
    for (const id of SETTINGS_SECTIONS) {
      await type(box(), $(`[data-settings-tab="${id}"]`).textContent);
      const on = all(`[data-settings-section="${id}"] :is([data-settings-item], [data-settings-part])`).map(
        (el) => el.dataset.settingsItem ?? el.dataset.settingsPart
      );
      expect(on.length).toBeGreaterThan(0);
      expect(results(), id).toEqual(expect.arrayContaining(on));
    }
  });

  it('what is only text to read comes after every setting that can be set', async () => {
    for (const typed of ['notifications', 'sounds', 'mute', 'quiet hours', 'stop', 'pop-up']) {
      await type(box(), typed);
      const at = results().indexOf('quiet-hours-effect');
      expect(at, typed).toBe(results().length - 1);
    }
  });
});
