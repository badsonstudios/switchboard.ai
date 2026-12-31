// What a session has to tell its user beside its conversation, on its own card,
// under the title bar (issue 2334). Four things, each with what can be done
// about it:
//
//   * a session it dispatched has finished: "Inject findings", "Open it";
//   * it keeps hitting the same failure: "Peek", "Stop";
//   * the app changed which conversation it is in: nothing to do but read it;
//   * its folder brings settings of its own, which are not used: "Use them",
//     "Leave them out";
//   * a PM started it, and what holds for it changed: the same (issue 2344).
//
// The first three were rows of the Events panel. Here they are where they are about, so a
// popped-out card has them in its own window. A card that is not on screen
// cannot show them: its row is lit, the counts and the app icon's number have
// it, and Ctrl+Space goes to it (`lib/queue.ts`), for as long as the user has
// not said "seen". A changed conversation is in no count, so the banner says it
// until its card has been on screen (`lib/history-repairs.ts`).
//
// THEY NEVER TAKE THE CARD. However many there are, the box they are in has a
// limit and scrolls: the message box and an open approval always have their
// room, on a small card too. Newest first, and each says "2 of 5", so that the
// first line alone says that there are more. On a card with no room even for
// that line they step aside, and a mark in the card's header says how many.
//
// "GOT IT" PUTS A NOTICE AWAY. "Mark as seen" only takes it out of the counts:
// the notice stays, because the findings may still be wanted.
import React from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { errorText } from '../../../shared/error-text';
import { offersInject, type DispatchResultDto } from '../../../shared/dispatch-result';
import type { LoopingDto } from '../../../shared/repeated-failure';
import { answered } from '../../../shared/ipc/refusal';
import type { HistoryRepairNotice } from '../../../shared/history-repair';
import type { EventDto } from '../model/types';
import type { FolderSettingsNotice } from '../../../shared/folder-ai-settings';
import { controlUnavailable, useAiControls } from '../lib/ai-controls';
import { interruptSession } from '../lib/composer';
import { decideFolderSettings, useFolderSettings } from '../lib/folder-settings';
import { historyRepairRead, historyRepairsMet, historyRepairsOutOfSight, useHistoryRepairs } from '../lib/history-repairs';
import { LOOK_MS } from '../lib/moved-under';
import { peekFailureSoon } from '../lib/peek-failure';
import { openSessionLink } from '../lib/session-link';
import { sessionStore } from '../store/session-store';
import { aiLook, getAisState } from '../lib/ais-store';
import { autonomyLabel } from '../lib/autonomy';
import { sayOfWorker, useWorkerNotice, type WorkerNotice } from '../lib/worker-notices';
import { historyRepairLine } from './ShellNotices';

const lineStyle: React.CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: '4px 6px',
  paddingInline: 10,
  paddingBlock: 4,
  borderBlockEnd: '1px solid var(--border)',
  background: 'var(--panel2)',
  fontSize: 11,
  fontFamily: 'var(--font-ui)',
  color: 'var(--text)',
};
/** one line of a notice: the least there is to see, whatever the card's size */
const LINE_PX = 28;
/**
 * What else a card has to show: its title bar and tabs, which wrap on a narrow
 * one, and its message box; or, asleep, the reason and the box that wakes it...
 */
const REST_PX = 300;
/** ...and with them an approval or a question, and some of the conversation it is about */
const REST_ASKING_PX = 440;
/**
 * The box around a card's notices. At most a third of the card, less when the
 * rest of it needs the room, and never less than a line. The percentages are of
 * the card's own column, so it is the same in a grid of small cards and in a
 * window of its own.
 */
const boxStyle = (asking: boolean): React.CSSProperties => ({
  flexShrink: 0,
  maxBlockSize: `max(${LINE_PX}px, min(33%, 100% - ${asking ? REST_ASKING_PX : REST_PX}px))`,
  overflowY: 'auto',
});
const placeStyle: React.CSSProperties = { color: 'var(--muted)', fontVariantNumeric: 'tabular-nums' };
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

/** the header's own field on its wash, as the context chip beside it has (#905) */
const markStyle: React.CSSProperties = {
  flexShrink: 0,
  background: 'var(--panel2)',
  color: 'var(--text)',
  border: '1px solid var(--control-edge)',
  borderRadius: 'var(--radius-chip)',
  cursor: 'pointer',
  fontSize: 10,
  fontFamily: 'var(--font-ui)',
  lineHeight: 'inherit',
  padding: '1px 5px',
};

/** "Got it" on a loop or a returned review: that notice goes, and only that one. */
const putAway = (eventId: number): void => {
  void window.switchboard?.events?.dismiss?.(eventId);
};

const subscribe = (l: () => void): (() => void) => sessionStore.subscribe(l);

/** "2 of 5", when there is more than one. */
type Place = { at: number; of: number };
function PlaceOf({ place }: { place: Place }): React.JSX.Element | null {
  const { t } = useTranslation();
  if (place.of < 2) return null;
  return (
    <span data-notice-place={place.at} title={t('events.placeHint', { count: place.of })} style={placeStyle}>
      {t('events.place', { ...place })}{' '}
    </span>
  );
}

/** This card's rows that are a notice, newest first. The same array while they are the same rows. */
function useNoticeRows(cardId: string): readonly EventDto[] {
  const last = React.useRef<readonly EventDto[]>([]);
  const read = (): readonly EventDto[] => {
    const next = sessionStore
      .getState()
      .events.filter((e) => (e.dispatch || e.looping) && sessionStore.cardIdForLive(e.sessionId) === cardId)
      // main mints an id for each new row
      .sort((a, b) => b.id - a.id);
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
function ReturnedReview(props: { eventId: number; result: DispatchResultDto; place: Place }): React.JSX.Element {
  const { eventId, result } = props;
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
        <PlaceOf place={props.place} />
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
  place: Place;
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
        <PlaceOf place={props.place} />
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
function ConversationChanged({ notice, place }: { notice: HistoryRepairNotice; place: Place }): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <div data-card-notice="history" data-history-repair={notice.kind} role="status" style={lineStyle}>
      <span style={wordsStyle}>
        <PlaceOf place={place} />
        {historyRepairLine(t, notice)}
      </span>
      <button
        type="button"
        className="notice-btn"
        data-notice-got-it="history"
        aria-label={t('events.historyDismiss', { card: notice.cardTitle })}
        onClick={() => historyRepairRead(notice.id)}
        style={buttonStyle(false)}
      >
        {t('events.gotIt')}
      </button>
    </div>
  );
}

/** how much of a folder's settings a card shows before the user asks for the rest */
const SHOWN = 5;
const SHOWN_TEXT = 300;
const mono: React.CSSProperties = { fontFamily: 'var(--font-mono)', fontSize: 10, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' };
const plainList: React.CSSProperties = { margin: 0, paddingInlineStart: 16 };

const WHY_NOT = { unread: 'folderSettings.unreadable', large: 'folderSettings.tooLarge', many: 'folderSettings.tooMany' } as const;

/** between a program's name and its command: both are the folder's words, not ours to translate */
const COLON = ': ';

/**
 * The folder brings its own settings for this session's AI, and they were left out.
 *
 * EVERYTHING IT QUOTES CAME OUT OF THE FOLDER: plain text, so text children here,
 * never markup. Nothing of it is ever run from here. What does not fit is not left
 * away without a word: the notice says that there is more, and shows it all.
 */
function FolderSettings(props: {
  notice: FolderSettingsNotice;
  place: Place;
  reopen: CardNoticesProps['reopen'];
}): React.JSX.Element {
  const { t } = useTranslation();
  const { notice } = props;
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const [all, setAll] = React.useState(false);
  const texts = [...notice.programs.flatMap((p) => [p.name, p.command, ...p.sets]), ...notice.settings, ...notice.files];
  const more =
    texts.some((x) => x.length > SHOWN_TEXT) ||
    [notice.programs, notice.settings, notice.files, ...notice.programs.map((p) => p.sets)].some((l) => l.length > SHOWN);
  const some = <T,>(list: readonly T[]): readonly T[] => (all ? list : list.slice(0, SHOWN));
  const cut = (text: string): string => (all || text.length <= SHOWN_TEXT ? text : `${text.slice(0, SHOWN_TEXT)}…`);
  const rows = (list: readonly string[]): React.JSX.Element => (
    <ul style={plainList}>
      {some(list).map((x, i) => (
        <li key={i}>
          <bdi style={mono}>{cut(x)}</bdi>
        </li>
      ))}
    </ul>
  );
  const decide = async (use: boolean): Promise<boolean> => {
    setBusy(true);
    setFailed(false);
    const used = await decideFolderSettings(notice.id, use);
    // answered: main's next list is without this notice
    setBusy(false);
    setFailed(use && !used);
    return used;
  };
  return (
    <div data-card-notice="folder-settings" role="status" style={lineStyle}>
      <div style={wordsStyle}>
        <PlaceOf place={props.place} />
        <span style={{ fontWeight: 600 }}>
          {t(notice.unreadable ? WHY_NOT[notice.unreadable] : 'folderSettings.line', { ai: notice.ai })}
        </span>
        {notice.programs.length > 0 && (
          <div>
            {t('folderSettings.wouldStart')}
            <ul style={plainList}>
              {some(notice.programs).map((p, i) => (
                <li key={i} data-folder-program={p.name}>
                  <bdi>{cut(p.name)}</bdi>
                  {COLON}
                  {p.command ? <bdi style={mono}>{cut(p.command)}</bdi> : t('folderSettings.noCommand')}
                  {p.sets.length > 0 && rows(p.sets)}
                </li>
              ))}
            </ul>
          </div>
        )}
        {notice.settings.length > 0 && (
          <div data-folder-also>
            {t(notice.programs.length > 0 ? 'folderSettings.also' : 'folderSettings.holds')}
            {rows(notice.settings)}
          </div>
        )}
        {notice.files.length > 0 && (
          <div data-folder-files>
            {t(notice.claude ? 'folderSettings.claude.files' : 'folderSettings.files')}
            {rows(notice.files)}
          </div>
        )}
        {notice.unreadable && <div>{t(notice.claude ? 'folderSettings.claude.decideThere' : 'folderSettings.decideThere', { ai: notice.ai })}</div>}
        {notice.unreadable && notice.claude?.off === 'project' && <div>{t('folderSettings.claude.update')}</div>}
        {notice.claude && <div data-folder-off={notice.claude.off}>{t(`folderSettings.claude.${notice.claude.off}`)}</div>}
        {!notice.unreadable && texts.length === 0 && <div>{t('folderSettings.nothing')}</div>}
        {more && !all && (
          <div>
            {t('folderSettings.notAll')}{' '}
            <button type="button" className="notice-btn" data-folder-settings="all" onClick={() => setAll(true)} style={buttonStyle(false)}>
              {t('folderSettings.showAll')}
            </button>
          </div>
        )}
        <div style={smallStyle}>
          {!notice.unreadable && `${t(notice.claude?.kept === 'cli' ? 'folderSettings.claude.yesIsFor' : 'folderSettings.holdsFor')} `}
          <bdi>{notice.folder}</bdi>
        </div>
        {failed && (
          <div style={{ color: 'var(--status-crashed-ink)' }}>
            {t('folderSettings.failed')}
          </div>
        )}
      </div>
      <div style={buttonsStyle}>
        {!notice.unreadable && (
          <button
            type="button"
            className="notice-btn"
            data-folder-settings="use"
            title={t('folderSettings.useHint')}
            disabled={busy}
            onClick={() => props.reopen(() => decide(true))}
            style={buttonStyle(false)}
          >
            {t('folderSettings.use')}
          </button>
        )}
        <button
          type="button"
          className="notice-btn"
          data-folder-settings="leave"
          title={t(notice.unreadable ? 'folderSettings.gotItHint' : 'folderSettings.leaveHint')}
          disabled={busy}
          onClick={() => void decide(false)}
          style={buttonStyle(false)}
        >
          {t(notice.unreadable ? 'events.gotIt' : 'folderSettings.leave')}
        </button>
      </div>
    </div>
  );
}

/** Nothing but the user writes to this one now (issue 2344). There as long as that is so: it has no button. */
function OfHeld({ ai, pmGone, pmLoose, place }: { ai: string; pmGone: boolean; pmLoose: boolean; place: Place }): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <div data-card-notice="held" role="status" style={lineStyle}>
      <span style={wordsStyle}>
        <PlaceOf place={place} />
        {t(pmGone ? 'workerNotice.heldPmGone' : pmLoose ? 'workerNotice.heldPmLoose' : 'workerNotice.held', { ai })}
      </span>
    </div>
  );
}

/** What the user did to a session that a PM started, and what came of it (issue 2344). */
function OfWorker({ cardId, notice, place }: { cardId: string; notice: WorkerNotice; place: Place }): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <div data-card-notice="worker" data-worker-notice={notice.kind} role="status" style={lineStyle}>
      <span style={wordsStyle}>
        <PlaceOf place={place} />
        {notice.kind === 'limit-gone'
          ? t('workerNotice.limitGone', { ai: aiLook(getAisState(), notice.ai, '').name })
          : t('workerNotice.modeKept', { mode: autonomyLabel(t, notice.mode, false) })}
      </span>
      <button
        type="button"
        className="notice-btn"
        data-notice-got-it="worker"
        aria-label={t('workerNotice.gotIt')}
        onClick={() => sayOfWorker(cardId, null)}
        style={buttonStyle(false)}
      >
        {t('events.gotIt')}
      </button>
    </div>
  );
}

export interface CardNoticesProps {
  cardId: string;
  title: string;
  /** this card is the one its pane shows */
  visible: boolean;
  /** an approval or a question is open on this card: it needs the room */
  asking: boolean;
  /** where in the card's header the mark goes, for as long as there is no room for the notices */
  mark: HTMLElement | null;
  showConversation: () => void;
  /** Open this session again, once `go` has said yes. Asks the user first when something would stop. */
  reopen: (go: () => Promise<boolean>) => void;
}

const MESSAGE_BOX = '[data-composer-folded] textarea';
const SETTLED_MS = 1_000;

/**
 * Is there no room for even a line of them: does the message box go off the card
 * with them there? Measured, because what the rest of a card takes depends on its
 * width, the fonts and what else is on it just then. Looked at after every render
 * and at intervals, as an approval's own room is (`lib/approval-room`): a pane
 * that is dragged reports nothing here.
 *
 * While they are away they are put back for the measurement and taken out again in
 * one go, which is never painted. So they return as soon as there is room, whatever
 * it was that took it.
 */
function useNoRoom(box: React.RefObject<HTMLElement | null>, on: boolean): { noRoom: boolean; look: () => void } {
  const [noRoom, setNoRoom] = React.useState(false);
  const look = (): void => {
    const el = box.current;
    const card = el?.parentElement;
    // behind another tab a card has no size, and nothing to say
    if (!el || !card || card.clientHeight === 0) return;
    const message = card.querySelector(MESSAGE_BOX);
    const { display } = el.style;
    el.style.display = '';
    setNoRoom(!!message && message.getBoundingClientRect().bottom > card.getBoundingClientRect().bottom + 1);
    el.style.display = display;
  };
  // before the paint, so that nothing is seen to jump
  React.useLayoutEffect(look);
  const latest = React.useRef(look);
  latest.current = look;
  React.useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => latest.current(), LOOK_MS);
    return () => clearInterval(timer);
  }, [on]);
  return { noRoom, look };
}

export function CardNotices(props: CardNoticesProps): React.JSX.Element | null {
  const { cardId, title, visible } = props;
  const { t } = useTranslation();
  const rows = useNoticeRows(cardId);
  // under the rows: the app moves a card when its session starts, and the rows
  // are what that session has had since
  const moved = useHistoryRepairs().filter((n) => n.cardId === cardId);
  const ids = moved.map((n) => n.id).join('\n');
  const folder = useFolderSettings().filter((n) => n.cardId === cardId);
  const heldOn = React.useSyncExternalStore((l) => sessionStore.subscribe(l), () => sessionStore.getCardHeldOn(cardId));
  const pmGone = React.useSyncExternalStore((l) => sessionStore.subscribe(l), () => sessionStore.isCardHeldForGood(cardId));
  const pmLoose = React.useSyncExternalStore((l) => sessionStore.subscribe(l), () => sessionStore.isPmOfNoProject(cardId));
  const said = useWorkerNotice(cardId);
  // that the limit is gone is said by the other one too
  const ofWorker = heldOn && said?.kind === 'limit-gone' ? undefined : said;
  const first = heldOn ? 1 : 0;
  const above = first + (ofWorker ? 1 : 0);
  const of = above + rows.length + moved.length + folder.length;
  const box = React.useRef<HTMLDivElement | null>(null);
  const { noRoom, look } = useNoRoom(box, of > 0);
  // the mark the user pressed goes when the notices are back: they are where it leads
  const onMark = React.useRef(false);
  React.useLayoutEffect(() => {
    if (!noRoom && onMark.current) box.current?.focus();
    onMark.current = false;
  }, [noRoom]);
  // before the paint, so that a card which is in front from the start never
  // has the banner flash over the workspace as well
  React.useLayoutEffect(() => {
    if (!visible || !ids) return;
    if (!noRoom) return historyRepairsMet(cardId);
    // a card that is still being put together can be short of room for a moment
    const timer = setTimeout(() => historyRepairsOutOfSight(cardId), SETTLED_MS);
    return () => clearTimeout(timer);
  }, [visible, ids, cardId, noRoom]);

  // A new one is at the top, so the top is where the box goes: not under a user
  // who is in it, unless it is the answer to the button they pressed there.
  const newest = rows[0];
  React.useLayoutEffect(() => {
    const el = box.current;
    if (el && (newest?.dispatch?.outcome === 'delivered' || !el.matches(':hover, :focus-within'))) el.scrollTop = 0;
  }, [newest?.id, ofWorker, heldOn]);

  if (of === 0) return null;
  const list = (
    <div
      ref={box}
      data-testid="card-notices"
      className="card-notices"
      role="group"
      aria-label={t('events.onCard', { session: title })}
      // it scrolls, so the keyboard has to get into it
      tabIndex={0}
      style={{ ...boxStyle(props.asking), ...(noRoom ? { display: 'none' } : {}) }}
    >
      {heldOn && <OfHeld ai={heldOn} pmGone={pmGone} pmLoose={pmLoose} place={{ at: 1, of }} />}
      {/* the answer to what the user just did here */}
      {ofWorker && <OfWorker cardId={cardId} notice={ofWorker} place={{ at: first + 1, of }} />}
      {rows.map((e, i) =>
        e.dispatch ? (
          <ReturnedReview key={e.id} eventId={e.id} result={e.dispatch} place={{ at: above + i + 1, of }} />
        ) : e.looping ? (
          <GoingInCircles
            key={e.id}
            eventId={e.id}
            liveId={e.sessionId}
            looping={e.looping}
            title={title}
            place={{ at: above + i + 1, of }}
            showConversation={props.showConversation}
          />
        ) : null
      )}
      {moved.map((n, i) => (
        <ConversationChanged key={n.id} notice={n} place={{ at: above + rows.length + i + 1, of }} />
      ))}
      {folder.map((n) => (
        <FolderSettings key={n.id} notice={n} place={{ at: of, of }} reopen={props.reopen} />
      ))}
    </div>
  );
  return (
    <>
      {noRoom &&
        props.mark &&
        createPortal(
          <button
            type="button"
            data-hidden-notices={of}
            title={t('events.hiddenHint', { count: of })}
            aria-label={t('events.hiddenHint', { count: of })}
            onFocus={() => (onMark.current = true)}
            onBlur={() => (onMark.current = false)}
            onClick={look}
            style={markStyle}
          >
            {t('events.hidden', { count: of })}
          </button>,
          props.mark
        )}
      {list}
    </>
  );
}
