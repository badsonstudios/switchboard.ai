// @vitest-environment jsdom
// A project on the strip says when a session inside it is working (#1179).
//
// The owner, with the sessions across the top: "I don't know if something's
// running in a group currently if … the group is closed. I have to open the
// group, and then I can see what's running."
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';
import { initI18nForTests } from '../i18n/test-i18n';
import { StripProjectEntry } from './StripProjectEntry';
import { RailSession } from '../model/types';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;
const noop = (): void => {};
// a token, not a hex: this is renderer TSX and the raw-colour lint cannot tell
// data from styling
const COLOUR = 'var(--accent-teal)';

const s = (id: string, status: string): RailSession => ({
  id,
  title: id,
  status: status as RailSession['status'],
});

async function mount(members: RailSession[], needing: string[] = []): Promise<HTMLElement> {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <StripProjectEntry
        projectId="p1"
        name="Backend"
        color={COLOUR}
        members={members}
        calls={new Map(needing.map((id) => [id, 'needs'] as const))}
        waiting={new Map()}
        ordinalOf={new Map()}
        open={false}
        listId="list-p1"
        onToggle={noop}
      />
    );
  });
  return host.querySelector<HTMLElement>('[data-strip-project]')!;
}

beforeAll(async () => {
  await initI18nForTests();
});

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
});

afterEach(async () => {
  if (root) {
    const r = root;
    root = null;
    await act(async () => r.unmount());
  }
});

describe('a closed project with a session working inside it', () => {
  it('⭐ is marked the way a working session is, in the PROJECT’s colour', async () => {
    const box = await mount([s('a', 'working'), s('b', 'idle')]);
    // the handle every "working" look hangs off, and the colour it paints in
    expect(box.dataset.sessionStatus).toBe('working');
    expect(box.style.getPropertyValue('--work-accent')).toBe(COLOUR);
    // the spinner (and the bars look 6 swaps it for)
    expect(box.querySelector('.status-ring')).not.toBeNull();
    expect(box.querySelectorAll('.status-bars i')).toHaveLength(4);
  });

  it('says how many, in words, where it used to say "calm"', async () => {
    const box = await mount([s('a', 'working'), s('b', 'working'), s('c', 'idle')]);
    expect(box.querySelector('[data-strip-project-summary]')!.textContent).toBe('2 working');
    expect(box.dataset.stripProjectWorking).toBe('2');
  });

  it('says it out loud too: it is in the name a screen reader is given', async () => {
    const box = await mount([s('a', 'working')]);
    expect(box.querySelector('[data-strip-project-open]')!.getAttribute('aria-label')).toContain(
      '1 working'
    );
  });

  it('a quiet project is unmarked and still says "calm"', async () => {
    // (a `done` session is not quiet since #1351: it is waiting for its next
    // prompt, and the project says so — see the roll-up tests)
    const box = await mount([s('a', 'idle'), s('b', 'suspended')]);
    expect(box.dataset.sessionStatus).toBeUndefined();
    expect(box.querySelector('.status-ring')).toBeNull();
    expect(box.querySelector('[data-strip-project-summary]')!.textContent).toBe('calm');
  });

  it('⚠️ NEEDS-YOU WINS: one working and one waiting for you is a project that needs you', async () => {
    const box = await mount([s('a', 'working'), s('b', 'needs-input')], ['b']);
    expect(box.dataset.needsYou).toBe('true');
    // no working look on it, and no spinner competing with the yellow words
    expect(box.dataset.sessionStatus).toBeUndefined();
    expect(box.querySelector('.status-ring')).toBeNull();
    // the summary is BY STATE since #1351: what it is waiting for, not "need you"
    expect(box.querySelector('[data-strip-project-summary]')!.textContent).toBe('1 question');
    // the count is still there for anything that wants it
    expect(box.dataset.stripProjectWorking).toBe('1');
  });
});

describe('the stylesheet paints a project with the same rules as a session', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'theme', 'tokens.css'), 'utf8');
  const block = css.slice(css.indexOf('A WORKING SESSION (#718)'));

  it('every rule that paints a row or a pill paints a project too', () => {
    // one list of three, never a second copy of the six looks for projects
    expect(block).not.toContain(':is(.rail-row, [data-strip-pill])[data-session-status');
    // ...and the left list's closed header, since #1351 (#1196)
    const shared = block.split(':is(.rail-row, [data-strip-pill], [data-strip-project])[data-session-status').length - 1;
    expect(shared).toBeGreaterThan(20);
  });

  it('the project’s name and its words are what the default look makes bold and blue', () => {
    expect(block).toContain('[data-strip-project-name]');
    expect(block).toContain('[data-strip-project-summary]');
  });
});
