// @vitest-environment jsdom
// What the search box in Settings finds, and in what order (issue 2191).
import { describe, expect, it, vi } from 'vitest';
import { findSettings, foldWords, SettingsIndex, type PlacedSetting, type SettingsWords } from './settings-index';

const el = document.createElement('div');
const setting = (name: string, title: string, about = '', whole?: PlacedSetting): PlacedSetting => ({
  name,
  title,
  about: about || (whole?.about ?? ''),
  section: 'general',
  el,
  ...(whole ? { partOf: whole.name, whole } : {}),
});

const quiet = setting('quiet', 'Quiet hours', 'Hours of the day without a noise');
const ALL = [
  setting('theme', 'Theme', 'How the window is painted, and its text'),
  setting('label', 'Task label size', 'How much of a label is shown'),
  setting('text', 'Conversation text size', 'The letters in a session'),
  quiet,
  setting('times', 'When it starts', '', quiet),
  setting('farbe', 'Größe und Färbung', 'l’été'),
];
const WORDS: Record<string, string> = { theme: 'dark mode, night', times: 'from, until' };
const FIRST: Record<string, string> = { text: 'letter size, zoom' };
const say = (words: Record<string, string> = {}, first: Record<string, string> = {}, tab = 'General'): SettingsWords => ({
  words: (n) => words[n] ?? '',
  first: (n) => first[n] ?? '',
  tab: () => tab,
});
const names = (q: string, settings: PlacedSetting[], words = say()): string[] => findSettings(q, settings, words).map((s) => s.name);
const find = (q: string): string[] => names(q, ALL, say(WORDS, FIRST));

describe('findSettings', () => {
  it('needs every word, in any order, and does not mind case', () => {
    expect(find('size TEXT')).toEqual(['text']);
    expect(find('text banana')).toEqual([]);
  });

  it('looks in the title, the description and the everyday words', () => {
    expect(find('quiet')).toContain('quiet');
    expect(find('painted')).toEqual(['theme']);
    expect(find('dark')).toEqual(['theme']);
    // one word from each
    expect(find('night painted theme')).toEqual(['theme']);
  });

  it('does not mind accents or curly quotes, typed or written', () => {
    expect(find('farbung')).toEqual(['farbe']);
    expect(find('FÄRBUNG')).toEqual(['farbe']);
    expect(find("l'ete")).toEqual(['farbe']);
    expect(foldWords('Çà ‘x’')).toBe("ca 'x'");
  });

  it('puts titles first: all the words, then one of them, then the rest', () => {
    // "text" is in one title and in another setting's description, which comes first in the window
    expect(find('text')).toEqual(['text', 'theme']);
    expect(find('size')).toEqual(['label', 'text']);
    // both have both words; only one has a word in its title
    const two = [setting('a', 'First', 'red blue'), setting('b', 'Red', 'blue'), setting('c', 'Blue red')];
    expect(names('red blue', two)).toEqual(['c', 'b', 'a']);
  });

  it('a whole word comes before the start of one, and that before the inside of one', () => {
    const three = [setting('in', 'Repairing'), setting('start', 'Pairing'), setting('whole', 'A pair')];
    expect(names('pair', three)).toEqual(['whole', 'start', 'in']);
    // inside is last wherever it is: also after a whole word in a description
    expect(names('pair', [three[0], setting('text', 'Shoes', 'One pair')])).toEqual(['text', 'in']);
    // a title that starts with what is typed so far is not lost under every "them" in a text
    expect(names('them', [setting('text', 'Shoes', 'All of them'), setting('theme', 'Theme')])).toEqual(['theme', 'text']);
    // an everyday word comes before a title that only starts with it
    expect(names('pr', [setting('prompt', 'Prompt'), setting('merge', 'Merge')], say({ merge: 'pr' }))).toEqual(['merge', 'prompt']);
  });

  it('one or two letters are not looked for inside words', () => {
    const some = [setting('waiting', 'Waiting'), setting('aid', 'Aid'), setting('ai', 'AI')];
    expect(names('ai', some)).toEqual(['ai', 'aid']);
    expect(names('ait', some)).toEqual(['waiting']);
  });

  it('one or many is the same word, and so are the two English spellings of a colour', () => {
    const some = [setting('entry', 'Entry'), setting('sounds', 'Sounds'), setting('box', 'Box'), setting('colour', 'Grey colours'), setting('pass', 'Pass')];
    for (const [q, name] of [['entries', 'entry'], ['sound', 'sounds'], ['sounds', 'sounds'], ['boxes', 'box'], ['gray color', 'colour'], ['pass', 'pass']]) {
      expect(names(q, some), q).toEqual([name]);
    }
    // whole, not the start of a longer one
    expect(names('sound', [setting('board', 'Soundboard'), some[1]])).toEqual(['sounds', 'board']);
  });

  it('what a setting comes first for is found too, and puts it on top when it is all that is typed', () => {
    expect(find('zoom')).toEqual(['text']);
    const two = [setting('size', 'Letter size of labels'), setting('text', 'Text')];
    expect(names('letter size', two, say({}, FIRST))).toEqual(['text', 'size']);
    expect(names('letters sizes', two, say({}, FIRST))).toEqual(['text', 'size']);
    expect(names('size letter labels', two, say({}, FIRST))).toEqual(['size']);
  });

  it('the name of a tab finds what is on it, after what is about the word', () => {
    const tab = [setting('a', 'Theme'), setting('b', 'Loud', 'A sound notification'), quiet, setting('times', 'When it starts', '', quiet)];
    for (const q of ['notifications', 'notification', 'notif']) {
      expect(names(q, tab, say({}, {}, 'Notifications')), q).toEqual(['b', 'a', 'quiet', 'times']);
    }
    expect(names('theme notifications', tab, say({}, {}, 'Notifications'))).toEqual(['a']);
    // a tab of two words answers to its first word, not to a word another tab is called
    expect(names('pm', tab, say({}, {}, 'PM sessions'))).toHaveLength(4);
    expect(names('pm sessions', tab, say({}, {}, 'PM sessions'))).toHaveLength(4);
    expect(names('sessions', tab, say({}, {}, 'PM sessions'))).toEqual([]);
  });

  it('a setting that is only text to read is below every one that can be set', () => {
    const some = [{ ...setting('text', 'Sound'), textOnly: true }, setting('set', 'Bell', 'It is a resounding bell')];
    expect(names('soun', some)).toEqual(['set', 'text']);
    expect(names('soun bell', [{ ...some[0], about: 'bell' }, some[1]])).toEqual(['set', 'text']);
    // its own whole title is not something the other one matches as well
    expect(names('sound', some)).toEqual(['text', 'set']);
  });

  it('does not guess', () => {
    expect(find('themme')).toEqual([]);
    expect(find('tme')).toEqual([]);
  });

  it('finds nothing for nothing', () => {
    expect(find('')).toEqual([]);
    expect(find('   ')).toEqual([]);
    expect(find(' - ')).toEqual([]);
  });

  it('a part answers to its setting’s name too, but not to that alone', () => {
    expect(find('quiet hours')).toEqual(['quiet']);
    expect(find('quiet until')).toEqual(['times']);
    // the description it shows is its setting's, not a hit of its own
    expect(find('noise')).toEqual(['quiet']);
  });
});

describe('SettingsIndex', () => {
  it('lists what is in it by its place in the window, and tells who listens', () => {
    document.body.innerHTML =
      '<section data-settings-section="general"><i id="a"><b id="part"></b></i></section>' +
      '<section data-settings-section="pm"><i id="c"></i></section><i id="stray"></i>';
    const at = (id: string): HTMLElement => document.getElementById(id)!;
    const index = new SettingsIndex();
    const heard = vi.fn();
    const stop = index.subscribe(heard);
    index.add({ name: 'c', title: 'C', about: 'c', el: at('c') });
    index.add({ name: 'part', title: 'Part', about: '', partOf: 'a', el: at('part') });
    const takeOut = index.add({ name: 'a', title: 'A', about: 'about a', el: at('a') });
    index.add({ name: 'stray', title: 'Not on a tab', about: '', el: at('stray') });
    expect(heard).toHaveBeenCalledTimes(4);
    const list = index.list();
    expect(list.map((s) => [s.name, s.section, s.about])).toEqual([
      ['a', 'general', 'about a'],
      ['part', 'general', 'about a'],
      ['c', 'pm', 'c'],
    ]);
    // the same answer until something changes: React asks for it on every draw
    expect(index.list()).toBe(list);
    takeOut();
    expect(index.list().map((s) => s.name)).toEqual(['part', 'c']);
    stop();
    index.add({ name: 'a', title: 'A', about: '', el: at('a') });
    expect(heard).toHaveBeenCalledTimes(5);
  });

  it('taking out an old entry leaves the one that replaced it', () => {
    document.body.innerHTML = '<section data-settings-section="pm"><i id="a"></i></section>';
    const e = { name: 'a', about: '', el: document.getElementById('a')! };
    const index = new SettingsIndex();
    const old = index.add({ ...e, title: 'Old' });
    index.add({ ...e, title: 'New' });
    old();
    expect(index.list().map((s) => s.title)).toEqual(['New']);
  });
});
