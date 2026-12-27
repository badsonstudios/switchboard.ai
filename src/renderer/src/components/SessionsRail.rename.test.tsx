// @vitest-environment jsdom
// What the rail's rename field will and will not commit (#294).
//
// The field committed its draft verbatim, and main only length-caps a title, so
// `''` was a legal session name. Every display site downstream grew its own
// "empty counts as absent" rule to survive it (#250/#264) — but the rail row
// renders the raw title, so an erased name left the session anonymous in the
// exact place you would go to fix it. The rule now lives once, at the commit.
//
// Driven through the real component rather than a extracted predicate: the
// claim is about what the Enter key does to the store, and the interesting part
// is that a rejected commit ends the edit rather than trapping the user in it.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { SessionsRail } from './SessionsRail';
import { uiDelete } from '../lib/ui-state';
import { RailSession } from '../model/types';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
const noop = (): void => {};

const sessions: RailSession[] = [{ id: 'c1', title: 'switchboard', status: 'idle' }];
/** The rail carrying one session, reporting every rename it is asked to make. */
async function mountRail(
  renames: Array<[string, string]>,
  pinned: ReadonlySet<string> = new Set()
): Promise<HTMLElement> {
  // the host is reused on a second call, so a test can change what the rail
  // is handed without tearing the first render down
  const host = root ? document.body.querySelector<HTMLElement>('[data-test-host]')! : newHost();
  await act(async () => {
    root!.render(
      <SessionsRail
        sessions={sessions}
        needing={new Set<string>()}
        selectedId="c1"
        palette={['var(--status-working)']}
        onRename={(id, title) => renames.push([id, title])}
        onFocus={noop}
        onDiff={noop}
        onClose={noop}
        pinned={pinned}
        onTogglePin={noop}
        plainOrder={[]}
        onReorder={noop}
      />
    );
  });
  return host;
}

function newHost(): HTMLElement {
  const host = document.createElement('div');
  host.dataset.testHost = '';
  document.body.appendChild(host);
  root = createRoot(host);
  return host;
}

/** open the rename field the way a user does — double-click the row */
async function openField(host: HTMLElement): Promise<HTMLInputElement> {
  const row = host.querySelector<HTMLElement>('.rail-row')!;
  await act(async () => {
    row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  });
  return host.querySelector<HTMLInputElement>('.rail-row input')!;
}

/**
 * Type into a CONTROLLED input. Assigning `.value` skips React's own value
 * tracker, which then decides nothing changed and swallows the `input` event —
 * so the write has to go through the prototype setter the tracker patched over.
 */
async function type(field: HTMLInputElement, text: string): Promise<void> {
  // Kept as the DESCRIPTOR: `PropertyDescriptor.set` is declared a METHOD in
  // lib.es5.d.ts, so pulling it out into a variable is `unbound-method` (#255
  // T4). Calling through it with an explicit `this` is the same write.
  const valueProp = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!;
  await act(async () => {
    valueProp.set!.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function press(field: HTMLInputElement, key: string): Promise<void> {
  await act(async () => {
    field.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
}

beforeAll(async () => {
  await initI18nForTests();
});

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  uiDelete(['railCollapsed', 'railWidth']);
  (window as unknown as { switchboard: unknown }).switchboard = {
    events: { ack: () => Promise.resolve(), dismiss: () => Promise.resolve() },
  };
});

afterEach(async () => {
  if (root) {
    const r = root;
    root = null;
    await act(async () => r.unmount());
  }
});

describe('the rail rename field (issue 294)', () => {
  it('keeps what was typed when the row is moved under it (issue 1143)', async () => {
    // A row is unmounted and remounted when its list re-parents it, and that
    // needs no gesture from the user: here the session becomes pinned, which
    // lifts its row into the sticky block. The draft is the RAIL's for exactly
    // this reason. Kept in the row, it would come back as the old name, and
    // Enter would commit that.
    const renames: Array<[string, string]> = [];
    const host = await mountRail(renames);
    const field = await openField(host);
    await type(field, 'half typ');

    await mountRail(renames, new Set(['c1']));

    expect(host.querySelector('[data-pinned-block] .rail-row input')).not.toBeNull();
    const moved = host.querySelector<HTMLInputElement>('.rail-row input')!;
    expect(moved.value).toBe('half typ');
    await press(moved, 'Enter');
    expect(renames).toEqual([['c1', 'half typ']]);
  });

  it('commits a real name', async () => {
    const renames: Array<[string, string]> = [];
    const host = await mountRail(renames);
    const field = await openField(host);
    expect(field.value).toBe('switchboard');

    await type(field, 'renamed');
    await press(field, 'Enter');

    expect(renames).toEqual([['c1', 'renamed']]);
  });

  it('refuses an empty commit and leaves the name that was there', async () => {
    const renames: Array<[string, string]> = [];
    const host = await mountRail(renames);
    const field = await openField(host);

    await type(field, '');
    await press(field, 'Enter');

    expect(renames).toEqual([]);
    // the edit still ENDS — a rejection the user cannot dismiss is a trap, and
    // the row underneath still carries the name it had
    expect(host.querySelector('.rail-row input')).toBeNull();
    expect(host.querySelector('.rail-row')!.textContent).toContain('switchboard');
  });

  it('refuses a whitespace-only commit for the same reason', async () => {
    const renames: Array<[string, string]> = [];
    const host = await mountRail(renames);
    const field = await openField(host);

    await type(field, '   \t ');
    await press(field, 'Enter');

    expect(renames).toEqual([]);
    expect(host.querySelector('.rail-row input')).toBeNull();
  });

  it('trims what it does commit, so "blank" is one rule and not two', async () => {
    const renames: Array<[string, string]> = [];
    const host = await mountRail(renames);
    const field = await openField(host);

    await type(field, '  spaced out  ');
    await press(field, 'Enter');

    expect(renames).toEqual([['c1', 'spaced out']]);
  });

  it('still abandons on Escape without committing anything', async () => {
    const renames: Array<[string, string]> = [];
    const host = await mountRail(renames);
    const field = await openField(host);

    await type(field, 'never mind');
    await press(field, 'Escape');

    expect(renames).toEqual([]);
    expect(host.querySelector('.rail-row input')).toBeNull();
  });
});
