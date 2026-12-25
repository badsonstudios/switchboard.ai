// The prompt box folds while an answer waits in a short pane (#1777).
//
// THE PROBLEM. Since #1751 a question panel (or a permission bar) docked in a
// short pane shrinks and scrolls instead of being clipped. In the owner's own
// layout, two sessions stacked in a 700px window, the card's column is about
// 200px; the strip above the conversation and the conversation's floor take
// about 32 of it, and the prompt box kept its full ~73px, so the panel was
// squeezed to its floor and showed about one answer at a time. The prompt box
// is the one thing in that column the session is NOT waiting on.
//
// THE RULE. While a panel or bar is docked, and the room it would get with the
// prompt box at its FULL height is under the question panel's own tight
// threshold (`TIGHT_PX`, #1751: the height below which that panel is "being
// squeezed"), the prompt box folds to one quiet line. No second number: a pane
// is short here exactly when it would leave the panel tight.
//
// WHY THE ROOM AT FULL HEIGHT, AND NOT THE PANEL'S OWN HEIGHT. Two reasons,
// both measured in thought before code:
//
// 1. The panel's height is a function of the fold. Fold the box and the panel
//    grows; test the panel's height again and it may no longer be tight, so the
//    box unfolds, the panel shrinks, and round it goes. The room computed here
//    is made of terms the fold cannot move: the column's height, the chrome
//    above the conversation, the conversation's floor, and the box's LAST FULL
//    height (remembered while folded, never re-read from the folded box).
// 2. A short panel is not a squeezed one. A one-question panel with two
//    options is under 180px in a tall pane, and so is a Bash permission bar;
//    folding the box there would change a pane of normal height, which the
//    issue rules out. The room in a tall pane is hundreds of pixels whatever
//    the panel's own size.
//
// Pure arithmetic plus one column walk, kept out of the component so the rule
// can be pinned in a unit test (jsdom has no layout, so the walk is tested with
// stated heights).

/**
 * The marker on whatever docks an answer above the prompt box: the question
 * panel and the permission bar both carry it. One attribute, so the walk below
 * does not need to know either component's test ids.
 */
export const DOCKED_ANSWER_ATTR = 'data-docked-answer';

/**
 * The marker on what gives up its height to everything else in the column: the
 * strip of worker sessions' requests (issue 2195). It arrives while the user is
 * writing to the PM session, so the prompt box counts it as nothing: neither
 * its fold nor its height may depend on it.
 */
export const YIELDS_ROOM_ATTR = 'data-yields-room';

/** The column's heights, each one a term the fold cannot move. */
export interface AnswerRoomParts {
  /** the card column's visible height */
  column: number;
  /** everything else docked in the column: the strip above the conversation,
   *  the jump-to-latest strip, the session note, the working banner */
  chrome: number;
  /** the least the conversation can be squeezed to (its padding and border) */
  feedFloor: number;
  /** the prompt box at its full, unfolded height */
  composer: number;
}

/** The room the docked panel or bar gets once everything else has had its share. */
export function answerRoom(p: AnswerRoomParts): number {
  return p.column - p.chrome - p.feedFloor - p.composer;
}

/**
 * Should the prompt box fold? Only for a room that was actually measured
 * (`undefined` means "no answer docked" or "the column is not laid out", and
 * both mean no), and only under `tightPx`.
 */
export function foldsForAnswer(room: number | undefined, tightPx: number): boolean {
  return room !== undefined && room < tightPx;
}

/**
 * Walk the column the prompt box sits in and say how much room its docked
 * answer would get with the box at `composerFull`.
 *
 * `undefined` when there is nothing to measure: no parent, a column with no
 * height (a hidden tab measures 0 and would fold every box in it), or no
 * docked answer in the column at all.
 *
 * `edges` reads an element's block padding plus border, which is the
 * conversation's floor: it is `flex: 1` with `min-block-size: 0`, so it gives
 * up everything but those.
 */
export function measureAnswerRoom(
  own: HTMLElement,
  composerFull: number,
  edges: (el: HTMLElement) => number
): number | undefined {
  const column = own.parentElement;
  if (!column || column.clientHeight === 0) return undefined;
  let chrome = 0;
  let feedFloor = 0;
  let answer = false;
  for (let i = 0; i < column.children.length; i += 1) {
    const el = column.children[i] as HTMLElement;
    if (el === own || el.hasAttribute(YIELDS_ROOM_ATTR)) continue;
    if (el.hasAttribute('data-feed-region')) {
      feedFloor = edges(el);
    } else if (el.hasAttribute(DOCKED_ANSWER_ATTR)) {
      answer = true;
    } else {
      chrome += el.offsetHeight;
    }
  }
  if (!answer) return undefined;
  return answerRoom({ column: column.clientHeight, chrome, feedFloor, composer: composerFull });
}
