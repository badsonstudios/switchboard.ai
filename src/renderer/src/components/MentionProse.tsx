// The user's words in a sent message, with each verified mention drawn as a
// chip (issue 1705). `lib/mention-chips.ts` decides what is a mention; this
// draws it.
//
// EVERY STRETCH OF WORDS IS ITS OWN <span>, and that is what lets Ctrl+F mark
// them (issue 2001). Find's marks split a text node only where React keeps no
// reference to it: an element whose ONE child is that text, which React sets
// as a prop (`lib/feed-marks.ts`, `acceptsMark`). Bare text beside a chip is a
// tracked React child, and splitting one detaches it. The span is inline and
// unstyled, so it changes nothing on screen.
import * as React from 'react';
import { mentionParts, type MentionBrief } from '../lib/mention-chips';
import { SessionLinkChip } from './SessionLinkChip';

export function MentionProse({
  text,
  briefs,
}: {
  text: string;
  briefs: readonly MentionBrief[];
}): React.JSX.Element {
  const parts = React.useMemo(() => mentionParts(text, briefs), [text, briefs]);
  if (parts === null) return <span>{text}</span>;
  return (
    <>
      {parts.map((p) =>
        p.kind === 'text' ? (
          <span key={`t${p.at}`}>{p.text}</span>
        ) : (
          <SessionLinkChip
            key={`m${p.at}`}
            name={p.name}
            sent={p.sent}
            via="mention-chip"
            {...(p.brief.liveId === undefined ? {} : { liveId: p.brief.liveId })}
          />
        )
      )}
    </>
  );
}
