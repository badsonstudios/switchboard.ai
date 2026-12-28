// @vitest-environment jsdom
// The marker that says whose sessions are on screen (issue 2252).
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { initI18nForTests } from '../i18n/test-i18n';
import type { RailProject, RailSession } from '../model/types';
import { HOME } from '../lib/workspaces';
import { sessionStore } from '../store/session-store';
import { ShowingMark } from './ShowingMark';

const project = (id: string): RailProject =>
  ({
    id,
    name: id,
    color: 'var(--accent)',
    commonDir: `/code/${id}/.git`,
    primaryPath: `/code/${id}`,
    worktrees: null,
    hiddenWorktrees: [],
  });

await initI18nForTests();

let host: HTMLDivElement;
let root: Root;
const marks = (): string[] =>
  [...host.querySelectorAll('[data-showing-mark]')].map((m) => m.parentElement?.getAttribute('data-for') ?? '');

beforeEach(() => {
  sessionStore.setSessions([
    { id: 'in', title: 'in', folder: '/code/p', repoKey: '/code/p/.git' },
    { id: 'sent', title: 'sent', folder: '/tmp' },
    { id: 'loose', title: 'loose', folder: '/tmp' },
  ] as RailSession[]);
  sessionStore.setProjects([project('p'), project('q')]);
  sessionStore.setShowing(HOME);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root.render(
      <>
        <div data-for="p"><ShowingMark projects={['p']} /></div>
        <div data-for="q"><ShowingMark projects={['q']} /></div>
        <div data-for="folded group"><ShowingMark projects={['p', 'q']} /></div>
        <div data-for="in"><ShowingMark cards={['in']} /></div>
        <div data-for="loose"><ShowingMark cards={['loose']} /></div>
        <div data-for="sent"><ShowingMark cards={['sent']} /></div>
      </>
    )
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  sessionStore.setShowing(HOME);
  sessionStore.setProjects([]);
  sessionStore.setSessions([]);
});

describe('the on-screen marker', () => {
  it('is on the sessions outside every project while Home shows', () => {
    expect(marks()).toEqual(['loose', 'sent']);
  });

  it("is on the showing project's heading and not on the user's own sessions under it, and moves with a switch", () => {
    act(() => sessionStore.setShowing('p'));
    expect(marks()).toEqual(['p', 'folded group']);
    act(() => sessionStore.setShowing('q'));
    expect(marks()).toEqual(['q', 'folded group']);
  });

  it('is not on a row under another one that has it, and is on one whose starter is somewhere else', () => {
    act(() => {
      sessionStore.setStarters(new Map([['in', 'loose']]));
      sessionStore.setShowing('p');
    });
    expect(marks()).toEqual(['p', 'folded group', 'in']);
    act(() => {
      sessionStore.setStarters(new Map([['sent', 'loose']]));
      sessionStore.setShowing(HOME);
    });
    expect(marks()).toEqual(['loose']);
    act(() => sessionStore.setStarters(new Map()));
  });

  it('is not there at all with no projects: there is one workspace', () => {
    act(() => sessionStore.setProjects([]));
    expect(marks()).toEqual([]);
  });

  it('says what it means to a screen reader', () => {
    expect(host.querySelector('[data-showing-mark]')?.getAttribute('aria-label')).toBe('On screen now');
  });
});
