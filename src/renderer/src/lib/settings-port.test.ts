// @vitest-environment jsdom
// Opening Settings from a control that may be in a popped-out window (#1745).
// Settings is drawn in the MAIN window; asked for from a popout, main is asked
// to bring that window forward (`app:raiseMain`, the mechanism measured for
// issue 571), and asked for from the main window, nothing is raised.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { openSettingsAt, openSettingsFrom, registerSettingsOpener } from './settings-port';

let opened: Array<[unknown, unknown]>;
let unregister: () => void;
let raiseMain: ReturnType<typeof vi.fn>;

const bridge = (value: unknown): void => {
  (window as unknown as { switchboard: unknown }).switchboard = value;
};

beforeEach(() => {
  opened = [];
  unregister = registerSettingsOpener((section, item) => opened.push([section, item]));
  raiseMain = vi.fn(() => Promise.resolve(true));
  bridge({ raiseMain });
});

afterEach(() => {
  unregister();
  bridge(undefined);
});

/** an element in a second document: what a popped-out window is */
function inPopout(): HTMLElement {
  const popout = document.implementation.createHTMLDocument('popout');
  const el = popout.createElement('button');
  popout.body.appendChild(el);
  return el;
}

describe('openSettingsFrom (#1745)', () => {
  it('from the main window: opens Settings and raises nothing', () => {
    const el = document.createElement('button');
    document.body.appendChild(el);
    expect(openSettingsFrom(el, 'ais')).toBe(true);
    expect(opened).toEqual([['ais', undefined]]);
    expect(raiseMain).not.toHaveBeenCalled();
    el.remove();
  });

  it('from a popped-out window: asks main to bring the main window forward, then opens Settings', () => {
    const focus = vi.spyOn(window, 'focus').mockImplementation(() => {});
    expect(openSettingsFrom(inPopout(), 'ais', undefined, { cardId: 'c1', via: 'manage-ais' })).toBe(true);
    expect(raiseMain).toHaveBeenCalledWith({ cardId: 'c1', via: 'manage-ais' });
    expect(focus).toHaveBeenCalled();
    expect(opened).toEqual([['ais', undefined]]);
    focus.mockRestore();
  });

  it('passes a named setting through, as openSettingsAt does', () => {
    openSettingsFrom(inPopout(), 'sessions', 'quick-phrases');
    expect(opened).toEqual([['sessions', 'quick-phrases']]);
  });

  it('with no control to go by, opens Settings without raising', () => {
    openSettingsFrom(null, null);
    expect(opened).toEqual([[null, undefined]]);
    expect(raiseMain).not.toHaveBeenCalled();
  });

  it('fail-open: no bridge, a raise that throws or rejects, and Settings still opens', async () => {
    bridge(undefined);
    expect(openSettingsFrom(inPopout(), 'ais')).toBe(true);
    bridge({
      raiseMain: () => {
        throw new Error('gone');
      },
    });
    expect(openSettingsFrom(inPopout(), 'ais')).toBe(true);
    bridge({ raiseMain: () => Promise.reject(new Error('refused')) });
    expect(openSettingsFrom(inPopout(), 'ais')).toBe(true);
    await Promise.resolve();
    expect(opened).toHaveLength(3);
  });

  it('openSettingsAt answers false with nothing registered', () => {
    unregister();
    expect(openSettingsAt('ais')).toBe(false);
    expect(openSettingsFrom(inPopout(), 'ais')).toBe(false);
  });
});
