// Which PMs a project has, and whose PM a session is (issue 2352).
import { describe, expect, it } from 'vitest';
import { freePmTitle, hasNoPm, pmsBeside, pmsFrom, pmsOf, projectOfPm } from './project-pms';

describe('the PMs of a project', () => {
  it('are its list; the one of version 0.9.0 counts only while there is no list', () => {
    expect(pmsOf({ pms: ['a', 'b'], pm: 'old' })).toEqual(['a', 'b']);
    expect(pmsOf({ pm: 'old' })).toEqual(['old']);
    expect(pmsOf({ pms: [], pm: 'old' })).toEqual([]);
    expect(pmsOf({})).toEqual([]);
  });

  it('"has none" is what the user made of it, not a project main has yet to look at', () => {
    expect(hasNoPm({ pms: [], pm: 'old' })).toBe(true);
    expect(hasNoPm({ pms: ['a'] })).toBe(false);
    expect(hasNoPm({})).toBe(false);
  });

  it('a card is the PM of the project that lists it, beside the others there', () => {
    const projects = [{ id: 'p', pms: ['a', 'b', 'c'] }, { id: 'q', pm: 'old' }, { id: 'r', pms: [] }];
    expect(projectOfPm(projects, 'b')?.id).toBe('p');
    expect(projectOfPm(projects, 'old')?.id).toBe('q');
    expect(projectOfPm(projects, 'x')).toBeUndefined();
    expect(projectOfPm(projects, undefined)).toBeUndefined();
    expect(pmsBeside(projects, 'b')).toEqual(['a', 'c']);
    expect(pmsBeside(projects, 'old')).toEqual([]);
    expect(pmsBeside(projects, 'x')).toEqual([]);
  });
});

describe('the list in the saved file', () => {
  it('is card ids, each once, and an empty one stays', () => {
    expect(pmsFrom(['a', 'b', 'a', '', 3, null])).toEqual(['a', 'b']);
    expect(pmsFrom([])).toEqual([]);
    expect(pmsFrom(undefined)).toBeUndefined();
    expect(pmsFrom('a')).toBeUndefined();
  });
});

describe('the name + PM starts with', () => {
  it('is the first one nobody has, in any case', () => {
    expect(freePmTitle('Site', [])).toBe('PM: Site');
    expect(freePmTitle('Site', ['pm: site ', 'PM: Site 2', 'Docs'])).toBe('PM: Site 3');
  });
});
