import { describe, it, expect } from 'vitest';
import {
  columnView,
  listShown,
  placeList,
  storedView,
  toggleList,
  toggleView,
  viewShown,
  type LeftColumnState,
} from './activity-bar';

const left: LeftColumnState = { placement: 'left', listHidden: false, view: null };
const top: LeftColumnState = { placement: 'top', listHidden: false, view: null };

describe('the activity bar, sessions listed down the left', () => {
  it('starts as it always was: the sessions list in the column', () => {
    expect(columnView(left)).toBe('sessions');
    expect(viewShown(left, 'sessions')).toBe(true);
    expect(viewShown(left, 'explorer')).toBe(false);
  });

  it('another icon swaps the column, and Sessions swaps it back', () => {
    const e = toggleView(left, 'explorer');
    expect(columnView(e)).toBe('explorer');
    expect(listShown(e)).toBe(false);
    expect(columnView(toggleView(e, 'sessions'))).toBe('sessions');
  });

  it('the icon of the view that is showing collapses the column', () => {
    expect(columnView(toggleView(left, 'sessions'))).toBeNull();
    // ...and the sessions list does not drop into the space the Explorer left
    const shut = toggleView(toggleView(left, 'explorer'), 'explorer');
    expect(columnView(shut)).toBeNull();
    expect(columnView(toggleView(shut, 'explorer'))).toBe('explorer');
    expect(columnView(toggleView(shut, 'sessions'))).toBe('sessions');
  });

  it('one view goes straight to another', () => {
    expect(columnView(toggleView(toggleView(left, 'explorer'), 'search'))).toBe('search');
  });

  it('Ctrl+B is the Sessions icon, whatever is in the column', () => {
    for (const s of [left, toggleView(left, 'explorer'), toggleView(left, 'sessions')]) {
      expect(toggleList(s)).toEqual(toggleView(s, 'sessions'));
    }
  });
});

describe('the activity bar, sessions listed across the top', () => {
  it('the column is empty until another view is opened, and both can show', () => {
    expect(columnView(top)).toBeNull();
    const e = toggleView(top, 'explorer');
    expect(columnView(e)).toBe('explorer');
    expect(listShown(e)).toBe(true);
  });

  it('closing the Explorer leaves the strip alone, and the strip leaves the Explorer', () => {
    const e = toggleView(top, 'explorer');
    expect(toggleView(e, 'explorer')).toEqual(top);
    expect(toggleView(e, 'sessions')).toEqual({ placement: 'top', listHidden: true, view: 'explorer' });
  });
});

describe('moving the list', () => {
  it('to the left takes the column; to the top leaves the Explorer in it', () => {
    const e = toggleView(top, 'explorer');
    expect(columnView(placeList(e, 'left', false))).toBe('sessions');
    const l = toggleView(left, 'explorer');
    expect(placeList(l, 'top', false)).toEqual({ placement: 'top', listHidden: false, view: 'explorer' });
  });
});

describe('the saved view', () => {
  it('reads anything this build cannot show as "no other view"', () => {
    const can = ['sessions', 'explorer'];
    expect(storedView('explorer', can)).toBe('explorer');
    for (const bad of [null, undefined, 7, 'search', 'browser', 'sessions']) {
      expect(storedView(bad, can)).toBeNull();
    }
  });
});
