// @vitest-environment jsdom
// The session tab strip, and the name it says (#264).
//
// lib/card-title holds the RULES (order, empty-is-absent, folder last segment).
// What it cannot see is whether this tab is subscribed to anything: the bug was
// that `IdentityTab` read `props.api.title`, a value dockview is handed once at
// `addPanel` and that nothing ever calls `setTitle` to update. So the rail
// renamed, the record renamed, the card header renamed (#250) — and the tab
// above it, plus the confirmation you get for closing it, went on saying the
// name the session was born with.
//
// The second case is the one that was red: a rename arriving AFTER mount, with
// the panel api untouched, exactly as it arrives in the app.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { IdentityTab, type CardParams } from './SessionGrid';
import { sessionStore } from '../store/session-store';
import type { IDockviewPanelProps } from 'dockview-react';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;
const close = vi.fn();

/** A panel's props, with only the three things this tab touches: the birth-time
 *  title dockview keeps, the panel ID (which is what says whether the ✕ closes a
 *  document — #543), and `close()`. */
function panelProps(
  birthTitle: string | undefined,
  params: Partial<CardParams> | undefined,
  panelId = 'session-c1'
): IDockviewPanelProps<CardParams> {
  return {
    api: { id: panelId, title: birthTitle, close },
    params,
  } as unknown as IDockviewPanelProps<CardParams>;
}

async function mount(
  birthTitle: string | undefined,
  params: Partial<CardParams> | undefined,
  panelId?: string
): Promise<void> {
  await act(async () => {
    root!.render(<IdentityTab {...panelProps(birthTitle, params, panelId)} />);
  });
}

/** what the ✕ promises it will do */
function closeTitle(): string {
  return host.querySelector<HTMLButtonElement>('button:not([data-dismiss-waiting])')?.getAttribute('title') ?? '';
}

/** the name on the tab: everything in it that is not the ✕ or the state word */
function tabText(): string {
  let all = host.textContent ?? '';
  const btn = host.querySelector<HTMLButtonElement>('button:not([data-dismiss-waiting])')?.textContent ?? '';
  // the state's word after the name (#1351) is decoration, not the name
  const word = host.querySelector('[data-tab-state]')?.textContent ?? '';
  if (btn) all = all.replace(btn, '');
  if (word) all = all.replace(word, '');
  return all.trim();
}

function rename(cardId: string, title: string): Promise<void> {
  return act(async () => {
    sessionStore.setSessions([{ id: cardId, title, folder: 'C:\\Projects\\acme' }]);
  });
}

/** Publish a card's whole identity, the way `sessions:cards` does. */
function publishIdentity(
  cardId: string,
  identity: { title?: string; accent?: string }
): Promise<void> {
  return act(async () => {
    sessionStore.setSessions([
      { id: cardId, title: identity.title ?? 'acme', folder: 'C:\\Projects\\acme', ...identity },
    ]);
  });
}

/**
 * The tab's identity wash (#905), as the tab hands it to the stylesheet — where
 * a SESSION tab's accent lives since #1293 took the dot and #1433 took the
 * project-type badge. Read off the custom property, because which tab is OPEN
 * is the stylesheet's business: `--tab-wash` is set on every session tab and
 * painted only on the open one.
 */
function tabWash(): string {
  return host.querySelector<HTMLElement>('.identity-tab')?.style.getPropertyValue('--tab-wash') ?? '';
}

/** The AI badge (#1293), which stands where a session tab's dot was. */
function aiBadge(): HTMLElement | null {
  return host.querySelector<HTMLElement>('.ai-badge');
}

/** The chip's accent dot: the only `aria-hidden` span it renders. */
function dotColor(): string {
  // The TYPE ARGUMENT, not an `as HTMLElement` on the result: `querySelector`
  // is `<E extends Element = Element>`, so an assertion here is an inference
  // site rather than the no-op it looks like (#255 T0).
  const dot = host.querySelector<HTMLElement>('span[aria-hidden]');
  return dot?.style.background ?? '';
}

describe('the session tab follows a rename (issue 264)', () => {
  beforeEach(async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    document.body.innerHTML = '';
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    close.mockReset();
    sessionStore.setSessions([]);
    await initI18nForTests();
  });

  afterEach(async () => {
    if (root) {
      const r = root;
      root = null;
      await act(async () => r.unmount());
    }
    vi.unstubAllGlobals();
    sessionStore.setSessions([]);
  });

  it('shows the store name over the one the panel was born with', async () => {
    await rename('c1', 'renamed');
    await mount('at-birth', { cardId: 'c1', title: 'at-birth', folder: 'C:\\Projects\\acme' });
    expect(tabText()).toBe('renamed');
  });

  it('re-renders when the rename lands after the tab is already up', async () => {
    // THE REGRESSION. Nothing about the panel changes here — `props.api.title`
    // is still 'at-birth' — so only a store subscription can move this text.
    await rename('c1', 'at-birth');
    await mount('at-birth', { cardId: 'c1', title: 'at-birth', folder: 'C:\\Projects\\acme' });
    expect(tabText()).toBe('at-birth');

    await rename('c1', 'renamed-live');
    expect(tabText()).toBe('renamed-live');
  });

  it('keeps the birth-time title while the store has no answer yet', async () => {
    // a card's tab mounts before the first `setSessions` lands
    await mount('at-birth', { cardId: 'c1', title: 'at-birth', folder: 'C:\\Projects\\acme' });
    expect(tabText()).toBe('at-birth');
  });

  it('leaves a derived tab alone — no cardId, so the store has nothing to say', async () => {
    // the diff panel's tab. It is the same component, and its dockview title is
    // the only name it has ever had
    await rename('c1', 'renamed');
    await mount('Changes — acme', { folder: 'C:\\Projects\\acme' });
    expect(tabText()).toBe('Changes — acme');
  });

  it('confirms the close under the CURRENT name, and honours a cancel', async () => {
    const confirm = vi.fn().mockReturnValue(false);
    vi.stubGlobal('confirm', confirm);
    await rename('c1', 'at-birth');
    await mount('at-birth', { cardId: 'c1', title: 'at-birth', folder: 'C:\\Projects\\acme' });
    await rename('c1', 'renamed-live');

    await act(async () => {
      host.querySelector<HTMLButtonElement>('button:not([data-dismiss-waiting])')!.click();
    });
    expect(confirm).toHaveBeenCalledWith(
      'Close "renamed-live"? This ends the session and removes the card.'
    );
    expect(close).not.toHaveBeenCalled(); // it said no
  });

  it("the ✕ says what it will actually do, per kind of tab (#543)", async () => {
    // Every tab in the app used to be titled "Close (ends the session)". On a
    // card that is true and is why the click confirms. On a DOCUMENT tab it is
    // simply false — no session ends — and #530 made it load-bearing by making
    // the ✕ the only way to close a document at all. The Changes tab was
    // wrong in the same way and for longer.
    //
    // The rule is the one the click handler already branches on: a `cardId` is
    // exactly "closing this ends a session". Without a card, the panel id says
    // which of the other two it is.
    await rename('c1', 'acme');
    await mount('acme', { cardId: 'c1', title: 'acme', folder: 'C:\\Projects\\acme' }, 'session-c1');
    expect(closeTitle()).toBe('Close (ends the session)');

    await mount('README.md', { folder: 'C:\\Projects\\acme' }, 'doc-4');
    expect(closeTitle()).toBe('Close document');

    await mount('Changes — acme', { folder: 'C:\\Projects\\acme' }, 'diff-c1');
    expect(closeTitle()).toBe('Close');
  });

  it('an editor tab wears the stripe of the session it was opened from (E43 step 2)', async () => {
    const tab = (): HTMLElement => host.querySelector<HTMLElement>('.identity-tab')!;
    await act(async () => {
      sessionStore.setSessions([{ id: 'c1', title: 'api-work', folder: '/p', accent: 'var(--accent-indigo)' }]);
    });
    await mount('x.cs', { sessionId: 'c1' } as unknown as Partial<CardParams>, 'doc-7');
    expect(tab().hasAttribute('data-editor-stripe')).toBe(true);
    expect(tab().style.getPropertyValue('--tab-stripe')).toBe('var(--accent-indigo)');
    // ...and says it in words, since a colour alone is not enough
    expect(tab().title).toBe('Opened from the session api-work');
    // the file's type symbol, where the grey dot was
    const symbol = host.querySelector('[data-testid="editor-tab-symbol"]');
    expect(symbol?.textContent).toBe('C#');
    // hidden, so the tab is still named by its file alone
    expect(symbol?.getAttribute('aria-hidden')).toBe('true');

    // the session closes: its colour may be the next one's, so the stripe is grey
    await act(async () => {
      sessionStore.setSessions([]);
    });
    expect(tab().style.getPropertyValue('--tab-stripe')).toBe('var(--faint)');
    expect(tab().title).toBe('Opened from the session api-work, which is closed');

    // no session, no stripe; and a session's own tab never has one
    await mount('y.cs', {}, 'doc-8');
    expect(tab().hasAttribute('data-editor-stripe')).toBe(false);
    await mount('acme', { cardId: 'c1' });
    expect(tab().hasAttribute('data-editor-stripe')).toBe(false);
  });

  it('a document tab closes WITHOUT a confirm — it ends nothing (#543)', async () => {
    // the string and the behaviour have to agree: "Close document" must not
    // then put up "this ends the session and removes the card".
    const confirm = vi.fn().mockReturnValue(true);
    vi.stubGlobal('confirm', confirm);
    await mount('README.md', { folder: 'C:\\Projects\\acme' }, 'doc-7');

    await act(async () => {
      host.querySelector<HTMLButtonElement>('button:not([data-dismiss-waiting])')!.click();
    });
    expect(confirm).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('closes a derived tab without asking — nothing ends with it', async () => {
    const confirm = vi.fn().mockReturnValue(true);
    vi.stubGlobal('confirm', confirm);
    await mount('Changes — acme', { folder: 'C:\\Projects\\acme' });

    await act(async () => {
      host.querySelector<HTMLButtonElement>('button:not([data-dismiss-waiting])')!.click();
    });
    expect(confirm).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  });
});

// The same defect class as #264 above and as #261/#308 (a declared prop that no
// caller passes), and it needs the same kind of test: the RULE here is
// `IdentityChip`, which has rendered an accent dot correctly since it was
// written. What no test could see was whether the tab hands it anything.
// It did not — `<IdentityChip title={title} compact />` — so seven sessions all
// tabbed the same grey dot while their headers each drew a different accent.
//
// Every assertion below reads the real DOM through the real component, so
// dropping `accent=` at the render site turns them red. Verified by
// doing exactly that before keeping them.
describe('the session tab paints the card identity (issue 312)', () => {
  beforeEach(async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    document.body.innerHTML = '';
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    close.mockReset();
    sessionStore.setSessions([]);
    await initI18nForTests();
  });

  afterEach(async () => {
    if (root) {
      const r = root;
      root = null;
      await act(async () => r.unmount());
    }
    vi.unstubAllGlobals();
    sessionStore.setSessions([]);
  });

  // #1293 (design record §1, the owner's call): on a SESSION's tab the AI's
  // icon in its status ring REPLACES the accent dot. The accent still reaches
  // the tab through the open tab's wash, asserted below. (Also through the
  // project-type badge's field until #1433 removed the badge.)
  it('draws the AI badge where the dot was, and no dot (#1293)', async () => {
    await act(async () => {
      sessionStore.setSessions([
        {
          id: 'c1',
          title: 'acme',
          folder: 'C:\\a',
          accent: 'var(--accent-1)',
          providerId: 'claude-code',
          status: 'working',
        },
      ]);
    });
    await mount('acme', { cardId: 'c1', title: 'acme', folder: 'C:\\a' });
    const badge = aiBadge();
    expect(badge).not.toBeNull();
    expect(badge!.getAttribute('data-ai-badge')).toBe('claude-code');
    // the ring follows the card's status, and SPINS while it works (#1279,
    // folded into #1351): it stood still on the tab until then
    expect(badge!.getAttribute('data-ring')).toBe('working');
    expect(badge!.getAttribute('data-ring-spin')).toBe('true');
    // decoration on the tab: dockview's role="tab" is named by its content,
    // and that name stays the session's
    expect(badge!.getAttribute('aria-hidden')).toBe('true');
    expect(badge!.hasAttribute('role')).toBe(false);
    expect(badge!.getAttribute('data-ai-name')).toBe('claude-code');
    // no accent dot beside it: nothing on the tab is painted the accent but
    // the wash
    const painted = [...host.querySelectorAll<HTMLElement>('span')].filter(
      (el) => el.style.background === 'var(--accent-1)'
    );
    expect(painted).toHaveLength(0);
    // and the name is still exactly the name (the initial glyph is CSS, not text)
    expect(tabText()).toBe('acme');
  });

  // #1433 (the owner's call, 2026-10-23): no project-type box beside the name
  // — not "TS" for a TypeScript folder, not the boxed "·" for anything else.
  // The name is the LAST thing in the chip, so nothing trails it and it sits
  // where the box used to be.
  it('draws no project-type badge: the name is the last thing in the chip (#1433)', async () => {
    await publishIdentity('c1', { title: 'acme', accent: 'var(--accent-1)' });
    await mount('acme', { cardId: 'c1', title: 'acme', folder: 'C:\\Projects\\acme' });
    expect(host.querySelector('[data-testid="identity-badge"]')).toBeNull();
    expect(tabText()).toBe('acme');
    const title = host.querySelector<HTMLElement>('.identity-chip-title');
    expect(title).not.toBeNull();
    expect(title!.nextElementSibling).toBeNull();
  });

  it('gives two cards two different washes — the point of the accent', async () => {
    // THE USER-VISIBLE CLAIM. One card at a time can pass while every tab still
    // shares one colour, so this asserts the tabs can be told APART.
    await act(async () => {
      sessionStore.setSessions([
        { id: 'c1', title: 'acme', folder: 'C:\\a', accent: 'var(--accent-1)' },
        { id: 'c2', title: 'beta', folder: 'C:\\b', accent: 'var(--accent-2)' },
      ]);
    });
    await mount('acme', { cardId: 'c1', title: 'acme', folder: 'C:\\a' });
    const first = tabWash();
    await mount('beta', { cardId: 'c2', title: 'beta', folder: 'C:\\b' });
    expect(tabWash()).not.toBe(first);
    expect(first).toContain('var(--accent-1)');
    expect(tabWash()).toContain('var(--accent-2)');
  });

  it('follows a re-assignment after the tab is already up', async () => {
    // The store subscription, not a mount-time snapshot: nothing about the panel
    // changes here, exactly as in the rename regression above.
    await publishIdentity('c1', { title: 'acme', accent: 'var(--accent-1)' });
    await mount('acme', { cardId: 'c1', title: 'acme', folder: 'C:\\Projects\\acme' });
    expect(tabWash()).toContain('var(--accent-1)');

    await publishIdentity('c1', { title: 'acme', accent: 'var(--accent-2)' });
    expect(tabWash()).toContain('var(--accent-2)');
    expect(tabWash()).not.toContain('var(--accent-1)');
  });

  it('still draws the AI badge for a session with no accent and no provider yet', async () => {
    // Not every card has either — a suspended card restored before its record
    // was read. Fail-open: the neutral glyph and the ring, and no stray text.
    await publishIdentity('c1', { title: 'acme' });
    await mount('acme', { cardId: 'c1', title: 'acme', folder: 'C:\\Projects\\acme' });
    expect(aiBadge()).not.toBeNull();
    expect(host.querySelector('[data-ai-icon="initial"]')).not.toBeNull();
    expect(tabText()).toBe('acme'); // and no stray text
  });

  it('leaves a derived tab grey — no cardId, so the store has no identity for it', async () => {
    await publishIdentity('c1', { title: 'acme', accent: 'var(--accent-1)' });
    await mount('Changes — acme', { folder: 'C:\\Projects\\acme' });
    expect(dotColor()).toBe('var(--faint)');
    expect(tabText()).toBe('Changes — acme');
  });
});

describe('the session tab says when it is waiting on you (#1351)', () => {
  beforeEach(async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    document.body.innerHTML = '';
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    sessionStore.setSessions([]);
    await initI18nForTests();
  });

  afterEach(async () => {
    if (root) {
      const r = root;
      root = null;
      await act(async () => r.unmount());
    }
  });

  async function tabFor(status: string): Promise<HTMLElement> {
    await act(async () => {
      sessionStore.setSessions([
        { id: 'c1', title: 'acme', folder: 'C:/a', providerId: 'claude-code', status: status as never },
      ]);
    });
    await mount('acme', { cardId: 'c1', title: 'acme', folder: 'C:/a' });
    return host.querySelector<HTMLElement>('.identity-tab')!;
  }

  it.each([
    ['needs-permission', 'approval', 'needs-permission'],
    ['needs-input', 'question', 'needs-input'],
    // "waiting for you" on the tab too since #1752
    ['done', 'waiting for you', 'waiting'],
  ])('a %s session: no wash (#1405), its word after the name, its ring in the colour', async (status, word, token) => {
    const tab = await tabFor(status);
    expect(tab.dataset.waitState).toBe(status === 'done' ? 'waiting' : word);
    // waiting is a word, not a fill: nothing on the tab carries a waiting hue
    expect(tab.style.getPropertyValue('--wait-hue')).toBe('');
    expect(tab.getAttribute('style')).not.toContain('--status-');
    const said = tab.querySelector<HTMLElement>('[data-tab-state]')!;
    expect(said.textContent).toBe(word);
    expect(said.style.color).toBe(`var(--status-${token}-ink)`);
    if (status === 'done') {
      // #1413: "waiting" is a button that dismisses it, named for that
      expect(said.tagName).toBe('BUTTON');
      expect(said.getAttribute('aria-label')).toBe('Dismiss waiting on acme');
    } else {
      // decoration: the tab's name stays the session's, and an approval or a
      // question is not dismissable (#1413)
      expect(said.tagName).toBe('SPAN');
      expect(said.getAttribute('aria-hidden')).toBe('true');
    }
    expect(aiBadge()!.getAttribute('data-ring')).toBe(token);
    expect(aiBadge()!.getAttribute('data-ring-spin')).toBe('false');
    expect(tabText()).toBe('acme');
  });

  it('a click on "waiting" dismisses it: no word, a calm ring, until the next turn finishes (#1413)', async () => {
    const tab = await tabFor('done');
    const said = tab.querySelector<HTMLElement>('[data-dismiss-waiting="tab"]')!;
    await act(async () => said.click());
    expect(sessionStore.isWaitDismissed('c1')).toBe(true);
    expect(tab.dataset.waitState).toBeUndefined();
    expect(tab.querySelector('[data-tab-state]')).toBeNull();
    expect(aiBadge()!.getAttribute('data-ring')).toBe('idle');
    // the next turn: working, then finished again — waiting is back
    await act(async () => {
      sessionStore.setSessions([
        { id: 'c1', title: 'acme', folder: 'C:/a', providerId: 'claude-code', status: 'working' },
      ]);
    });
    await act(async () => {
      sessionStore.setSessions([
        { id: 'c1', title: 'acme', folder: 'C:/a', providerId: 'claude-code', status: 'done' },
      ]);
    });
    expect(tab.querySelector('[data-tab-state]')!.textContent).toBe('waiting for you');
  });

  it('a finished turn with a job still running says "background" in the blue (#1752)', async () => {
    sessionStore.setBackgroundTasks('c1', [
      { id: 't1', kind: 'local_bash', description: 'Poll pipeline 1234', startedAt: 1 },
    ]);
    try {
      const tab = await tabFor('done');
      expect(tab.dataset.waitState).toBeUndefined();
      const said = tab.querySelector<HTMLElement>('[data-tab-state]')!;
      expect(said.textContent).toBe('background');
      expect(said.dataset.tabState).toBe('background');
      expect(said.style.color).toBe('var(--status-working-ink)');
      // no tooltip of its own: the tab's hover is the last-prompt popover
      // (#631); the job is named on the row, the header pill and the note
      expect(said.getAttribute('title')).toBeNull();
      // not the dismiss button "waiting for you" is: nothing to dismiss
      expect(said.getAttribute('data-dismiss-waiting')).toBeNull();
      // nothing is happening in the conversation, so the ring stands still
      expect(aiBadge()!.getAttribute('data-ring-spin')).toBe('false');
    } finally {
      sessionStore.setBackgroundTasks('c1', []);
    }
  });

  it('a working session says so quietly, unwashed, and its ring spins', async () => {
    const tab = await tabFor('working');
    expect(tab.dataset.waitState).toBeUndefined();
    expect(tab.querySelector('[data-tab-state]')!.textContent).toBe('working');
    expect(aiBadge()!.getAttribute('data-ring-spin')).toBe('true');
  });

  it('a session that has not had a turn is calm: no wash, no word, a still ring', async () => {
    const tab = await tabFor('idle');
    expect(tab.dataset.waitState).toBeUndefined();
    expect(tab.style.getPropertyValue('--wait-hue')).toBe('');
    expect(tab.querySelector('[data-tab-state]')).toBeNull();
    expect(aiBadge()!.getAttribute('data-ring-spin')).toBe('false');
  });

  it('a session whose process has ended says "ended" quietly: no wash, a still neutral ring (#1362)', async () => {
    const tab = await tabFor('ended');
    expect(tab.dataset.waitState).toBeUndefined();
    expect(tab.style.getPropertyValue('--wait-hue')).toBe('');
    const said = tab.querySelector<HTMLElement>('[data-tab-state]')!;
    expect(said.textContent).toBe('ended');
    expect(said.dataset.tabState).toBe('ended');
    // the tab's own ink, never the waiting gold
    expect(said.style.color).toBe('inherit');
    expect(aiBadge()!.getAttribute('data-ring')).toBe('idle');
    expect(aiBadge()!.getAttribute('data-ring-spin')).toBe('false');
    expect(tabText()).toBe('acme');
  });

  it('a document or diff tab has no state at all', async () => {
    await mount('notes.md', { title: 'notes.md' }, 'doc-1');
    expect(host.querySelector<HTMLElement>('.identity-tab')!.dataset.waitState).toBeUndefined();
    expect(host.querySelector('[data-tab-state]')).toBeNull();
  });
});

describe('closing a tab: the ✕ and a middle-click are one routine (issue 619)', () => {
  beforeEach(async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    document.body.innerHTML = '';
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    close.mockReset();
    sessionStore.setSessions([]);
    await initI18nForTests();
  });

  afterEach(async () => {
    if (root) {
      const r = root;
      root = null;
      await act(async () => r.unmount());
    }
    vi.unstubAllGlobals();
    sessionStore.setSessions([]);
  });

  const tab = (): HTMLElement => host.querySelector<HTMLElement>('.identity-tab')!;
  /** a mouse event on the tab, with the button that made it */
  function mouse(type: string, button: number, target: Element = tab()): MouseEvent {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, button });
    act(() => void target.dispatchEvent(e));
    return e;
  }
  const confirmSays = (answer: boolean): ReturnType<typeof vi.fn> => {
    const confirm = vi.fn(() => answer);
    vi.stubGlobal('confirm', confirm);
    return confirm;
  };

  it('a middle-click on a session tab ASKS, exactly as the ✕ does, and closes on yes', async () => {
    const confirm = confirmSays(true);
    await mount('acme', { cardId: 'c1', title: 'acme', folder: 'C:\\Projects\\acme' });
    mouse('auxclick', 1);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(String(confirm.mock.calls[0][0])).toContain('acme');
    expect(close).toHaveBeenCalledTimes(1);

    // the ✕ says the same words and does the same thing
    act(() => host.querySelector<HTMLButtonElement>('button:not([data-dismiss-waiting])')!.click());
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(confirm.mock.calls[1][0]).toBe(confirm.mock.calls[0][0]);
    expect(close).toHaveBeenCalledTimes(2);
  });

  it('⚠️ saying no to the question leaves the session running', async () => {
    confirmSays(false);
    await mount('acme', { cardId: 'c1', title: 'acme', folder: 'C:\\Projects\\acme' });
    mouse('auxclick', 1);
    expect(close).not.toHaveBeenCalled();
  });

  it('a document or diff tab closes on a middle-click with no question', async () => {
    const confirm = confirmSays(true);
    await mount('Changes — acme', { folder: 'C:\\Projects\\acme' });
    mouse('auxclick', 1);
    expect(confirm).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('a middle-click on the ✕ itself closes once, not twice', async () => {
    confirmSays(true);
    await mount('Changes — acme', { folder: 'C:\\Projects\\acme' });
    mouse('auxclick', 1, host.querySelector<HTMLButtonElement>('button:not([data-dismiss-waiting])')!);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('does nothing in the drop-down of tabs that did not fit: its row would be left behind', async () => {
    confirmSays(true);
    await act(async () => {
      root!.render(
        <IdentityTab
          {...panelProps('Changes — acme', { folder: 'C:/Projects/acme' })}
          {...({ tabLocation: 'headerOverflow' } as object)}
        />
      );
    });
    mouse('auxclick', 1);
    expect(close).not.toHaveBeenCalled();
    // the ✕ in that row still works
    act(() => host.querySelector<HTMLButtonElement>('button:not([data-dismiss-waiting])')!.click());
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('the RIGHT button does not close: that one is the context menu', async () => {
    confirmSays(true);
    await mount('Changes — acme', { folder: 'C:\\Projects\\acme' });
    mouse('auxclick', 2);
    expect(close).not.toHaveBeenCalled();
  });

  it('pressing the middle button does not close; only the click it completes does', async () => {
    confirmSays(true);
    await mount('Changes — acme', { folder: 'C:\\Projects\\acme' });
    const press = mouse('mousedown', 1);
    expect(close).not.toHaveBeenCalled();
    // and the press is swallowed, so Windows does not start its autoscroll
    expect(press.defaultPrevented).toBe(true);
  });

  it('the LEFT press is left alone: it is how a tab is dragged', async () => {
    await mount('Changes — acme', { folder: 'C:\\Projects\\acme' });
    expect(mouse('mousedown', 0).defaultPrevented).toBe(false);
  });

  it('the middle-click’s own default is cancelled: Linux does not paste into what is behind', async () => {
    confirmSays(true);
    await mount('Changes — acme', { folder: 'C:\\Projects\\acme' });
    expect(mouse('auxclick', 1).defaultPrevented).toBe(true);
  });
});
