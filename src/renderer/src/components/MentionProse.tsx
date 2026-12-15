// The user's words in a sent message, with each verified mention drawn as a
// chip (issue 1705). `lib/mention-chips.ts` decides what is a mention; this
// draws it. With no verified brief on the message it renders the text exactly
// as it was, so an ordinary prompt is untouched.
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
  if (parts === null) return <>{text}</>;
  return (
    <>
      {parts.map((p) =>
        p.kind === 'text' ? (
          <React.Fragment key={`t${p.at}`}>{p.text}</React.Fragment>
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
