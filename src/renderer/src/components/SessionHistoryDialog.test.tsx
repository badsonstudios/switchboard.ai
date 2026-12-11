// @vitest-environment jsdom
// The session-history picker (P2-E20-01, §5.33).
//
// This file owns what only a RENDERED picker can answer: that a row's
// description is shown the way its SOURCE deserves (a first prompt is the
// user's own words and is quoted; a title is not), that a conversation another
// card already holds is visible but inert, that an unreadable directory says so
// instead of rendering as an empty folder, and that a refusal — which resolves
// TRUTHY (#440) — never paints as a listing.
//
// The listing rules themselves live in `main/transcripts/history.ts` and are
// tested there; nothing here re-asserts them.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { createRoot, Root } from 'react-dom/client';
import { act, Profiler } from 'react';
import {
  SessionHistoryDialog,
  HistoryPick,
  STOP_ARM_MS,
  resetHistoryTabForTests,
} from './SessionHistoryDialog';
import { registerPromptPort } from '../lib/prompt-port';
import type { PromptEntry } from '../lib/prompt-history';
import { initI18nForTests } from '../i18n/test-i18n';
import i18next, { type TFunction } from 'i18next';
import { goneFolderQuestion } from '../lib/history-gone';
import { ipcRefusal } from '../../../shared/ipc/refusal';
import type { ConversationHistory, ConversationRow } from '../../../shared/session-history';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let host: HTMLDivElement;
let root: Root;
// `unknown`, not `ConversationHistory`: half these cases hand the component
// something that is NOT a listing — a broker refusal — which is the point.
let answer: unknown;
let calls: Array<{ scope: string; folder?: string }>;

function row(over: Partial<ConversationRow> = {}): ConversationRow {
  return {
    nativeId: 'conv-1',
    folder: 'C:/work/app',
    description: 'Fix the login redirect',
    descriptionFrom: 'title',
    lastActiveMs: Date.now(),
    claimed: false,
    ...over,
  };
}

function installBridge(): void {
  (window as unknown as { switchboard: unknown }).switchboard = {
    transcripts: {
      history: (req: { scope: string; folder?: string }) => {
        calls.push(req);
        return Promise.resolve(answer);
      },
    },
  };
}

async function mount(
  props: Partial<Parameters<typeof SessionHistoryDialog>[0]> = {}
): Promise<{ picked: HistoryPick[]; closed: number; fresh: number }> {
  const picked: HistoryPick[] = [];
  const state = { closed: 0, fresh: 0 };
  await act(async () => {
    root.render(
      <SessionHistoryDialog
        open
        folder="C:/work/app"
        onClose={() => (state.closed += 1)}
        onPick={(p) => picked.push(p)}
        {...props}
      />
    );
  });
  await settle();
  return { picked, get closed() { return state.closed; }, get fresh() { return state.fresh; } };
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function click(el: Element | null): Promise<void> {
  expect(el, 'element to click').not.toBeNull();
  await act(async () => {
    (el as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await settle();
}

async function type(value: string): Promise<void> {
  const input = host.querySelector<HTMLInputElement>('[data-history-search]')!;
  await act(async () => {
    // React keeps a value TRACKER per input and skips the change when the DOM
    // value it reads matches what it last wrote — so assigning `.value` plainly
    // updates the box and fires nothing. Going through the prototype's own
    // setter is what moves the tracker with it. `Reflect.apply` rather than
    // `.call`, so the setter is never referenced as an unbound method.
    // A DOM prototype ACCESSOR, not a class method: there is no instance to
    // bind it to, and `Reflect.apply` supplies the receiver explicitly on the
    // line below, so the rule's hazard (a method losing its `this`) cannot
    // occur. The directive has to be the LAST comment line before the code —
    // continuing the justification underneath it aims it at a comment.
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (setter) Reflect.apply(setter, input, [value]);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle();
}

async function press(key: string): Promise<void> {
  const dialog = host.querySelector<HTMLElement>('[data-history-dialog]')!;
  await act(async () => {
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
  await settle();
}

const rows = (): HTMLElement[] => Array.from(host.querySelectorAll<HTMLElement>('[data-history-row]'));
const text = (): string => host.textContent ?? '';

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  calls = [];
  answer = { status: 'ok', rows: [row()], truncated: false } satisfies ConversationHistory;
  installBridge();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe('SessionHistoryDialog', () => {
  it('opens on the FOLDER scope — the CLI picker default, and the reason the common case is short', async () => {
    await mount();
    expect(calls).toEqual([{ scope: 'folder', folder: 'C:/work/app' }]);
    expect(rows()).toHaveLength(1);
  });

  it('shows a title as-is and a first prompt in quotation marks', async () => {
    answer = {
      status: 'ok',
      truncated: false,
      rows: [
        row({ nativeId: 'a', description: 'Fix the login redirect', descriptionFrom: 'title' }),
        row({ nativeId: 'b', description: 'why is the build slow', descriptionFrom: 'prompt' }),
      ],
    } satisfies ConversationHistory;
    await mount();
    // The distinction is the point: one is Claude's summary of the conversation,
    // the other is the user's own opening words.
    expect(text()).toContain('Fix the login redirect');
    expect(text()).toContain('“why is the build slow”');
    expect(text()).not.toContain('“Fix the login redirect”');
  });

  it('says so in words when a conversation has neither a title nor an opening prompt', async () => {
    answer = {
      status: 'ok',
      truncated: false,
      rows: [row({ description: '', descriptionFrom: 'none' })],
    } satisfies ConversationHistory;
    await mount();
    expect(text()).toContain('no title or opening prompt');
  });

  it('a conversation another card holds is SHOWN, disabled, and cannot be picked', async () => {
    // Shown rather than hidden: hiding it sends the user hunting for a
    // conversation that is on screen behind them. Inert rather than openable:
    // plain `--resume` appends, so two cards would write one file.
    answer = {
      status: 'ok',
      truncated: false,
      rows: [row({ claimed: true })],
    } satisfies ConversationHistory;
    const h = await mount();
    const only = rows()[0];
    expect(only.getAttribute('aria-disabled')).toBe('true');
    expect(text()).toContain('already open');
    await click(only);
    expect(h.picked).toEqual([]);
  });

  it("opened from a card, asks for that card's marks and shows them (#1550)", async () => {
    answer = {
      status: 'ok',
      truncated: false,
      rows: [
        row({ nativeId: 'left', description: '/start-ticket SK-950', descriptionFrom: 'prompt', here: 'left' }),
        row({ nativeId: 'now', claimed: true, here: 'current' }),
        row({ nativeId: 'twin', description: '/start-ticket SK-955', descriptionFrom: 'prompt' }),
      ],
    } satisfies ConversationHistory;
    const h = await mount({ cardId: 'card-1' });
    expect(calls).toEqual([{ scope: 'folder', folder: 'C:/work/app', cardId: 'card-1' }]);
    const [left, now, twin] = rows();
    expect(left.querySelector('[data-history-here="left"]')?.textContent).toBe('you were just here');
    // the card's own conversation says so, instead of the "some other card" words
    expect(now.querySelector('[data-history-here="current"]')?.textContent).toBe('open in this card');
    expect(now.textContent).not.toContain('already open');
    expect(twin.querySelector('[data-history-here]')).toBeNull();
    // the way back is a normal, pickable row
    await click(left);
    expect(h.picked.map((p) => p.nativeId)).toEqual(['left']);
  });

  it('picking one answers with the conversation AND its own folder', async () => {
    // Its own folder, not the picker's: once the list is widened, the row's
    // folder is the one the new card has to open in.
    answer = {
      status: 'ok',
      truncated: false,
      rows: [row({ nativeId: 'conv-9', folder: 'D:/elsewhere/api' })],
    } satisfies ConversationHistory;
    const h = await mount();
    await click(rows()[0]);
    expect(h.picked).toMatchObject([{ nativeId: 'conv-9', folder: 'D:/elsewhere/api' }]);
  });

  it('a double-click anywhere in it is not the card header`s maximize (issue 1695)', async () => {
    // The dialog is drawn inside the card header, whose double-click maximizes
    // the card and folds every other one away. The header skips a double-click
    // whose target sits inside `[data-no-maximize]`; a row is a plain `div`, so
    // without the marker a double-clicked row picked AND maximized.
    await mount();
    const scrim = host.firstElementChild as HTMLElement;
    const dialog = host.querySelector<HTMLElement>('[data-history-dialog]')!;
    for (const el of [rows()[0], dialog, scrim]) {
      expect(el.closest('[data-no-maximize]'), el.tagName).not.toBeNull();
    }
    // …and the header's "double-click to maximize" tooltip is not inherited
    expect(scrim.getAttribute('title')).toBe('');
  });

  it('a REFUSED pick keeps the search — it is forgotten when the dialog closes, not before (#1099)', async () => {
    answer = {
      status: 'ok',
      truncated: false,
      rows: [
        row({ nativeId: 'a', description: 'Fix the login redirect' }),
        row({ nativeId: 'b', description: 'Rewrite the migration' }),
      ],
    } satisfies ConversationHistory;
    const search = (): string => host.querySelector<HTMLInputElement>('[data-history-search]')!.value;
    const h = await mount();
    await type('migra');
    await click(rows()[0]);
    expect(h.picked).toMatchObject([{ nativeId: 'b', folder: 'C:/work/app' }]);
    // The parent did not close it — main refused — and says why. The search and
    // the one row it left are exactly where they were.
    await mount({ notice: 'This session is in the middle of something.' });
    expect(host.querySelector('[data-history-notice]')?.textContent).toContain('in the middle of something');
    expect(search()).toBe('migra');
    expect(rows()).toHaveLength(1);
    // …and a pick that DID close it leaves nothing behind for the next opening.
    await mount({ open: false });
    await mount();
    expect(search()).toBe('');
    expect(rows()).toHaveLength(2);
  });

  it('an unreadable or over-large directory REPORTS ITSELF rather than looking empty', async () => {
    // §5.33: a list that quietly omits what you wanted is worse than one that
    // admits its limit.
    answer = {
      status: 'unknown',
      reason: '/projects/app: 6259 entries is past the 500 this will scan',
    } satisfies ConversationHistory;
    await mount();
    expect(text()).toContain('past the 500');
    expect(text()).not.toContain('No previous conversations');
    expect(rows()).toHaveLength(0);
  });

  it('a REFUSAL never paints as a listing (#440 — a refusal resolves truthy)', async () => {
    // The brand is truthy, so a component reading the answer without `answered`
    // would render it as an object with no rows and call the folder empty.
    answer = ipcRefusal('transcripts:history', 'capability-not-held');
    await mount();
    expect(text()).toContain("couldn't be opened");
    expect(rows()).toHaveLength(0);
  });

  it('typing filters the answer it already has, and says when nothing matches', async () => {
    answer = {
      status: 'ok',
      truncated: false,
      rows: [
        row({ nativeId: 'a', description: 'Fix the login redirect' }),
        row({ nativeId: 'b', description: 'Rewrite the migration' }),
      ],
    } satisfies ConversationHistory;
    await mount();
    await type('migra');
    expect(rows()).toHaveLength(1);
    expect(text()).toContain('Rewrite the migration');
    // filtering must not re-scan the disk
    expect(calls).toHaveLength(1);
    await type('zzz');
    expect(rows()).toHaveLength(0);
    expect(text()).toContain('Nothing matches');
  });

  it('the scope toggle re-asks for ALL projects, and rows then carry their folder', async () => {
    await mount();
    expect(host.querySelector('[data-history-folder]')).toBeNull();
    answer = {
      status: 'ok',
      truncated: false,
      rows: [row({ folder: 'D:/elsewhere/api' })],
    } satisfies ConversationHistory;
    await click(host.querySelector('[data-history-scope]'));
    expect(calls[1]).toEqual({ scope: 'all', folder: 'C:/work/app' });
    expect(host.querySelector('[data-history-folder]')?.textContent).toBe('D:/elsewhere/api');
  });

  it('a truncated answer says the list has an end — it is not a refusal', async () => {
    answer = { status: 'ok', truncated: true, rows: [row()] } satisfies ConversationHistory;
    await mount();
    expect(host.querySelector('[data-history-truncated]')).not.toBeNull();
  });

  it('an empty folder says so plainly', async () => {
    answer = { status: 'ok', truncated: false, rows: [] } satisfies ConversationHistory;
    await mount();
    expect(text()).toContain('No previous conversations in this folder');
  });

  it('Escape closes, and Enter opens the selected row', async () => {
    const h = await mount();
    await press('Escape');
    expect(h.closed).toBe(1);
    const h2 = await mount();
    await press('Enter');
    expect(h2.picked).toHaveLength(1);
  });

  it('carries listbox semantics, which the composer popup still lacks (#828)', async () => {
    await mount();
    const list = host.querySelector('[data-history-rows]')!;
    expect(list.getAttribute('role')).toBe('listbox');
    expect(rows()[0].getAttribute('role')).toBe('option');
    expect(rows()[0].getAttribute('aria-selected')).toBe('true');
    const input = host.querySelector('[data-history-search]')!;
    expect(input.getAttribute('role')).toBe('combobox');
    // the IDREF must resolve to the row, and must not be a stable published name
    const active = input.getAttribute('aria-activedescendant')!;
    expect(active).not.toBe('');
    // An attribute selector rather than `#id`: `useId` produces `:r0:`-shaped
    // ids, which are not valid CSS identifiers, and jsdom has no `CSS.escape`.
    expect(host.querySelector(`[id="${active}"]`)).toBe(rows()[0]);
  });

  describe('a fresh list is highlighted at its top IN THE RENDER THAT SHOWS IT (#1320)', () => {
    // The highlight used to go back to the top in an EFFECT after the list
    // changed, which is one render late: the render that first showed a shorter
    // list still carried the old index. Hover a lower row (that sets the index),
    // type, press Enter quickly — on a loaded machine the Enter landed in that
    // gap, read past the end of the list, and the pick was dropped without a
    // word. Under `act` the gap is closed before any key can be pressed, so the
    // thing pinned here is the state of EVERY commit, caught as it is made: a
    // Profiler's `onRender` runs in the commit, after the DOM has been written.
    // jsdom has no layout, so no `scrollIntoView` — which a highlight that moves
    // off the first row calls. Absent, not stubbed elsewhere: put back after.
    beforeEach(() => {
      Element.prototype.scrollIntoView = (): void => {};
    });
    afterEach(() => {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    });
    const twoRows = (): ConversationHistory => ({
      status: 'ok',
      truncated: false,
      rows: [
        row({ nativeId: 'a', description: 'Fix the login redirect' }),
        row({ nativeId: 'b', description: 'Rewrite the migration' }),
      ],
    });
    /** for each commit: how many rows, and which of them is highlighted */
    let commits: Array<{ rows: number; selected: number[] }>;
    const record = (): void => {
      const now = rows();
      commits.push({
        rows: now.length,
        selected: now.flatMap((r, i) => (r.getAttribute('aria-selected') === 'true' ? [i] : [])),
      });
    };
    async function mountProfiled(): Promise<void> {
      commits = [];
      await act(async () => {
        root.render(
          <Profiler id="history" onRender={record}>
            <SessionHistoryDialog open folder="C:/work/app" onClose={() => {}} onPick={() => {}} />
          </Profiler>
        );
      });
      await settle();
    }
    const hover = async (el: HTMLElement): Promise<void> => {
      await act(async () => {
        el.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
      });
    };
    /** every commit that shows rows highlights exactly one, and it is one that exists */
    const neverUnhighlighted = (): void => {
      for (const c of commits) if (c.rows > 0) expect(c.selected, JSON.stringify(commits)).toHaveLength(1);
    };

    it('typing: the first render of the shorter list already highlights its top row', async () => {
      answer = twoRows();
      await mountProfiled();
      await hover(rows()[1]);
      expect(rows()[1].getAttribute('aria-selected')).toBe('true');
      commits = [];
      // 'migra' leaves ONE row: the old index (1) is past its end
      await type('migra');
      expect(commits.length).toBeGreaterThan(0);
      expect(commits[0]).toEqual({ rows: 1, selected: [0] });
      neverUnhighlighted();
    });

    it('typing a query that keeps both rows starts at the top too, not at the hovered one', async () => {
      answer = twoRows();
      await mountProfiled();
      await hover(rows()[1]);
      commits = [];
      // 'r' matches both: an index still in range was the OTHER half of the bug —
      // Enter would have opened the hovered row instead of the best match
      await type('r');
      expect(commits[0]).toEqual({ rows: 2, selected: [0] });
    });

    // (The old effect happened to survive this one — the list empties while the
    // new scope loads, and the index was reset in that gap. Pinned so a change
    // to how a scope switch loads cannot reopen it.)
    it('the scope toggle, and the new answer it brings, start at the top as well', async () => {
      answer = twoRows();
      await mountProfiled();
      await hover(rows()[1]);
      commits = [];
      answer = { status: 'ok', truncated: false, rows: [row({ nativeId: 'z', folder: 'D:/elsewhere/api' })] };
      await click(host.querySelector('[data-history-scope]'));
      expect(rows()).toHaveLength(1);
      neverUnhighlighted();
    });
  });
});

describe('a pick that needs a yes first (#1127)', () => {
  // The card's session is working. Opening the conversation here stops it, so
  // the picker asks — and the whole safety of asking is which answer is the
  // easy one.
  const question = (over: Partial<{ onConfirm: () => void; onCancel: () => void }> = {}) => ({
    title: 'Stop this session?',
    message: 'This session is working. Opening “Second” here stops it.',
    confirmLabel: 'Stop it and open that conversation',
    cancelLabel: 'Cancel',
    onConfirm: () => {},
    onCancel: () => {},
    ...over,
  });
  const ask = (): HTMLElement | null => host.querySelector<HTMLElement>('[data-history-confirm]');
  const cancel = (): HTMLButtonElement => host.querySelector<HTMLButtonElement>('[data-history-confirm-cancel]')!;
  const ok = (): HTMLButtonElement => host.querySelector<HTMLButtonElement>('[data-history-confirm-ok]')!;
  const twoRows = (): void => {
    answer = {
      status: 'ok',
      truncated: false,
      rows: [row({ nativeId: 'a', description: 'First' }), row({ nativeId: 'b', description: 'Second' })],
    } satisfies ConversationHistory;
  };

  it('asks in the dialog, as an alert dialog with a short NAME and the stakes as its description', async () => {
    twoRows();
    await mount({ confirm: question() });
    expect(ask()?.getAttribute('role')).toBe('alertdialog');
    expect(ask()?.getAttribute('aria-modal')).toBe('true');
    // a question, then what is at stake — not one long sentence as the name
    expect(ask()?.getAttribute('aria-label')).toBe('Stop this session?');
    const described = ask()!.getAttribute('aria-describedby')!;
    expect(host.querySelector(`[id="${described}"]`)?.textContent).toContain('This session is working');
    expect(cancel().textContent).toBe('Cancel');
    expect(ok().textContent).toBe('Stop it and open that conversation');
  });

  // ⚠️ THE DOUBLE-CLICK. A pick is very often a double-click, main answers a
  // busy pick at once, and the question is drawn where the list was — so the
  // second click lands on whatever appeared under the pointer.
  describe('a second click that was meant for the list', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());
    const advance = async (ms: number): Promise<void> => {
      await act(async () => {
        vi.advanceTimersByTime(ms);
      });
    };

    it('cannot press "Stop it" until the question has been up long enough to be read', async () => {
      twoRows();
      let stopped = 0;
      await mount({ confirm: question({ onConfirm: () => (stopped += 1) }) });
      expect(ok().disabled).toBe(true);
      // a click on a disabled button is not a click
      ok().click();
      expect(stopped).toBe(0);

      await advance(STOP_ARM_MS - 1);
      expect(ok().disabled).toBe(true);
      await advance(2);
      expect(ok().disabled).toBe(false);
      ok().click();
      expect(stopped).toBe(1);
    });

    it('Cancel is live at once — only the destructive answer waits', async () => {
      twoRows();
      let cancelled = 0;
      await mount({ confirm: question({ onCancel: () => (cancelled += 1) }) });
      expect(cancel().disabled).toBe(false);
      cancel().click();
      expect(cancelled).toBe(1);
    });

    it('starts the wait again for every question, not once per dialog', async () => {
      twoRows();
      await mount({ confirm: question() });
      await advance(STOP_ARM_MS + 1);
      expect(ok().disabled).toBe(false);
      await mount({});
      await mount({ confirm: question() });
      expect(ok().disabled).toBe(true);
    });
  });

  it('takes the LIST away while it asks — there is no row for a stray click to pick instead', async () => {
    twoRows();
    await mount({ confirm: question() });
    const list = host.querySelector<HTMLElement>('[data-history-rows]')!;
    expect(list.style.display).toBe('none');
    // ...and the two controls beside it are out of reach, rather than live with dead keys
    expect(host.querySelector<HTMLInputElement>('[data-history-search]')!.disabled).toBe(true);
    await mount({});
    expect(host.querySelector<HTMLElement>('[data-history-rows]')!.style.display).not.toBe('none');
    expect(host.querySelector<HTMLInputElement>('[data-history-search]')!.disabled).toBe(false);
  });

  it('hands the row`s own description up with the pick, so the question can name it', async () => {
    twoRows();
    const h = await mount();
    await click(rows()[1]);
    expect(h.picked).toEqual([{ nativeId: 'b', folder: 'C:/work/app', description: 'Second' }]);
  });

  it('a HELD Enter is one pick, not a stream of them', async () => {
    twoRows();
    const h = await mount();
    const dialog = host.querySelector<HTMLElement>('[data-history-dialog]')!;
    await act(async () => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      for (let i = 0; i < 5; i += 1) {
        dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, repeat: true }));
      }
    });
    expect(h.picked).toHaveLength(1);
  });

  it('a click outside while it is asking closes the picker — which the caller reads as "no"', async () => {
    twoRows();
    const h = await mount({ confirm: question() });
    await act(async () => {
      host.firstElementChild!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(h.closed).toBe(1);
  });

  it('⚠️ puts the focus on CANCEL — the Enter that made the pick must not also answer it', async () => {
    twoRows();
    await mount();
    expect(ask()).toBeNull();
    await mount({ confirm: question() });
    expect(document.activeElement).toBe(cancel());
  });

  it('Cancel is listed first, so it is also the first one Tab reaches', async () => {
    twoRows();
    await mount({ confirm: question() });
    const buttons = [...ask()!.querySelectorAll('button')];
    expect(buttons[0]).toBe(cancel());
    expect(buttons[1]).toBe(ok());
  });

  it('each button does its own thing, once', async () => {
    twoRows();
    const calls: string[] = [];
    vi.useFakeTimers();
    try {
      await mount({
        confirm: question({ onConfirm: () => calls.push('yes'), onCancel: () => calls.push('no') }),
      });
      await act(async () => {
        vi.advanceTimersByTime(STOP_ARM_MS + 1);
      });
      cancel().click();
      ok().click();
    } finally {
      vi.useRealTimers();
    }
    expect(calls).toEqual(['no', 'yes']);
  });

  // (`press` dispatches on the dialog ROOT, so what these two pin is the list's
  // keys standing down. That Enter on the FOCUSED Cancel button cancels is a
  // native activation jsdom does not perform — `e2e/session-history.spec.ts`
  // holds that one, with a real keyboard.)
  it('while it is asking, Enter does NOT pick the highlighted row from under the question', async () => {
    twoRows();
    const h = await mount({ confirm: question() });
    await press('Enter');
    await press('ArrowDown');
    await press('Enter');
    expect(h.picked).toEqual([]);
  });

  it('Escape answers the question "no" — it does not close the whole picker', async () => {
    twoRows();
    let cancelled = 0;
    const h = await mount({ confirm: question({ onCancel: () => (cancelled += 1) }) });
    await press('Escape');
    expect(cancelled).toBe(1);
    expect(h.closed).toBe(0);
  });

  it('gives the focus back to the search box when the answer was no', async () => {
    twoRows();
    await mount({ confirm: question() });
    expect(document.activeElement).toBe(cancel());
    await mount({});
    expect(ask()).toBeNull();
    expect(document.activeElement).toBe(host.querySelector('[data-history-search]'));
  });

  it('keeps the search and the list exactly as they were while it asks', async () => {
    twoRows();
    await mount();
    await type('Sec');
    await mount({ confirm: question() });
    expect(host.querySelector<HTMLInputElement>('[data-history-search]')!.value).toBe('Sec');
    expect(rows()).toHaveLength(1);
  });

  it('with no question, the keys are the list`s again', async () => {
    twoRows();
    const h = await mount();
    await press('Enter');
    expect(h.picked).toHaveLength(1);
  });
});

describe('two kinds of history behind one button (#1237)', () => {
  // The owner, the day the prompt list shipped behind its own small button:
  // "I don't see any icon for that." So it is a tab of THIS window.
  const PROMPTS: PromptEntry[] = [
    { seq: 30, text: 'Write the release notes', recall: 'Write the release notes', command: false },
    { seq: 10, text: 'Fix the tail-pin gesture', recall: 'Fix the tail-pin gesture', command: false },
  ];
  const tab = (id: string): HTMLButtonElement =>
    host.querySelector<HTMLButtonElement>(`[data-history-tab="${id}"]`)!;
  const tabs = (): HTMLButtonElement[] => [...host.querySelectorAll<HTMLButtonElement>('[data-history-tab]')];
  const promptRows = (): HTMLElement[] => [...host.querySelectorAll<HTMLElement>('[data-prompt-history-row]')];
  const filter = (): HTMLInputElement => host.querySelector<HTMLInputElement>('[data-prompt-history-filter]')!;
  const search = (): HTMLInputElement => host.querySelector<HTMLInputElement>('[data-history-search]')!;
  const conversations = (): HTMLElement => host.querySelector<HTMLElement>('[data-history-panel="conversations"]')!;
  const oneRow = (): void => {
    answer = { status: 'ok', truncated: false, rows: [row()] } satisfies ConversationHistory;
  };
  let jump: ReturnType<typeof vi.fn<(seq: number) => boolean>>;
  let recall: ReturnType<typeof vi.fn<(text: string) => void>>;
  let release: () => void;

  beforeEach(() => {
    resetHistoryTabForTests();
    jump = vi.fn<(seq: number) => boolean>(() => true);
    recall = vi.fn<(text: string) => void>();
    release = registerPromptPort('s1', {
      jumpToAgent: () => false,
      prompts: () => PROMPTS,
      truncated: () => false,
      jump,
      recall,
    });
  });
  afterEach(() => release());

  it('the + session picker has NO tabs: there is no session yet to have prompts', async () => {
    await mount();
    expect(tabs()).toHaveLength(0);
    expect(host.querySelector('[data-history-dialog]')!.getAttribute('aria-label')).toBe('Previous conversations');
  });

  it('from a card: two tabs, Conversations first and showing, the keyboard in its search', async () => {
    oneRow();
    await mount({ promptSession: 's1' });
    expect(tabs().map((b) => b.textContent)).toEqual(['Conversations', 'Prompts']);
    expect(tabs().map((b) => b.getAttribute('aria-selected'))).toEqual(['true', 'false']);
    expect(host.querySelector('[data-history-dialog]')!.getAttribute('aria-label')).toBe('History');
    expect(rows()).toHaveLength(1);
    expect(host.querySelector('[data-prompt-history]')).toBeNull();
    expect(document.activeElement).toBe(search());
  });

  it('Prompts lists what you sent, with the keyboard in ITS filter; the conversations wait, unchanged', async () => {
    oneRow();
    await mount({ promptSession: 's1' });
    await type('Fix');
    await click(tab('prompts'));
    expect(promptRows().map((r) => r.querySelector('.prompt-history-text')!.textContent)).toEqual([
      'Write the release notes',
      'Fix the tail-pin gesture',
    ]);
    expect(document.activeElement).toBe(filter());
    // hidden, not thrown away: the search typed there is still there
    expect(conversations().style.display).toBe('none');
    await click(tab('conversations'));
    expect(conversations().style.display).not.toBe('none');
    expect(search().value).toBe('Fix');
    expect(document.activeElement).toBe(search());
  });

  it('a prompt GOES to it and shuts the window, and picks no conversation', async () => {
    oneRow();
    const h = await mount({ promptSession: 's1' });
    await click(tab('prompts'));
    await click(promptRows()[1].querySelector('[data-prompt-history-jump]'));
    expect(jump).toHaveBeenCalledWith(10);
    expect(h.closed).toBe(1);
    expect(h.picked).toEqual([]);
  });

  it('a prompt that is no longer loaded cannot be gone to: the window stays', async () => {
    jump.mockReturnValue(false);
    const h = await mount({ promptSession: 's1' });
    await click(tab('prompts'));
    await click(promptRows()[0].querySelector('[data-prompt-history-jump]'));
    expect(jump).toHaveBeenCalledWith(30);
    expect(h.closed).toBe(0);
  });

  it('Use again shuts the window and hands the text to the prompt box', async () => {
    const h = await mount({ promptSession: 's1' });
    await click(tab('prompts'));
    await click(promptRows()[0].querySelector('[data-prompt-history-recall]'));
    expect(recall).toHaveBeenCalledWith('Write the release notes');
    expect(h.closed).toBe(1);
  });

  it('⚠️ Enter and the arrows on the Prompts tab do NOT pick a conversation from the hidden list', async () => {
    oneRow();
    const h = await mount({ promptSession: 's1' });
    await click(tab('prompts'));
    await press('ArrowDown');
    await press('Enter');
    expect(h.picked).toEqual([]);
  });

  it('Escape closes the window from the Prompts tab too', async () => {
    const h = await mount({ promptSession: 's1' });
    await click(tab('prompts'));
    await press('Escape');
    expect(h.closed).toBe(1);
  });

  it('the arrow keys move along the tabs, and the keyboard STAYS on the tabs', async () => {
    oneRow();
    const h = await mount({ promptSession: 's1' });
    const arrow = async (from: HTMLElement, key: string): Promise<void> => {
      await act(async () => {
        from.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      });
      await settle();
    };
    await arrow(tab('conversations'), 'ArrowRight');
    expect(tab('prompts').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tab('prompts'));
    await arrow(tab('prompts'), 'ArrowLeft');
    expect(tab('conversations').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tab('conversations'));
    // ...and Enter with the keyboard on a tab is the tab's, never a pick
    await arrow(tab('conversations'), 'Enter');
    expect(h.picked).toEqual([]);
    // one Tab stop: only the chosen tab is in the Tab order
    expect(tabs().map((b) => b.tabIndex)).toEqual([0, -1]);
  });

  it('opens on the tab last used', async () => {
    await mount({ promptSession: 's1' });
    await click(tab('prompts'));
    await mount({ promptSession: 's1', open: false });
    await mount({ promptSession: 's1' });
    expect(tab('prompts').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(filter());
  });

  it('a session with no conversation view still has the tab, and the tab says why it is empty', async () => {
    await mount({ promptSession: 'nobody-published-this' });
    await click(tab('prompts'));
    expect(promptRows()).toHaveLength(0);
    expect(text()).toContain('not showing its conversation');
    // ⚠️ THE KEYBOARD IS STILL IN THE WINDOW. Its box is disabled and cannot
    // take it; left on the hidden search box, or outside, Escape would be dead.
    expect(document.activeElement).toBe(tab('prompts'));
    // ...and Escape, pressed where the keyboard actually IS, closes it
    const h = await mount({ promptSession: 'nobody-published-this' });
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(h.closed).toBe(1);
  });

  it('a session with nothing to list never OPENS on Prompts, and does not forget that you use it', async () => {
    oneRow();
    await mount({ promptSession: 's1' });
    await click(tab('prompts'));
    await mount({ promptSession: 's1', open: false });
    // a card that is showing its terminal: the list you came for, not an apology
    await mount({ promptSession: 'nobody-published-this' });
    expect(tab('conversations').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(search());
    await mount({ promptSession: 'nobody-published-this', open: false });
    // back on a card that has prompts: still the tab last used
    await mount({ promptSession: 's1' });
    expect(tab('prompts').getAttribute('aria-selected')).toBe('true');
  });

  it('gives the keyboard back to what opened it, in the window it was opened from', async () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    await mount({ promptSession: 's1' });
    await click(tab('prompts'));
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0);
      return 0;
    });
    await press('Escape');
    expect(raf).toHaveBeenCalled();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('while a pick is being asked about, the tabs cannot be used', async () => {
    oneRow();
    await mount({
      promptSession: 's1',
      confirm: {
        title: 'Stop this session?',
        message: 'This session is working.',
        confirmLabel: 'Stop it',
        cancelLabel: 'Cancel',
        onConfirm: () => undefined,
        onCancel: () => undefined,
      },
    });
    expect(tabs().every((b) => b.disabled)).toBe(true);
  });
});

describe('a conversation whose folder is gone (#1643)', () => {
  it('is marked, and its pick carries where to reopen it', async () => {
    answer = {
      status: 'ok',
      rows: [row({ folderGone: true, reopenIn: 'C:/work/app', folder: 'C:/wt/gone' })],
      truncated: false,
    } satisfies ConversationHistory;
    const m = await mount();
    expect(host.querySelector('[data-history-gone]')?.textContent).toBe('folder removed');
    await click(rows()[0]);
    expect(m.picked).toEqual([
      expect.objectContaining({ nativeId: 'conv-1', folder: 'C:/wt/gone', folderGone: true, reopenIn: 'C:/work/app' }),
    ]);
  });

  it('the question offers the main folder and a folder of your choosing, both pressable at once', async () => {
    const reopened: string[] = [];
    let chose = 0;
    const pick = { nativeId: 'conv-1', folder: 'C:/wt/gone', description: 'Fix it', folderGone: true, reopenIn: 'C:/work/app' };
    const t = i18next.t.bind(i18next) as unknown as TFunction;
    await mount({
      confirm: goneFolderQuestion(pick, t, { reopen: (f) => reopened.push(f), choose: () => (chose += 1), cancel: () => {} }),
    });
    expect(text()).toContain('C:/wt/gone');
    const ok = host.querySelector<HTMLButtonElement>('[data-history-confirm-ok]')!;
    expect(ok.textContent).toBe('Reopen in app');
    expect(ok.disabled).toBe(false);
    await click(ok);
    expect(reopened).toEqual(['C:/work/app']);
    await click(host.querySelector('[data-history-confirm-alt]'));
    expect(chose).toBe(1);
  });

  it('with no suggestion, the only way forward is choosing a folder', async () => {
    let chose = 0;
    const t = i18next.t.bind(i18next) as unknown as TFunction;
    await mount({
      confirm: goneFolderQuestion({ nativeId: 'c', folder: 'C:/wt/gone', folderGone: true }, t, {
        reopen: () => {},
        choose: () => (chose += 1),
        cancel: () => {},
      }),
    });
    expect(host.querySelector('[data-history-confirm-alt]')).toBeNull();
    await click(host.querySelector('[data-history-confirm-ok]'));
    expect(chose).toBe(1);
  });
});

describe('pinned conversations (issue 1657)', () => {
  let pinCalls: Array<{ folder: string; nativeId: string; pinned: boolean }>;
  let pinAnswer: boolean | null;

  // a pin moves the highlight with the row, and that calls `scrollIntoView`,
  // which jsdom does not have (see the #1320 block above)
  afterEach(() => {
    delete (Element.prototype as Partial<Element>).scrollIntoView;
  });
  beforeEach(() => {
    Element.prototype.scrollIntoView = (): void => {};
    pinCalls = [];
    pinAnswer = true;
    const bridge = (window as unknown as { switchboard: { transcripts: Record<string, unknown> } }).switchboard;
    bridge.transcripts.pin = (req: { folder: string; nativeId: string; pinned: boolean }) => {
      pinCalls.push(req);
      return Promise.resolve(pinAnswer);
    };
  });

  const three = (): ConversationHistory => ({
    status: 'ok',
    rows: [
      row({ nativeId: 'newest', description: 'Newest thing' }),
      row({ nativeId: 'middle', description: 'Middle thing', pinned: true, pinnedAt: 20 }),
      row({ nativeId: 'oldest', description: 'Design thread', pinned: true, pinnedAt: 10 }),
    ],
    truncated: false,
  });
  const ids = (): string[] => rows().map((r) => r.dataset.historyRow ?? '');
  const pinnedIds = (): string[] =>
    Array.from(host.querySelectorAll<HTMLElement>('[data-history-pinned] [data-history-row]')).map(
      (r) => r.dataset.historyRow ?? ''
    );
  const pinButton = (id: string): HTMLButtonElement =>
    host.querySelector<HTMLButtonElement>(`[data-history-pin="${id}"]`)!;
  const highlighted = (): string | undefined =>
    rows().find((r) => r.getAttribute('aria-selected') === 'true')?.dataset.historyRow;

  async function key(k: string, init: KeyboardEventInit = {}): Promise<void> {
    const dialog = host.querySelector<HTMLElement>('[data-history-dialog]')!;
    await act(async () => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...init }));
    });
    await settle();
  }

  it('with nothing pinned, the list is drawn as it always was: no section, no heading', async () => {
    answer = {
      status: 'ok',
      rows: [row({ nativeId: 'a' }), row({ nativeId: 'b' })],
      truncated: false,
    } satisfies ConversationHistory;
    await mount();
    expect(ids()).toEqual(['a', 'b']);
    expect(host.querySelector('[data-history-pinned]')).toBeNull();
    expect(host.querySelector('[data-history-section]')).toBeNull();
    // no pin is showing until the pointer goes to a row, though the first row
    // is highlighted the moment the window opens
    expect(highlighted()).toBe('a');
    expect(pinButton('a').style.visibility).toBe('hidden');
    expect(pinButton('b').style.visibility).toBe('hidden');
    // ...and then only on the row under it
    await act(async () => {
      rows()[1].dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
    });
    expect(pinButton('a').style.visibility).toBe('hidden');
    expect(pinButton('b').style.visibility).toBe('visible');
  });

  const abc = (): ConversationHistory => ({
    status: 'ok',
    rows: [row({ nativeId: 'a' }), row({ nativeId: 'b' }), row({ nativeId: 'c' })],
    truncated: false,
  });

  it('the second click of a double-click on a pin does not open the row that slid under it', async () => {
    answer = abc();
    const m = await mount();
    // pinning `c` (the last row) moves it to the top, and `b` slides into
    // the place the pointer is still over
    await act(async () => {
      pinButton('c').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    });
    await settle();
    expect(ids()).toEqual(['c', 'a', 'b']);
    const under = rows()[2];
    await act(async () => {
      under.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    });
    await settle();
    expect(m.picked).toEqual([]);
    // an ordinary click on a row still opens it
    await click(under);
    expect(m.picked).toEqual([expect.objectContaining({ nativeId: 'b' })]);
  });

  it('a refused pin keeps the highlight on the conversation it is on', async () => {
    answer = abc();
    let refuse: (v: boolean | null) => void = () => {};
    const bridge = (window as unknown as { switchboard: { transcripts: Record<string, unknown> } }).switchboard;
    bridge.transcripts.pin = () => new Promise<boolean | null>((r) => (refuse = r));
    const m = await mount();
    // pin `c`: it moves to the top, and the highlight with it
    await act(async () => {
      pinButton('c').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    });
    await settle();
    expect(ids()).toEqual(['c', 'a', 'b']);
    expect(highlighted()).toBe('c');
    // main says no: it goes back to the bottom, and the highlight stays on it
    await act(async () => refuse(null));
    await settle();
    expect(ids()).toEqual(['a', 'b', 'c']);
    expect(highlighted()).toBe('c');
    await key('Enter');
    expect(m.picked).toEqual([expect.objectContaining({ nativeId: 'c' })]);
  });

  it('draws pinned rows first, under Pinned, in the order they were pinned; the rest stay newest-first', async () => {
    answer = three();
    await mount();
    expect(pinnedIds()).toEqual(['oldest', 'middle']);
    expect(ids()).toEqual(['oldest', 'middle', 'newest']);
    expect(host.querySelector('[data-history-section="pinned"]')?.textContent).toBe('Pinned');
    const group = host.querySelector('[data-history-pinned]')!;
    expect(group.getAttribute('role')).toBe('group');
    expect(group.getAttribute('aria-label')).toBe('Pinned');
    // a pinned row always shows its pin, pressed
    expect(pinButton('middle').style.visibility).toBe('visible');
    expect(pinButton('middle').getAttribute('aria-pressed')).toBe('true');
    expect(pinButton('newest').getAttribute('aria-pressed')).toBe('false');
  });

  it('a pinned row opens exactly as any row does: the top one is highlighted and Enter picks it', async () => {
    answer = three();
    const m = await mount();
    expect(highlighted()).toBe('oldest');
    await key('Enter');
    expect(m.picked).toEqual([expect.objectContaining({ nativeId: 'oldest', folder: 'C:/work/app' })]);
  });

  it('the search box filters the pinned rows too, and an emptied Pinned section goes away', async () => {
    answer = three();
    await mount();
    await type('Newest');
    expect(ids()).toEqual(['newest']);
    expect(host.querySelector('[data-history-pinned]')).toBeNull();
    await type('design');
    expect(pinnedIds()).toEqual(['oldest']);
  });

  it('the hover button pins without opening the row, and the highlight goes with the row', async () => {
    answer = {
      status: 'ok',
      rows: [row({ nativeId: 'a' }), row({ nativeId: 'b', description: 'B' })],
      truncated: false,
    } satisfies ConversationHistory;
    const m = await mount();
    await act(async () => {
      rows()[1].dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
    });
    await click(pinButton('b'));
    expect(m.picked).toEqual([]);
    expect(pinCalls).toEqual([{ folder: 'C:/work/app', nativeId: 'b', pinned: true }]);
    expect(pinnedIds()).toEqual(['b']);
    expect(ids()).toEqual(['b', 'a']);
    expect(highlighted()).toBe('b');
    // and back again
    await click(pinButton('b'));
    expect(pinCalls[1]).toEqual({ folder: 'C:/work/app', nativeId: 'b', pinned: false });
    expect(host.querySelector('[data-history-pinned]')).toBeNull();
    expect(ids()).toEqual(['a', 'b']);
  });

  it('a double-click on the pin is one toggle, not a pin and an unpin', async () => {
    answer = three();
    await mount();
    await act(async () => {
      pinButton('newest').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
      pinButton('newest').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    });
    await settle();
    expect(pinCalls).toEqual([{ folder: 'C:/work/app', nativeId: 'newest', pinned: true }]);
  });

  it('Ctrl+P pins the highlighted row, and again unpins it', async () => {
    answer = {
      status: 'ok',
      rows: [row({ nativeId: 'a' }), row({ nativeId: 'b' })],
      truncated: false,
    } satisfies ConversationHistory;
    await mount();
    await key('ArrowDown');
    await key('p', { ctrlKey: true });
    expect(pinCalls).toEqual([{ folder: 'C:/work/app', nativeId: 'b', pinned: true }]);
    expect(ids()).toEqual(['b', 'a']);
    expect(highlighted()).toBe('b');
    await key('p', { ctrlKey: true });
    expect(pinCalls[1]).toEqual({ folder: 'C:/work/app', nativeId: 'b', pinned: false });
    // a held key is one toggle; a plain p is typing, not pinning
    await key('p', { ctrlKey: true, repeat: true });
    await key('p');
    expect(pinCalls).toHaveLength(2);
  });

  it('the right-click menu pins, gives the keyboard back to the search, and its Escape closes only the menu', async () => {
    answer = three();
    const m = await mount();
    const target = rows().find((r) => r.dataset.historyRow === 'newest')!;
    await act(async () => {
      target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 40 }));
    });
    await settle();
    const menu = host.querySelector('[data-testid="history-row-menu"]');
    expect(menu).not.toBeNull();
    expect(highlighted()).toBe('newest');
    // Escape: the menu goes, the window stays
    await key('Escape');
    expect(host.querySelector('[data-testid="history-row-menu"]')).toBeNull();
    expect(m.closed).toBe(0);
    expect(document.activeElement).toBe(host.querySelector('[data-history-search]'));
    // again, and this time choose Pin
    await act(async () => {
      target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 40 }));
    });
    await settle();
    const item = host.querySelector<HTMLElement>('[data-group-menu-item="pin"]');
    expect(item?.textContent).toContain('Pin');
    await click(item);
    expect(pinCalls).toEqual([{ folder: 'C:/work/app', nativeId: 'newest', pinned: true }]);
    expect(host.querySelector('[data-testid="history-row-menu"]')).toBeNull();
    expect(m.picked).toEqual([]);
    expect(document.activeElement).toBe(host.querySelector('[data-history-search]'));
  });

  it('while its menu is open, Enter does not pick the highlighted row from under it', async () => {
    answer = three();
    const m = await mount();
    await act(async () => {
      rows()[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });
    await settle();
    await key('Enter');
    expect(m.picked).toEqual([]);
  });

  it('a pin main would not keep is put back', async () => {
    answer = three();
    pinAnswer = null;
    await mount();
    await click(pinButton('newest'));
    expect(pinCalls).toHaveLength(1);
    expect(pinnedIds()).toEqual(['oldest', 'middle']);
  });

  it('an unpin main would not keep is put back too, in its place', async () => {
    answer = three();
    pinAnswer = false;
    await mount();
    await click(pinButton('oldest'));
    expect(pinnedIds()).toEqual(['oldest', 'middle']);
  });

  it('a pinned row another card holds is still inert, and still unpinnable', async () => {
    answer = {
      status: 'ok',
      rows: [row({ nativeId: 'held', claimed: true, pinned: true, pinnedAt: 1 })],
      truncated: false,
    } satisfies ConversationHistory;
    const m = await mount();
    await click(rows()[0]);
    expect(m.picked).toEqual([]);
    await click(pinButton('held'));
    expect(pinCalls).toEqual([{ folder: 'C:/work/app', nativeId: 'held', pinned: false }]);
  });

  it('a pinned row whose folder is gone still carries where to reopen it', async () => {
    answer = {
      status: 'ok',
      rows: [row({ folderGone: true, reopenIn: 'C:/work/app', folder: 'C:/wt/gone', pinned: true, pinnedAt: 1 })],
      truncated: false,
    } satisfies ConversationHistory;
    const m = await mount();
    expect(host.querySelector('[data-history-pinned] [data-history-gone]')).not.toBeNull();
    await click(rows()[0]);
    expect(m.picked).toEqual([expect.objectContaining({ folderGone: true, reopenIn: 'C:/work/app' })]);
  });

  it('the pin button and the menu sit inside the no-maximize marker (issue 1695)', async () => {
    answer = three();
    await mount();
    expect(pinButton('newest').closest('[data-no-maximize]')).not.toBeNull();
    await act(async () => {
      rows()[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });
    await settle();
    expect(host.querySelector('[data-testid="history-row-menu"]')?.closest('[data-no-maximize]')).not.toBeNull();
  });
});

// Issue 1748: the sentence under the list is true, and a pin the CLI moved says where it lives
describe('what the list says about itself (issue 1748)', () => {
  const truncatedLine = (): string => host.querySelector('[data-history-truncated]')?.textContent ?? '';

  it('the count leaves out rows listed only because they are pinned', async () => {
    answer = {
      status: 'ok',
      truncated: true,
      rows: [
        row({ nativeId: 'a' }),
        row({ nativeId: 'b', pinned: true, pinnedAt: 1 }),
        row({ nativeId: 'old', pinned: true, pinnedAt: 2, pinnedExtra: true }),
      ],
    } satisfies ConversationHistory;
    await mount();
    expect(rows()).toHaveLength(3);
    expect(truncatedLine()).toBe('Showing the 2 most recent.');
  });

  it('says projects were skipped only when main says they were', async () => {
    answer = { status: 'ok', truncated: true, projectsSkipped: true, rows: [row()] } satisfies ConversationHistory;
    await mount();
    expect(truncatedLine()).toBe('Showing the 1 most recent. Some projects were skipped.');
  });

  it('a pinned row filed under another folder says where it is now; the others say nothing', async () => {
    answer = {
      status: 'ok',
      truncated: false,
      rows: [
        row({ nativeId: 'here' }),
        row({
          nativeId: 'moved',
          folder: 'C:/work/app/.claude/worktrees/probe',
          pinned: true,
          pinnedAt: 1,
          pinnedExtra: true,
          filedElsewhere: true,
        }),
      ],
    } satisfies ConversationHistory;
    await mount();
    const folders = Array.from(host.querySelectorAll('[data-history-folder]'));
    expect(folders.map((f) => f.textContent)).toEqual(['now in C:/work/app/.claude/worktrees/probe']);
    expect(host.querySelector('[data-history-row="moved"] [data-history-folder]')).not.toBeNull();
  });

  it('pinning such a row again pins it under the folder the list is about', async () => {
    Element.prototype.scrollIntoView = (): void => {};
    const pinCalls: Array<{ folder: string; nativeId: string; pinned: boolean }> = [];
    const bridge = (window as unknown as { switchboard: { transcripts: Record<string, unknown> } }).switchboard;
    bridge.transcripts.pin = (req: { folder: string; nativeId: string; pinned: boolean }) => {
      pinCalls.push(req);
      return Promise.resolve(true);
    };
    try {
      answer = {
        status: 'ok',
        truncated: false,
        rows: [
          row({
            nativeId: 'moved',
            folder: 'C:/work/app/.claude/worktrees/probe',
            pinned: true,
            pinnedAt: 1,
            pinnedExtra: true,
            filedElsewhere: true,
          }),
        ],
      } satisfies ConversationHistory;
      await mount();
      const pin = (): Element | null => host.querySelector('[data-history-pin="moved"]');
      await click(pin());
      await click(pin());
      expect(pinCalls).toEqual([
        // an unpin takes it out of every folder, whichever is named
        { folder: 'C:/work/app', nativeId: 'moved', pinned: false },
        { folder: 'C:/work/app', nativeId: 'moved', pinned: true },
      ]);
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });
});
