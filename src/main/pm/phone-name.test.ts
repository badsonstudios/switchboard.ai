// The names in the Claude app's list (issue 2251).
import { describe, expect, it } from 'vitest';
import { REMOTE_CONTROL_NAME_MAX, remoteControlName } from '../../shared/remote-control';
import { pmPhoneName, projectNameFor, workerPhoneName, type NamedProject } from './phone-name';

describe('the names', () => {
  it('a PM session: "PM:" and the project', () => {
    expect(pmPhoneName('ClaudeMon')).toBe('PM: ClaudeMon');
  });

  it('a worker session: the project, the item’s number and its title', () => {
    expect(workerPhoneName('ClaudeMon', { id: '14', title: 'footer fix' }, 'work')).toBe('ClaudeMon · 14 · footer fix');
    // an id may be written as a ticket is
    expect(workerPhoneName('ClaudeMon', { id: '#14', title: 'footer fix' }, 'work')).toBe('ClaudeMon · 14 · footer fix');
    expect(workerPhoneName('ClaudeMon', { id: '#', title: 'x' }, 'work')).toBe('ClaudeMon · # · x');
  });

  it('a reviewer of the same item has a name of its own', () => {
    expect(workerPhoneName('ClaudeMon', { id: '14', title: 'footer fix' }, 'review')).toBe('ClaudeMon · 14 review · footer fix');
  });

  it('a long one is cut at its end, on one line, and still sent whole', () => {
    const name = workerPhoneName('P'.repeat(60), { id: '14', title: `two\nlines ${'t'.repeat(200)}` }, 'review');
    expect(name).toMatch(/^P{29}… · 14 review · two lines t+…$/);
    expect(name.length).toBe(REMOTE_CONTROL_NAME_MAX);
    // what is sent goes through this, which must find nothing left to cut
    expect(remoteControlName(name)).toBe(name);
    const pair = workerPhoneName('P', { id: '1', title: '😀'.repeat(80) }, 'work');
    expect(pair).toMatch(/😀…$/u);
    expect(pair.length).toBeLessThanOrEqual(REMOTE_CONTROL_NAME_MAX);
  });
});

describe('the project’s name', () => {
  const projects: NamedProject[] = [
    { id: 'a', name: 'ClaudeMon', primaryPath: '/code/claudemon', made: ['/trees/claudemon/fix'] },
    { id: 'b', name: 'Inner', primaryPath: '/code/claudemon/vendor/inner' },
  ];

  it('is the one it has now, not the one the job wrote down', () => {
    expect(projectNameFor(projects, '/anywhere', { id: 'a', name: 'Old name' })).toBe('ClaudeMon');
  });

  it('is found by the folder when no job knows it, in the project’s own folders', () => {
    expect(projectNameFor(projects, '/code/claudemon')).toBe('ClaudeMon');
    expect(projectNameFor(projects, '/code/claudemon/src')).toBe('ClaudeMon');
    expect(projectNameFor(projects, '/trees/claudemon/fix')).toBe('ClaudeMon');
    expect(projectNameFor(projects, '/code/claudemon/vendor/inner')).toBe('Inner');
  });

  it('of a project that was removed is what the job wrote down; opened again, it is the new one’s', () => {
    expect(projectNameFor([], '/code/claudemon', { id: 'a', name: 'Was here' })).toBe('Was here');
    expect(projectNameFor(projects, '/code/claudemon', { id: 'gone', name: 'Was here' })).toBe('ClaudeMon');
  });

  it('is the folder’s name when there is no project', () => {
    expect(projectNameFor(projects, '/code/claudemon-two')).toBe('claudemon-two');
  });
});
