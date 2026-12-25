// @vitest-environment jsdom
// #1777: the prompt box folds while an answer waits in a short pane.
//
// What is pinned here is the RULE, with the heights stated: jsdom lays nothing
// out, so the column walk is fed `clientHeight` / `offsetHeight` by hand. The
// geometry a real window gives is `e2e/question-short-pane.spec.ts`'s.
//
// The numbers are the owner's layout as measured on the dev desktop for #1751:
// a 200px card column, a ~20px strip above the conversation, the
// conversation's 12px of padding, and a ~73px prompt box.
import { describe, it, expect } from 'vitest';
import { answerRoom, DOCKED_ANSWER_ATTR, foldsForAnswer, measureAnswerRoom, YIELDS_ROOM_ATTR } from './composer-fold';

const TIGHT = 180; // QuestionPanel's TIGHT_PX, passed in as the app does

describe('answerRoom / foldsForAnswer', () => {
  it('folds in the owner short pane: the panel would get about 95px', () => {
    const room = answerRoom({ column: 200, chrome: 20, feedFloor: 12, composer: 73 });
    expect(room).toBe(95);
    expect(foldsForAnswer(room, TIGHT)).toBe(true);
  });

  it('does not fold in a pane of normal height, however small the panel itself is', () => {
    // a tall pane: the room is what the column has, not what the panel wants
    const room = answerRoom({ column: 560, chrome: 20, feedFloor: 12, composer: 73 });
    expect(foldsForAnswer(room, TIGHT)).toBe(false);
  });

  it('the boundary is the tight threshold itself: room AT it is not tight', () => {
    expect(foldsForAnswer(180, TIGHT)).toBe(false);
    expect(foldsForAnswer(179.5, TIGHT)).toBe(true);
  });

  it('nothing measured means no fold', () => {
    expect(foldsForAnswer(undefined, TIGHT)).toBe(false);
  });

  it('a taller draft leaves less room, and so folds sooner', () => {
    const one = answerRoom({ column: 300, chrome: 20, feedFloor: 12, composer: 73 });
    const five = answerRoom({ column: 300, chrome: 20, feedFloor: 12, composer: 143 });
    expect(foldsForAnswer(one, TIGHT)).toBe(false);
    expect(foldsForAnswer(five, TIGHT)).toBe(true);
  });
});

/** a div with a stated layout height */
function sized(height: number, attrs: Record<string, string> = {}): HTMLDivElement {
  const el = document.createElement('div');
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  Object.defineProperty(el, 'offsetHeight', { configurable: true, value: height });
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: height });
  return el;
}

/** the card column as FeedView builds it: strip, conversation, answer, composer */
function column(opts: { height: number; answer?: boolean; extra?: number }) {
  const col = sized(opts.height);
  col.append(sized(20)); // the verbosity strip above the conversation
  col.append(sized(400, { 'data-feed-region': '' })); // its own height must not count
  if (opts.extra) col.append(sized(opts.extra)); // e.g. the jump-to-latest strip
  // the answer's own height must not count either: it is what the fold moves
  if (opts.answer !== false) col.append(sized(94, { [DOCKED_ANSWER_ATTR]: '' }));
  const own = sized(42); // the box as it is NOW (folded); the full height is passed
  col.append(own);
  return own;
}

const edges = (el: HTMLElement) => (el.hasAttribute('data-feed-region') ? 12 : 0);

describe('measureAnswerRoom', () => {
  it('counts the column, the chrome, the floor and the FULL composer, and nothing the fold moves', () => {
    expect(measureAnswerRoom(column({ height: 200 }), 73, edges)).toBe(95);
  });

  it('another docked strip is chrome', () => {
    expect(measureAnswerRoom(column({ height: 200, extra: 22 }), 73, edges)).toBe(73);
  });

  it('a strip that gives way to the message box is not chrome: a request of a worker session folds nothing (issue 2195)', () => {
    const col = column({ height: 200, extra: 22 });
    const strip = [...col.parentElement!.children].find((el) => (el as HTMLElement).offsetHeight === 22)!;
    strip.setAttribute(YIELDS_ROOM_ATTR, '');
    expect(measureAnswerRoom(col, 73, edges)).toBe(95);
  });

  it('no answer docked: nothing to fold for', () => {
    expect(measureAnswerRoom(column({ height: 200, answer: false }), 73, edges)).toBeUndefined();
  });

  it('a column with no height (a hidden tab) is not measured', () => {
    expect(measureAnswerRoom(column({ height: 0 }), 73, edges)).toBeUndefined();
  });

  it('no parent: not measured', () => {
    expect(measureAnswerRoom(document.createElement('div'), 73, edges)).toBeUndefined();
  });
});
