// The mark on a row that calls you for something you should not miss, in the two looks of the Sessions list that
// have no boxes (issue 2198, `lib/list-look`). There it stands in for the edge
// bar, the outline and the pulse round the row, so it has to be found without
// reading and without colour: each reason has a SHAPE and a character of its
// own. Tree lines draws it at the row's right edge, Status column as a flag
// that sticks out of the left one.
//
// Decoration to a screen reader: the row's name says the state, and the word
// is written beside it.
import React from 'react';
import type { AttentionPaint } from '../lib/rail-view';
import { useListLook } from '../lib/list-look';

/** What a row is marked for, most urgent first. `other`: a session going round in circles. */
export const NEED_KINDS = ['approval', 'question', 'crashed', 'other'] as const;
export type NeedKind = (typeof NEED_KINDS)[number];

/** The mark a row wears. None for what only waits for you (issue 2341): the word and the lit row say that. */
export function needKind(paint: AttentionPaint): NeedKind | undefined {
  if (!paint.call || paint.call === 'waiting') return undefined;
  if (paint.call === 'looping') return 'other';
  if (paint.token === 'needs-permission') return 'approval';
  if (paint.token === 'needs-input') return 'question';
  return paint.token === 'crashed' ? 'crashed' : 'other';
}

/** One mark for several sessions: the most urgent one's. */
export function mostUrgent(kinds: ReadonlyArray<NeedKind | undefined>): NeedKind | undefined {
  return NEED_KINDS.find((k) => kinds.includes(k));
}

const TOKEN: Readonly<Record<NeedKind, string>> = {
  approval: 'needs-permission',
  question: 'needs-input',
  crashed: 'crashed',
  other: 'waiting',
};

/** in a 16 by 16 box: a triangle, a disc, an octagon, a square */
const SHAPE: Readonly<Record<NeedKind, string>> = {
  approval: 'M8 .6 15.6 14.2a.9.9 0 0 1-.8 1.3H1.2a.9.9 0 0 1-.8-1.3Z',
  question: 'M8 .4a7.6 7.6 0 1 1 0 15.2A7.6 7.6 0 0 1 8 .4Z',
  crashed: 'M5 .6h6L15.4 5v6L11 15.4H5L.6 11V5Z',
  other: 'M2.5 1h11A1.5 1.5 0 0 1 15 2.5v11a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 1 13.5v-11A1.5 1.5 0 0 1 2.5 1Z',
};
/** the character, drawn as strokes: a letter would move with the font */
const SIGN: Readonly<Record<NeedKind, string>> = {
  approval: 'M8 5.6v4.2M8 12.3v.2',
  question: 'M5.9 6.1a2.15 2.15 0 1 1 3.3 1.8c-.8.5-1.2.9-1.2 1.7M8 12v.2',
  crashed: 'M5.5 5.5l5 5M10.5 5.5l-5 5',
  other: 'M4.8 8.2l2.3 2.3 4.2-4.8',
};

export function NeedMark(props: { kind: NeedKind }): React.JSX.Element | null {
  const { look } = useListLook();
  if (look === 'boxed') return null;
  const flag = look === 'column';
  return (
    <svg
      aria-hidden
      data-need-mark={props.kind}
      className="need-mark"
      width={flag ? 21 : 20}
      height={flag ? 18 : 20}
      viewBox={flag ? '0 0 21 18' : '0 0 16 16'}
      style={{
        ['--mark' as string]: `var(--status-${TOKEN[props.kind]})`,
        ['--mark-ink' as string]: `var(--status-${TOKEN[props.kind]}-ink)`,
      }}
    >
      <path className="need-shape" d={flag ? 'M0 0H13.2L21 9 13.2 18H0Z' : SHAPE[props.kind]} />
      <path className="need-sign" d={SIGN[props.kind]} transform={flag ? 'translate(-.4 .2) scale(1.06)' : undefined} />
    </svg>
  );
}
