// @vitest-environment jsdom
// Issue 2198: the one session row, drawn in the three looks of the list.
//
// One component knows what state a row is in, and each look says it with other
// means. So every state is asked of every look here, and the question is the
// same one: can it be read without colour, and does a screen reader get it?
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import i18next from 'i18next';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { SessionRow } from './SessionRow';
import { NEED_KINDS, mostUrgent, needKind } from './NeedMark';
import { ListLookContext, LIST_LOOKS, type ListLook } from '../lib/list-look';
import { attentionPaint, presentStatus } from '../lib/rail-view';
import type { RailSession } from '../model/types';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
const noop = (): void => {};
type RowProps = React.ComponentProps<typeof SessionRow>;
const NONE = { needs: 0, crashed: 0, looping: 0, waiting: 0 };

const session = (status: RailSession['status'], over: Partial<RailSession> = {}): RailSession => ({
  id: 'c1',
  title: 'switchboard',
  status,
  taskLabel: 'Fix the export',
  ...over,
});

async function mountRow(look: ListLook, over: Partial<RowProps>): Promise<HTMLElement> {
  if (root) await act(async () => root!.unmount());
  document.body.innerHTML = '';
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <ListLookContext.Provider value={{ look }}>
        <SessionRow
          session={session('idle')}
          selected={false}
          pinned={false}
          waiting={0}
          editing={false}
          draft=""
          onDraftChange={noop}
          onFocus={noop}
          onClose={noop}
          onRename={noop}
          onStartRename={noop}
          onEndRename={noop}
          {...over}
        />
      </ListLookContext.Provider>
    );
  });
  return host.querySelector<HTMLElement>('.rail-row')!;
}

const q = (row: HTMLElement, sel: string): HTMLElement | null => row.querySelector<HTMLElement>(sel);
const spoken = (row: HTMLElement): string => q(row, '.rail-row-open')!.getAttribute('aria-label')!;

beforeAll(async () => {
  await initI18nForTests();
});
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
});

const STATES = [
  'starting',
  'working',
  'background',
  'needs-permission',
  'needs-input',
  'done',
  'idle',
  'suspended',
  'ended',
  'not-started',
  'crashed',
] as const;

describe.each(LIST_LOOKS)('a row in the %s look', (look) => {
  it.each(STATES)('%s: the word is in the row and in what a screen reader says', async (status) => {
    const row = await mountRow(look, { session: session(status as RailSession['status']) });
    const word = i18next.t(presentStatus(status).labelKey);
    const shown = q(row, '[data-rail-state="c1"]')!;
    expect(shown.textContent).not.toBe('');
    // only one look leaves a word out of sight, for only one state, and then the tooltip has it
    const quiet = look === 'column' && status === 'working';
    expect(shown.dataset.quiet).toBe(quiet ? 'true' : undefined);
    if (quiet) expect(row.title.split('\n')).toContain(shown.textContent);
    expect(spoken(row)).toContain(word);
  });

  it.each([
    ['needs-permission', 'approval'],
    ['needs-input', 'question'],
    ['crashed', 'crashed'],
    ['idle', 'other'],
    ['done', 'other'],
  ] as const)('%s, counted: a mark whose shape is its own (%s)', async (status, kind) => {
    const row = await mountRow(look, { session: session(status), call: 'needs' });
    expect(row.dataset.needsYou).toBe('true');
    const mark = q(row, '[data-need-mark]');
    if (look === 'boxed') {
      expect(mark).toBeNull();
      expect(q(row, '[data-accent-bar]')).not.toBeNull();
      return;
    }
    expect(mark!.dataset.needMark).toBe(kind);
    expect(mark!.getAttribute('aria-hidden')).toBe('true');
    expect(row.dataset.need).toBe(kind);
    // the mark is never the only thing that says it
    expect(q(row, '[data-rail-state="c1"]')!.dataset.quiet).toBeUndefined();
  });

  it('nobody is needed: no mark', async () => {
    for (const status of STATES) {
      const row = await mountRow(look, { session: session(status as RailSession['status']) });
      expect(q(row, '[data-need-mark]'), status).toBeNull();
    }
  });

  it('finished and not looked at yet is lit, and is not a demand', async () => {
    const row = await mountRow(look, { session: session('done'), finished: true });
    expect(row.dataset.finished).toBe('true');
    expect(row.dataset.needsYou).toBe('false');
    expect(q(row, '[data-need-mark]')).toBeNull();
  });

  it('the open session says so, and only Status column has a notch', async () => {
    const row = await mountRow(look, { selected: true });
    expect(row.dataset.selected).toBe('true');
    expect(q(row, '[data-row-notch]') !== null).toBe(look === 'column');
    expect(q(await mountRow(look, {}), '[data-row-notch]')).toBeNull();
  });

  it('keeps the pin, the badge, the notes and the close button, and what they are called', async () => {
    const row = await mountRow(look, { pinned: true, waiting: 3 });
    expect(q(row, '[data-rail-waiting="c1"]')!.textContent).toBe('3');
    expect(row.dataset.pinned).toBe('true');
    expect(q(row, `[title="${i18next.t('rail.pinnedHint')}"]`)).not.toBeNull();
    expect(q(row, `[aria-label="${i18next.t('rail.closeSession')}"]`)).not.toBeNull();
    expect(q(row, '[data-rail-label="c1"]')!.textContent).toBe('Fix the export');
  });

  it('a session folded away: a glyph instead of the dashed edge, and the same tooltip', async () => {
    const row = await mountRow(look, { folded: true });
    expect(row.dataset.folded).toBe('true');
    expect(row.title).toContain(i18next.t('strip.pillFoldedHint'));
    expect(q(row, '[data-away-glyph]') !== null).toBe(look !== 'boxed');
  });

  it('the drop line is there on the side it lands on', async () => {
    for (const edge of ['before', 'after'] as const) {
      const row = await mountRow(look, { dropEdge: edge });
      expect(q(row, `[data-drop-line="${edge}"]`)).not.toBeNull();
    }
  });

  it('a row can be renamed: the field stands where the name did', async () => {
    const row = await mountRow(look, { editing: true, draft: 'new name' });
    expect(q(row, 'input')!.getAttribute('value')).toBe('new name');
    expect(q(row, '[data-rail-title]')).toBeNull();
  });

  it('what a boxed row says about itself with style is not on the others', async () => {
    const row = await mountRow(look, { session: session('working'), selected: true });
    const boxed = look === 'boxed';
    expect(row.style.background !== '').toBe(boxed);
    expect(row.style.borderRadius !== '').toBe(boxed);
    expect(q(row, '[data-accent-bar]') !== null).toBe(boxed);
  });
});

describe('what the two looks with no boxes leave out', () => {
  it('no task yet: Boxed holds the line open with a dash, the others have one line', async () => {
    const none = session('idle', { taskLabel: undefined });
    expect(q(await mountRow('boxed', { session: none }), '[data-rail-label="c1"]')!.textContent).toBe('—');
    for (const look of ['tree', 'column'] as const) {
      expect(q(await mountRow(look, { session: none }), '[data-rail-label="c1"]')).toBeNull();
    }
  });

  it('a folded row wears the mark of what is folded under it', async () => {
    for (const look of ['tree', 'column'] as const) {
      const row = await mountRow(look, { hides: { calls: NONE, need: 'question' } as unknown as RowProps['hides'] });
      expect(q(row, '[data-need-mark]')!.dataset.needMark, look).toBe('question');
    }
  });

  it('its own reason goes first when it is the more urgent one', async () => {
    const row = await mountRow('tree', {
      session: session('needs-permission'),
      call: 'needs',
      hides: { calls: NONE, need: 'question' } as unknown as RowProps['hides'],
    });
    expect(q(row, '[data-need-mark]')!.dataset.needMark).toBe('approval');
  });

  it('with no list around it a row is Boxed: the strip’s drop-down lists draw it too', async () => {
    const host = document.createElement('div');
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <SessionRow
          session={session('needs-input')} call="needs" selected={false} pinned={false} waiting={0}
          editing={false} draft="" onDraftChange={noop} onFocus={noop} onClose={noop} onRename={noop}
          onStartRename={noop} onEndRename={noop}
        />
      );
    });
    expect(host.querySelector('[data-need-mark]')).toBeNull();
    expect(host.querySelector('[data-accent-bar]')).not.toBeNull();
  });
});

describe('the mark', () => {
  it('goes to a row that is counted, and to no other', () => {
    expect(needKind(attentionPaint('needs-permission', undefined))).toBeUndefined();
    expect(needKind(attentionPaint('done', undefined, true))).toBeUndefined();
    expect(needKind(attentionPaint('needs-permission', 'needs'))).toBe('approval');
    expect(needKind(attentionPaint('needs-input', 'needs'))).toBe('question');
    expect(needKind(attentionPaint('crashed', 'crashed'))).toBe('crashed');
    expect(needKind(attentionPaint('working', 'looping'))).toBe('other');
    // a review that came back only waits for you: the word says it (issue 2341)
    expect(needKind(attentionPaint('done', 'waiting'))).toBeUndefined();
  });

  it('for several sessions is the most urgent one’s', () => {
    expect(mostUrgent([undefined, 'other', 'question', 'crashed'])).toBe('question');
    expect(mostUrgent([undefined])).toBeUndefined();
    expect([...NEED_KINDS]).toEqual(['approval', 'question', 'crashed', 'other']);
  });

  it('has four shapes in Tree lines and one flag with four signs in Status column', async () => {
    const paths = async (look: ListLook): Promise<string[][]> => {
      const out: string[][] = [];
      for (const [s, call] of [['needs-permission', 'needs'], ['needs-input', 'needs'], ['crashed', 'crashed'], ['working', 'looping']] as const) {
        const row = await mountRow(look, { session: session(s), call });
        out.push([...q(row, '[data-need-mark]')!.querySelectorAll('path')].map((p) => p.getAttribute('d')!));
      }
      return out;
    };
    const tree = await paths('tree');
    const column = await paths('column');
    expect(new Set(tree.map((p) => p[0])).size).toBe(4);
    expect(new Set(column.map((p) => p[0])).size).toBe(1);
    for (const set of [tree, column]) expect(new Set(set.map((p) => p[1])).size).toBe(4);
  });
});
