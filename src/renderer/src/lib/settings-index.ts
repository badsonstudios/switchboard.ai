// What the search box in Settings finds (issue 2191).
//
// NOBODY WRITES THIS LIST. A setting puts itself in when it is drawn
// (`SettingItem` and `SettingPart` in `components/settings/controls.tsx`) and
// is gone when it is not, so a setting that cannot be shown on this computer
// cannot be found either, and the words are the ones on screen, in the
// language they are on screen in. Which tab a setting is on is read from where
// it is drawn.
//
// Two things are written by hand, in `en.json`: each setting's everyday words
// ("beep" for the needs-you sound) in `settingsSearch.words.<name>`, and, for
// the few that need it, the searches a setting comes first for in
// `settingsSearch.first.<name>`.
// `components/settings-search-guard.test.tsx` draws the whole window and fails
// when a setting has none.
import React from 'react';
import type { SettingsSection } from './settings-sections';

export interface SettingsEntry {
  /** its `data-settings-item` or `data-settings-part` */
  name: string;
  title: string;
  /** what it does; a part without a text of its own has its setting's */
  about: string;
  /** the setting this is a part of */
  partOf?: string;
  /** there is nothing in it to set: it only says something */
  textOnly?: boolean;
  el: HTMLElement;
}

/** An entry with its place in the window. */
export interface PlacedSetting extends SettingsEntry {
  section: SettingsSection;
  /** the setting it is a part of, when it is one */
  whole?: SettingsEntry;
}

/** The settings that are drawn right now. */
export class SettingsIndex {
  private readonly entries = new Map<string, SettingsEntry>();
  private readonly listeners = new Set<() => void>();
  private placed: PlacedSetting[] | null = null;

  /** Puts a setting in; the answer takes that one out again. */
  add(entry: SettingsEntry): () => void {
    this.entries.set(entry.name, entry);
    this.changed();
    return () => {
      if (this.entries.get(entry.name) !== entry) return;
      this.entries.delete(entry.name);
      this.changed();
    };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Every setting, in the order of the window: tab by tab, top to bottom. */
  list = (): readonly PlacedSetting[] => {
    this.placed ??= [...this.entries.values()]
      .flatMap((e) => {
        const section = e.el.closest('[data-settings-section]')?.getAttribute('data-settings-section');
        if (!section) return [];
        const whole = e.partOf === undefined ? undefined : this.entries.get(e.partOf);
        return [{ ...e, about: e.about || (whole?.about ?? ''), section: section as SettingsSection, ...(whole ? { whole } : {}) }];
      })
      .sort((a, b) => (a.el.compareDocumentPosition(b.el) & 4 /* b follows a */ ? -1 : 1));
    return this.placed;
  };

  private changed(): void {
    this.placed = null;
    for (const listener of this.listeners) listener();
  }
}

/** The window's index. `null` outside Settings, where nothing is listed. */
export const SettingsIndexContext = React.createContext<SettingsIndex | null>(null);
/** The setting a part is in. */
export const SettingsWholeContext = React.createContext<string | undefined>(undefined);

/** Puts what `ref` is on in the index for as long as it is drawn. */
export function useSettingsEntry(
  ref: React.RefObject<HTMLElement | null>,
  entry: { name: string; title: string; about?: string; partOf?: string; textOnly?: boolean }
): void {
  const index = React.useContext(SettingsIndexContext);
  const { name, title, about = '', partOf, textOnly } = entry;
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!index || !el) return;
    return index.add({ name, title, about, el, ...(partOf === undefined ? {} : { partOf }), ...(textOnly ? { textOnly } : {}) });
  }, [index, ref, name, title, about, partOf, textOnly]);
}

/** Case, accents, curly quotes and British or American spelling do not count. */
export function foldWords(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[\u2018\u2019]/g, "'")
    .toLowerCase()
    .replace(/colour/g, 'color')
    .replace(/grey/g, 'gray');
}

/** What is written by hand about the settings, in the language on screen. */
export interface SettingsWords {
  /** the everyday words for a setting, with commas between them */
  words: (name: string) => string;
  /** the searches it comes first for, with commas between them */
  first: (name: string) => string;
  /** the name of a tab */
  tab: (section: SettingsSection) => string;
}

const wordsIn = (text: string): string[] => foldWords(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** The word, and what it is one of when it is many: "sounds" is also "sound". */
function formsOf(word: string): string[] {
  const forms = [word];
  if (word.length < 3 || word.endsWith('ss') || !word.endsWith('s')) return forms;
  forms.push(word.slice(0, -1));
  if (/(x|z|ch|sh|ss)es$/.test(word)) forms.push(word.slice(0, -2));
  if (word.endsWith('ies')) forms.push(`${word.slice(0, -3)}y`);
  return forms;
}

const NONE = 0;
/** inside a word: "ai" in "waiting" */
const INSIDE = 1;
const START = 2;
/** the word itself, one or many */
const WHOLE = 3;

/** How well the best word of `text` fits one typed word, given in its `forms`. */
function fit(forms: string[], text: string[]): number {
  let best = NONE;
  for (const word of text) {
    if (formsOf(word).some((f) => forms.includes(f))) return WHOLE;
    if (forms.some((f) => word.startsWith(f))) best = START;
    // one or two letters are inside nearly everything
    else if (best === NONE && forms.some((f) => f.length > 2 && word.includes(f))) best = INSIDE;
  }
  return best;
}

/**
 * What a fit is worth, by where it is: `[inside, start, whole]`. A title
 * counts most, then the everyday words, then the description. An everyday word
 * typed whole is worth more than a title that only starts with it: "pr" is
 * about merging, not about prompts.
 */
const WORTH = { title: [2, 4, 6], words: [1, 3, 5], about: [0, 1, 2] } as const;

const sameWords = (typed: string[][], text: string[]): boolean =>
  typed.length === text.length && typed.every((forms, i) => fit(forms, [text[i]]) === WHOLE);

/**
 * The settings `query` is about, best first.
 *
 * EVERY word typed has to be found, in any order: in the title, the everyday
 * words or the description, or in the name of the tab when the tab is what was
 * typed. No guessing at near misses. For a part, a word may also be in the
 * title of the setting it is in ("quiet from"), but not all of them: that is
 * the setting itself, and it is in the list already.
 *
 * The order: a setting whose title, or a search it is to come first for, is
 * all that was typed; then those with every word whole or at the start of a
 * word, by `WORTH`; then those with one only inside a word; then what is only
 * text to read. Equals are in the order of the window.
 */
export function findSettings(query: string, settings: readonly PlacedSetting[], say: SettingsWords): PlacedSetting[] {
  const typed = wordsIn(query).map(formsOf);
  if (typed.length === 0) return [];
  const ranked: { setting: PlacedSetting; order: number[] }[] = [];
  for (const s of settings) {
    const title = wordsIn(s.title);
    const firsts = say.first(s.name).split(',').map(wordsIn);
    const text = {
      title,
      words: [...firsts.flat(), ...wordsIn(say.words(s.name))],
      // a part showing its setting's description is not about it
      about: s.whole && s.about === s.whole.about ? [] : wordsIn(s.about),
    };
    const whole = wordsIn(s.whole?.title ?? '');
    const tab = wordsIn(say.tab(s.section));
    // by its first word: "sessions" is the Sessions tab and not also PM sessions
    const tabTyped = typed.some((forms) => {
      const how = fit(forms, tab.slice(0, 1));
      return how === WHOLE || (how === START && forms[0].length > 2);
    });
    let own = tabTyped;
    let inside = false;
    let worth = 0;
    const all = typed.every((forms) => {
      let best = -1;
      let bestInside = false;
      for (const at of ['title', 'words', 'about'] as const) {
        const how = fit(forms, text[at]);
        if (how === NONE) continue;
        own = true;
        const isInside = how === INSIDE;
        const value = WORTH[at][how - 1];
        // anything beats the inside of a word
        if (best < 0 || (bestInside && !isInside) || (bestInside === isInside && value > best)) {
          best = value;
          bestInside = isInside;
        }
      }
      if (best < 0 && (fit(forms, whole) !== NONE || (tabTyped && fit(forms, tab) !== NONE))) best = 0;
      if (best < 0) return false;
      inside ||= bestInside;
      worth += best;
      return true;
    });
    if (!all || !own) continue;
    const exact = sameWords(typed, title) || firsts.some((f) => sameWords(typed, f));
    ranked.push({ setting: s, order: [exact ? 0 : 1, s.textOnly ? 1 : 0, inside ? 1 : 0, -worth] });
  }
  return ranked
    .sort((a, b) => {
      const at = a.order.findIndex((n, i) => n !== b.order[i]);
      return at < 0 ? 0 : a.order[at] - b.order[at];
    })
    .map((r) => r.setting);
}
