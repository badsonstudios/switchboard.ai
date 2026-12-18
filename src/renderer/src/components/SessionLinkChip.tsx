// A session's name drawn as a chip that goes to that session (issue 1705).
//
// Reusable on purpose: the mention chip in a sent message is the first user,
// and a session's name inside an AI reply (issue 1693) is meant to be the
// second. All the deciding — which card, has it exited, how to bring it
// forward — is `lib/session-link.ts`; this only draws the answer.
//
// THREE LOOKS:
//  - an open session: a real button, its colour dot and its name. Click or
//    Enter goes there (the app's own focus action, which raises a popped-out
//    window).
//  - an open card whose session has EXITED: still a button (the card is
//    there to go to), dimmed, and it says "exited" the way the `@` list does.
//  - no card (closed, or the name now fits none or several): plain text in
//    the same chip shape, not a button. Nothing to go to, so nothing to press.
//
// KEYBOARD: the conversation is one Tab stop and the arrow keys walk its
// controls (`lib/feed-keys.ts`). The chip is one of them — `tabIndex=-1` and
// `FEED_STOP_SELECTOR` names `button[data-session-chip]` — and Enter or Space
// presses it, as on any button.
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { openSessionLink, useSessionLink } from '../lib/session-link';

/** The attribute every chip carries: `open`, `exited` or `gone`. */
export const SESSION_CHIP_ATTR = 'data-session-chip';

export function SessionLinkChip({
  name,
  liveId,
  sent,
  via,
}: {
  /** the name to show — untrusted text, rendered as text */
  name: string;
  /** the live session id, when the caller knows it (the exact match) */
  liveId?: string;
  /** what actually went to the model in its place, said in the hover */
  sent?: string;
  /** which gesture this is, for the focus log */
  via: string;
}): React.JSX.Element {
  const { t } = useTranslation();
  const target = useSessionLink(name, liveId);
  const chip: React.CSSProperties = {
    display: 'inline',
    padding: '0 5px',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-chip)',
    background: 'var(--panel)',
    font: 'inherit',
    lineHeight: 'inherit',
    // INLINE, so it adds no height to the line; a name longer than the pane
    // breaks inside the chip rather than running out of the message
    overflowWrap: 'anywhere',
  };
  const dot = (
    <span
      aria-hidden="true"
      style={{
        display: 'inline-block',
        inlineSize: 7,
        blockSize: 7,
        marginInlineEnd: 4,
        borderRadius: '50%',
        verticalAlign: 'middle',
        background: target?.accent ?? 'var(--faint)',
      }}
    />
  );
  const sentNote = sent === undefined ? '' : ` ${t('feedView.sessionLink.sentAs', { sent })}`;
  if (target === null) {
    return (
      <span
        {...{ [SESSION_CHIP_ATTR]: 'gone' }}
        title={t('feedView.sessionLink.gone', { name }) + sentNote}
        style={{ ...chip, color: 'var(--muted)' }}
      >
        {dot}
        <span>{name}</span>
      </span>
    );
  }
  const exited = target.exited;
  return (
    <button
      type="button"
      {...{ [SESSION_CHIP_ATTR]: exited ? 'exited' : 'open' }}
      // a control inside a block: it owns its own click (feed-blocks' NO_TOGGLE)
      data-no-toggle=""
      tabIndex={-1}
      title={t(exited ? 'feedView.sessionLink.goExited' : 'feedView.sessionLink.go', { name: target.title }) + sentNote}
      onClick={(e) => {
        e.stopPropagation();
        openSessionLink(target.cardId, via);
      }}
      style={{ ...chip, cursor: 'pointer', color: exited ? 'var(--muted)' : 'var(--text)' }}
    >
      {dot}
      {/* in its own span so Ctrl+F may mark it (issue 2001; see MentionProse) */}
      <span>{name}</span>
      {exited && (
        <span style={{ marginInlineStart: 4, fontSize: '0.85em', color: 'var(--muted)' }}>
          {t('feedView.sessionLink.exited')}
        </span>
      )}
    </button>
  );
}
