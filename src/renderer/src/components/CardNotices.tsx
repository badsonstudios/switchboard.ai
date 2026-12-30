// What a session has to tell its user beside its conversation, on its own card,
// under the title bar (issue 2334). Three things, each with what can be done
// about it:
//
//   * a session it dispatched has finished: "Inject findings", "Open it";
//   * it keeps hitting the same failure: "Peek", "Stop";
//   * the app changed which conversation it is in: nothing to do but read it.
//
// They were rows of the Events panel. Here they are where they are about, so a
// popped-out card has them in its own window. A card that is not on screen
// cannot show them: its row is lit, the counts and the app icon's number have
// it, and Ctrl+Space goes to it (`lib/queue.ts`), for as long as the user has
// not said "seen". A changed conversation is in no count, so the banner says it
// until its card has been on screen (`lib/history-repairs.ts`).
//
// "GOT IT" PUTS A NOTICE AWAY. "Mark as seen" only takes it out of the counts:
// the notice stays, because the findings may still be wanted.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { errorText } from '../../../shared/error-text';
import { offersInject, type DispatchResultDto } from '../../../shared/dispatch-result';
import type { LoopingDto } from '../../../shared/repeated-failure';
import { answered } from '../../../shared/ipc/refusal';
import type { EventDto } from '../model/types';
import { controlUnavailable, useAiControls } from '../lib/ai-controls';
import { interruptSession } from '../lib/composer';
import { historyRepairRead, historyRepairsMet, useHistoryRepairs } from '../lib/history-repairs';
import { peekFailureSoon } from '../lib/peek-failure';
import { openSessionLink } from '../lib/session-link';
import { sessionStore } from '../store/session-store';
import { historyRepairLine } from './ShellNotices';

const lineStyle: React.CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: '4px 6px',
  // the conversation below is what gives when the card is short
  flexShrink: 0,
  paddingInline: 10,
  paddingBlock: 4,
  borderBlockEnd: '1px solid var(--border)',
  background: 'var(--panel2)',
  fontSize: 11,
  fontFamily: 'var(--font-ui)',
  color: 'var(--text)',
};
/** what the notice says; the buttons go under it when the card is narrow */
const wordsStyle: React.CSSProperties = { flex: '1 1 200px', minInlineSize: 0, overflowWrap: 'anywhere' };
const buttonsStyle: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 };
const smallStyle: React.CSSProperties = { fontSize: 10, color: 'var(--muted)' };

const buttonStyle = (primary: boolean): React.CSSProperties => ({
  background: primary ? 'var(--btn-primary-bg)' : 'transparent',
  color: primary ? 'var(--btn-primary-text)' : 'var(--text)',
  // a fill-less button's edge is how you find it (#1209)
  border: '1px solid var(--control-edge)',
  borderRadius: 'var(--radius-chip)',
  cursor: 'pointer',
  fontSize: 11,
  fontFamily: 'var(--font-ui)',
  padding: '1px 8px',
});

/** "Got it" on a loop or a returned review: that notice goes, and only that one. */
const putAway = (eventId: number): void => {
  void window.switchboard?.events?.dismiss?.(eventId);
};

const subscribe = (l: () => void): (() => void) => sessionStore.subscribe(l);

/** This card's rows that are a notice, oldest first. The same array while they are the same rows. */
function useNoticeRows(cardId: string): readonly EventDto[] {
  const last = React.useRef<readonly EventDto[]>([]);
  const read = (): readonly EventDto[] => {
    const next = sessionStore
      .getState()
      .events.filter((e) => (e.dispatch || e.looping) && sessionStore.cardIdForLive(e.sessionId) === cardId);
    if (next.length !== last.current.length || next.some((e, i) => e !== last.current[i])) last.current = next;
    return last.current;
  };
  return React.useSyncExternalStore(subscribe, read, read);
}

/**
 * Which sentence a returned review says (P2-E13-05). READ OFF THE ROW, never
 * off the click: main files the row again as `delivered`, which mounts this
 * notice anew, and "waiting in your message box" and "sent straight in" are
 * different things to have just done.
 */
function dispatchLineKey(d: DispatchResultDto): string {
  if (d.outcome !== 'delivered') return `events.dispatch.${d.outcome}`;
  return d.submitted ? 'events.dispatch.deliveredAuto' : 'events.dispatch.delivered';
}

/**
 * A session this one dispatched has finished (P2-E13-05, §5.15's round trip).
 *
 * IT DOES NOT SHOW THE FINDINGS. The headline is the first line the reviewer
 * wrote; the report itself never reaches the window (`shared/dispatch-result.ts`
 * says why). To read it, open the session that wrote it.
 */
function ReturnedReview({ eventId, result }: { eventId: number; result: DispatchResultDto }): React.JSX.Element {
  const { t } = useTranslation();
  // the report outlives the session that wrote it: "Open it" is offered only
  // while there is something to open
  const reviewerCard = React.useSyncExternalStore(
    subscribe,
    () => sessionStore.getState().sessions.find((s) => s.liveId === result.reviewer)?.id
  );
  // A REFUSAL GIVES THE BUTTON BACK, with the reason. `delivery.ts` refuses for
  // things that pass, and main does not spend the report on a refusal. The
  // guard against sending twice is main's (`DispatchResults.inject`).
  const [sending, setSending] = React.useState(false);
  const [refused, setRefused] = React.useState<{ reason: string; detail?: string } | null>(null);
  const inject = (): void => {
    if (sending) return;
    setSending(true);
    setRefused(null);
    void window.switchboard.dispatch
      .inject(result.reviewer)
      .then((raw) => {
        // a refused call resolves an `IpcRefusal`, whose `ok` is `undefined` (#346)
        const r = answered(raw);
        if (!r) setRefused({ reason: t('events.dispatch.noAnswer') });
        // a KEY, not main's sentence, which is written for an agent; that is the tooltip
        else if (!r.ok) setRefused({ reason: t(`events.dispatch.refused.${r.reasonKey}`), detail: r.detail });
        // on success main files the row again as `delivered`: that is the confirmation
      })
      .catch((err: unknown) => setRefused({ reason: t('events.dispatch.refused.channel'), detail: errorText(err) }))
      .finally(() => setSending(false));
  };
  const line = t(dispatchLineKey(result), { role: result.templateName, session: result.reviewerName });
  return (
    <div data-card-notice="review" style={lineStyle}>
      <div style={wordsStyle}>
        <span style={{ fontWeight: 600 }}>{line}</span>
        {result.headline && (
          <div
            data-testid="review-headline"
            // two lines, not one: half of "should not be merged as written" is
            // worse than none of it
            style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}
          >
            {result.headline}
          </div>
        )}
        {result.truncated && <div style={smallStyle}>{t('events.dispatch.truncated')}</div>}
        {refused && (
          <div
            data-testid="review-refused"
            role="status"
            title={refused.detail}
            style={{ color: 'var(--status-crashed-ink)' }}
          >
            {refused.reason}
          </div>
        )}
      </div>
      <div style={buttonsStyle}>
        {/* through `offersInject` (#951): the same fact decides whether the
            reviewer is kept, and the two must not drift */}
        {offersInject(result) && (
          <button
            type="button"
            className="notice-btn"
            data-inject-findings={result.reviewer}
            aria-label={t('events.dispatch.injectFrom', { session: result.reviewerName })}
            title={t('events.dispatch.injectHint')}
            disabled={sending}
            onClick={inject}
            style={buttonStyle(true)}
          >
            {t('events.dispatch.inject')}
          </button>
        )}
        {reviewerCard !== undefined ? (
          <button
            type="button"
            className="notice-btn"
            data-open-reviewer={result.reviewer}
            aria-label={t('events.dispatch.openReviewerNamed', { session: result.reviewerName })}
            onClick={() => openSessionLink(reviewerCard, 'card-notice')}
            style={buttonStyle(false)}
          >
            {t('events.dispatch.openReviewer')}
          </button>
        ) : (
          <span style={smallStyle}>{t('events.dispatch.reviewerGone')}</span>
        )}
        <button
          type="button"
          className="notice-btn"
          data-notice-got-it="review"
          aria-label={t('events.dispatch.gotItNamed', { session: result.reviewerName })}
          title={t('events.dispatch.gotItHint')}
          onClick={() => putAway(eventId)}
          style={buttonStyle(false)}
        >
          {t('events.gotIt')}
        </button>
      </div>
    </div>
  );
}

/**
 * The session keeps hitting the same failure (#1668). "Peek and Stop only, it
 * never stops anything by itself" (Dan, 2026-12-14), and "Got it", which hides
 * the notice until it starts again.
 *
 * The quoted line is the session's own tool output, so UNTRUSTED TEXT: main has
 * cut it to one bounded line, and here it is a text child, never markup.
 */
function GoingInCircles(props: {
  eventId: number;
  liveId: string;
  looping: LoopingDto;
  title: string;
  /** put the conversation in front, on whatever tab this card is */
  showConversation: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { looping, liveId, title } = props;
  // greyed exactly when the card's own Stop is, with the reason
  const noStop = controlUnavailable(useAiControls(liveId), 'interrupt', t);
  const cancelPeek = React.useRef<(() => void) | null>(null);
  React.useEffect(() => {
    return () => cancelPeek.current?.();
  }, []);
  return (
    <div
      data-card-notice="looping"
      style={{ ...lineStyle, background: 'color-mix(in srgb, var(--status-waiting) 10%, var(--panel2))' }}
    >
      <div style={wordsStyle}>
        <span style={{ fontWeight: 600 }}>
          {t('events.looping.line', { count: looping.count, minutes: looping.windowMinutes })}
        </span>
        {looping.line && (
          <div
            data-testid="looping-line"
            title={looping.line}
            aria-label={t('events.looping.quoteLabel', { line: looping.line })}
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 10,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {looping.line}
          </div>
        )}
      </div>
      <div style={buttonsStyle}>
        <button
          type="button"
          className="notice-btn"
          data-looping-peek={liveId}
          aria-label={t('events.looping.peekNamed', { session: title })}
          title={t('events.looping.peekHint')}
          onClick={() => {
            props.showConversation();
            cancelPeek.current?.();
            cancelPeek.current = peekFailureSoon(liveId, looping.seq);
          }}
          style={buttonStyle(true)}
        >
          {t('events.looping.peek')}
        </button>
        <button
          type="button"
          className="notice-btn"
          data-looping-stop={liveId}
          aria-label={t('events.looping.stopNamed', { session: title })}
          title={noStop ?? t('events.looping.stopHint')}
          disabled={noStop !== null}
          // the session's ordinary Stop; the notice leaves on its own when the turn ends
          onClick={() => void interruptSession(liveId)}
          style={buttonStyle(false)}
        >
          {t('events.looping.stop')}
        </button>
        <button
          type="button"
          className="notice-btn"
          data-notice-got-it="looping"
          aria-label={t('events.looping.gotItNamed', { session: title })}
          title={t('events.looping.gotItHint')}
          onClick={() => putAway(props.eventId)}
          style={buttonStyle(false)}
        >
          {t('events.gotIt')}
        </button>
      </div>
    </div>
  );
}

/** The app moved this card to another conversation (#539). */
function ConversationChanged({ cardId, visible }: { cardId: string; visible: boolean }): React.JSX.Element | null {
  const { t } = useTranslation();
  const mine = useHistoryRepairs().filter((n) => n.cardId === cardId);
  const ids = mine.map((n) => n.id).join('\n');
  // before the paint, so that a card which is in front from the start never
  // has the banner flash over the workspace as well
  React.useLayoutEffect(() => {
    if (visible && ids) historyRepairsMet(cardId);
  }, [visible, ids, cardId]);
  if (mine.length === 0) return null;
  return (
    <>
      {mine.map((n) => (
        <div key={n.id} data-card-notice="history" data-history-repair={n.kind} role="status" style={lineStyle}>
          <span style={wordsStyle}>{historyRepairLine(t, n)}</span>
          <button
            type="button"
            className="notice-btn"
            data-notice-got-it="history"
            aria-label={t('events.historyDismiss', { card: n.cardTitle })}
            onClick={() => historyRepairRead(n.id)}
            style={buttonStyle(false)}
          >
            {t('events.gotIt')}
          </button>
        </div>
      ))}
    </>
  );
}

export interface CardNoticesProps {
  cardId: string;
  title: string;
  /** this card is the one its pane shows */
  visible: boolean;
  showConversation: () => void;
}

export function CardNotices({ cardId, title, visible, showConversation }: CardNoticesProps): React.JSX.Element {
  const rows = useNoticeRows(cardId);
  return (
    <>
      <ConversationChanged cardId={cardId} visible={visible} />
      {rows.map((e) =>
        e.dispatch ? (
          <ReturnedReview key={e.id} eventId={e.id} result={e.dispatch} />
        ) : e.looping ? (
          <GoingInCircles
            key={e.id}
            eventId={e.id}
            liveId={e.sessionId}
            looping={e.looping}
            title={title}
            showConversation={showConversation}
          />
        ) : null
      )}
    </>
  );
}
