// Messages from other sessions, waiting in this card's composer (P2-E11-05).
//
// §5.4: a sibling's `send_to_session` lands here as a highlighted "from
// @Session" block and is sent ONLY when the user presses Enter — with whatever
// they typed alongside it, through the composer's ordinary submit. This
// component renders and dismisses; it has no way to send, by design. The whole
// flow is in `lib/sibling-inbox.ts` and `main/sessions/delivery.ts`.
//
// Lives INSIDE the composer's root, above the attachment strip, for the reason
// the strip does: `roomForBox` counts everything in that root as chrome, so the
// textarea's height clamp measures against the room actually left.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { removeHeldMessages, useWaitingMessages, type HeldMessage } from '../lib/sibling-inbox';

/** Sender names shown before "and N others" on the waiting line. */
const NAMES_SHOWN = 2;

/**
 * "1 message waiting from api-refactor", on a card whose session is not
 * running (#1634: an ended card's panel, a suspended card's panel).
 *
 * The messages themselves are NOT shown here and nothing here can send them:
 * after the user resumes the session they appear in its composer, through the
 * component above, and only the user's Enter sends them. This line says they
 * are there, and offers the one thing that makes sense without a running
 * session — throwing them away.
 *
 * Observer-subscribed (`useWaitingMessages`), so it never tells a sender the
 * card's composer is on screen. Sender names are rendered as React text, never
 * markup: they came from another session.
 *
 * `button`: on a PM's card, the words of the button that starts it. A PM is never
 * "resumed" here: that is the word for paused work (issue 2380).
 */
export function WaitingOnClosedCard({ cardId, button }: { cardId: string | undefined; button?: string }): React.JSX.Element | null {
  const { t } = useTranslation();
  const waiting = useWaitingMessages(cardId);
  if (!cardId || waiting.length === 0) return null;
  const names = [...new Set(waiting.map((m) => m.from.name))];
  const shown = names.slice(0, NAMES_SHOWN).join(', ');
  const who =
    names.length > NAMES_SHOWN
      ? t('feedView.sibling.waitingOnCardMore', { names: shown, more: names.length - NAMES_SHOWN })
      : shown;
  const count = waiting.length;
  return (
    <div
      data-testid="card-waiting-messages"
      style={{
        border: '1px solid var(--link)',
        borderRadius: 8,
        background: 'color-mix(in srgb, var(--link) 10%, var(--panel))',
        padding: '6px 10px',
        marginBlockStart: 12,
        maxInlineSize: 260,
        marginInline: 'auto',
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
        alignItems: 'center',
      }}
    >
      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text)', overflowWrap: 'anywhere' }}>
        {t('feedView.sibling.waitingOnCard', { count, names: who })}
      </div>
      <div style={{ fontSize: 11, color: 'var(--muted)' }}>
        {button ? t('pm.closed.waiting', { count, button }) : t('feedView.sibling.waitingOnCardHint', { count })}
      </div>
      <button
        data-testid="card-waiting-discard"
        onClick={() => removeHeldMessages(cardId, waiting.map((m) => m.id))}
        aria-label={t('feedView.sibling.discardWaitingLabel', { count })}
        title={t('feedView.sibling.discardWaitingLabel', { count })}
        style={{
          background: 'transparent',
          // a fill-less button's edge is how you find it (#1209)
          border: '1px solid var(--control-edge)',
          borderRadius: 6,
          color: 'var(--muted)',
          cursor: 'pointer',
          fontSize: 11,
          padding: '2px 10px',
        }}
      >
        {t('feedView.sibling.discardWaiting', { count })}
      </button>
    </div>
  );
}

export function SiblingMessages({
  messages,
  onDismiss,
}: {
  messages: readonly HeldMessage[];
  onDismiss: (id: string) => void;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  if (messages.length === 0) return null;
  return (
    <div
      role="group"
      // NAMED FOR WHAT IT HOLDS (#799 review). A group holding only context the
      // user dragged is not "messages from other sessions", and that label is
      // the only thing a screen-reader user gets for the region.
      aria-label={t(
        messages.every((m) => m.kind === 'context')
          ? 'feedView.context.label'
          : 'feedView.sibling.label'
      )}
      data-sibling-messages=""
      style={{ display: 'flex', flexDirection: 'column', gap: 4 }}
    >
      {messages.map((m) => {
        // A CONTEXT BLOCK IS NOT A MESSAGE (P2-E11-10), and every line the user
        // reads has to say which they are looking at. Both wait the same way and
        // both go on the same Enter — what differs is where they came from:
        // another agent chose to send a message, while the user themselves
        // dragged this context across. Labelling the second as the first would
        // attribute the user's own gesture to a session that never asked.
        const isContext = m.kind === 'context';
        const ns = isContext ? 'feedView.context' : 'feedView.sibling';
        return (
        <div
          key={m.id}
          data-sibling-message={m.id}
          data-sibling-kind={isContext ? 'context' : 'sibling'}
          style={{
            // Highlighted, per §5.4 — and by an edge AND a wash, never the hue
            // alone (§5.32): the "From @…" line says what it is in words.
            border: '1px solid var(--link)',
            borderRadius: 8,
            background: 'color-mix(in srgb, var(--link) 10%, var(--panel))',
            padding: '5px 8px',
            display: 'flex',
            flexDirection: 'column',
            gap: 3,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
            <span
              // Two cards can share a name (two checkouts of one repo), so
              // the session id is one hover away — the same id `list_sessions`
              // shows an agent, so the user and the agent can compare notes.
                      title={t(`${ns}.fromHint`, { name: m.from.name, id: m.from.id })}
              style={{ fontSize: 11, fontWeight: 700, color: 'var(--text)', flex: 1, minInlineSize: 0 }}
            >
              {t(`${ns}.from`, { name: m.from.name })}
            </span>
            <button
              onClick={() => onDismiss(m.id)}
              aria-label={t(`${ns}.dismiss`, { name: m.from.name })}
              title={t(`${ns}.dismiss`, { name: m.from.name })}
              data-sibling-dismiss={m.id}
              style={{
                background: 'transparent',
                border: 'none',
                color: 'var(--muted)',
                cursor: 'pointer',
                fontSize: 12,
                lineHeight: 1,
                padding: 0,
              }}
            >
              {t('feedView.sibling.dismissIcon')}
            </button>
          </div>
          <div
            // A sibling's text is shown EXACTLY — no markdown, no links. It is
            // another agent's words on their way into this session, and the user
            // is deciding whether to send them; rendering could hide what they
            // say. Scrolls rather than growing, so a 20k-character message
            // cannot push the box off the panel.
            style={{
              fontSize: 11.5,
              color: 'var(--text)',
              whiteSpace: 'pre-wrap',
              overflowWrap: 'anywhere',
              maxBlockSize: 120,
              overflowY: 'auto',
            }}
          >
            {m.text}
          </div>
          <div style={{ fontSize: 10, color: 'var(--muted)' }}>{t(`${ns}.hint`)}</div>
        </div>
        );
      })}
    </div>
  );
}
