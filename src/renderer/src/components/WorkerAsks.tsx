// What the worker sessions of a PM session are asking, answered from the PM
// session (issue 2195, DESIGN 5.38).
//
// A PLACE, NOT A SECOND PANEL. The question panel and the approval bar are the
// ones on the card of the session that asks, and the answer takes the same path
// to main, under the same request id. What is new is the frame around them: who
// asks, how many wait, and the way to that session.
//
// Drawn in three places, all from `lib/worker-asks`: above the PM session's
// message box, in an item's row on the board, and above the board's columns.
//
// ── NOTHING IS ANSWERED BY MISTAKE ──────────────────────────────────────────
//
// The user is often typing to the PM session when a request arrives, and the
// next request takes the place of the one just answered. So:
//
//  * it never takes the focus by itself. When what had the focus goes away, the
//    focus goes to the FRAME, which does nothing on Enter. Not to a button of
//    the next request, and not to the message box, where a second Enter would
//    send a half-written message;
//  * a request takes no answer until it has been on screen for a moment
//    (`useArmed`), nor for a moment after the strip has MOVED: when the bar
//    below it or a row above it goes away, a button slides under a pointer that
//    was on another one;
//  * all answers go through `answer`, and it is the check. The clicks and keys
//    held back in front of it are so that nothing is half chosen either.
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { ASK_USER_QUESTION_TOOL, parseAskUserQuestion } from '../../../shared/ask-user-question';
import type { DecideHeld } from '../../../shared/ipc/permissions';
import { isIpcRefusal } from '../../../shared/ipc/refusal';
import { answerHeld } from '../lib/answer-held';
import { announce } from '../lib/live-region';
import { usePmRecord } from '../lib/pm-records';
import { previewIsCut } from '../lib/preview-cut';
import { REARM_CEILING_MS, REARM_MS, useArmed } from '../lib/rearm';
import { openSessionLink } from '../lib/session-link';
import { askKind, firstTimeSaid, useWorkerAsks, type WorkerAsk } from '../lib/worker-asks';
import { sessionStore } from '../store/session-store';
import { ApprovalBar } from './ApprovalBar';
import { QuestionPanel } from './QuestionPanel';
import '../theme/worker-asks.css';

/** how long "already answered" stays when nothing else is asked */
const NOTE_MS = 6_000;

const subscribeStore = (l: () => void): (() => void) => sessionStore.subscribe(l);

/** "2166 review asks", "2166 needs your approval" */
export const askedBy = (t: TFunction, a: WorkerAsk): string =>
  t(`workerAsks.${askKind(a.request)}.${a.session.purpose}`, { item: a.item.id });

export interface WorkerAsksProps {
  /** the PM session's card */
  pmCardId: string;
  /** only what this item's sessions ask; absent = the whole job's */
  itemId?: string;
  place: 'session' | 'row' | 'columns';
  /** is the PM session's card on screen? Nothing is read out for one that is not */
  visible: boolean;
  /** absent means no diff, but the plain panes: see `ApprovalPreview` */
  colorScheme?: 'light' | 'dark';
  /** something beside it that comes and goes and moves it: re-measured when this changes */
  beside?: string;
  /** the user is answering in another strip: do not open one now, which would move that one */
  wait?: boolean;
  /** the pointer or the keyboard is in it, and it shows a request */
  onInside?: (inside: boolean) => void;
}

/** Nothing at all on a session that is not a PM session, which is nearly every one. */
export const WorkerAsks = React.memo(function WorkerAsks(props: WorkerAsksProps): React.JSX.Element | null {
  return usePmRecord(props.pmCardId) ? <Strip {...props} /> : null;
});

function Strip(props: WorkerAsksProps): React.JSX.Element {
  const { t } = useTranslation();
  const { visible, onInside } = props;
  const all = useWorkerAsks(props.pmCardId, props.itemId);

  // ── which one is shown ────────────────────────────────────────────────────
  // It stays until it ends or the user pages on; then the oldest is next.
  const [shownId, setShownId] = React.useState<string | null>(null);
  const asks = props.wait && shownId === null ? NONE : all;
  const shown = asks.find((a) => a.request.requestId === shownId) ?? asks[0];
  const id = shown?.request.requestId ?? null;
  if (id !== shownId) setShownId(id);

  const title = React.useSyncExternalStore(
    subscribeStore,
    () => sessionStore.getState().sessions.find((s) => s.id === shown?.session.cardId)?.title
  );
  const who = shown ? askedBy(t, shown) : '';

  // ── may it be answered yet ────────────────────────────────────────────────
  const armed = useArmed(visible ? id : null);
  /** the request an answer is on its way for */
  const [sent, setSent] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (sent === null) return;
    // the answer never landed: the buttons come back rather than stay dead
    const timer = setTimeout(() => setSent(null), REARM_CEILING_MS);
    return () => clearTimeout(timer);
  }, [sent]);
  const movedAt = React.useRef(-Infinity);
  const ready = (): boolean =>
    armed && sent !== id && performance.now() - movedAt.current >= REARM_MS;

  // ── what is said when a request ended somewhere else ──────────────────────
  const [note, setNote] = React.useState('');
  const nothingAsked = asks.length === 0;
  React.useEffect(() => {
    if (note === '' || !nothingAsked) return;
    const timer = setTimeout(() => setNote(''), NOTE_MS);
    return () => clearTimeout(timer);
  }, [note, nothingAsked]);
  const say = (words: string): void => {
    setNote(words);
    announce(words);
  };
  const late = (name: string): string => t('workerAsks.late', { who: name });

  // ── the pointer and the focus ─────────────────────────────────────────────
  const root = React.useRef<HTMLDivElement | null>(null);
  const pointerIn = React.useRef(false);
  const focusIn = React.useRef(false);
  const reported = React.useRef(false);
  const report = (): void => {
    const inside = !nothingAsked && (pointerIn.current || focusIn.current);
    if (inside === reported.current) return;
    reported.current = inside;
    onInside?.(inside);
  };
  React.useEffect(() => {
    report();
  });
  const leave = React.useRef(onInside);
  leave.current = onInside;
  React.useEffect(() => {
    return () => {
      if (reported.current) leave.current?.(false);
    };
  }, []);

  /** requests answered from here, and those main no longer had when they were */
  const answeredHere = React.useRef(new Set<string>());
  const wasGone = React.useRef(new Set<string>());
  const last = React.useRef<{ id: string; who: string } | null>(null);
  const bottom = React.useRef<number | null>(null);
  // every commit: what had the focus may have gone in it, and it may have moved
  React.useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const doc = el.ownerDocument;
    if (focusIn.current && (doc.activeElement === null || doc.activeElement === doc.body)) {
      el.focus({ preventScroll: true });
    }
    // the buttons are at its lower edge
    const at = id === null ? null : el.getBoundingClientRect().bottom;
    if (at !== null && bottom.current !== null && Math.abs(at - bottom.current) > 1) movedAt.current = performance.now();
    bottom.current = at;

    const was = last.current;
    last.current = id === null ? null : { id, who };
    if (!was || was.id === id) return;
    // the user paged on: it is still open
    if (asks.some((a) => a.request.requestId === was.id)) return setNote('');
    const inside = pointerIn.current || focusIn.current;
    if (wasGone.current.has(was.id) || (inside && !answeredHere.current.has(was.id))) say(late(was.who));
    else setNote('');
  });

  // ── a screen reader hears of each request once ────────────────────────────
  React.useEffect(() => {
    if (!visible) return;
    const fresh = asks.filter((a) => firstTimeSaid(a.request.requestId));
    if (fresh.length > 0) {
      announce(t('workerAsks.arrived', { who: fresh.map((a) => askedBy(t, a)).join(', '), count: asks.length }));
    }
  }, [asks, visible, t]);

  // ── the answers ───────────────────────────────────────────────────────────
  // The grants come AFTER main took the answer, where the session's own card
  // makes them before. Here a request can have been denied somewhere else a
  // moment ago, and a late "Allow all" must then do nothing: not that request,
  // and not every later one either.
  const answer = async (
    decision: 'allow' | 'deny',
    reason?: string,
    updatedInput?: unknown,
    then?: (ask: WorkerAsk) => Promise<void>
  ): Promise<void> => {
    if (!shown || !ready()) return;
    const { requestId } = shown.request;
    answeredHere.current.add(requestId);
    setSent(requestId);
    const got = await answerHeld(window.switchboard?.sessions, requestId, decision, reason, updatedInput);
    if (got === 'sent') return then?.(shown);
    if (got === 'gone') {
      wasGone.current.add(requestId);
      say(late(who));
    } else {
      setSent(null);
      say(t('workerAsks.unsure', { who }));
    }
  };
  const decide: DecideHeld = (decision, allowAll = false, updatedInput, reason) => {
    const waiting = new Set(sessionStore.getState().pendingPermissions.map((r) => r.requestId));
    void answer(decision, reason, updatedInput, allowAll ? (ask) => allowAllFrom(ask, waiting) : undefined);
  };
  const allowFile = (path: string): void =>
    void answer('allow', undefined, undefined, async ({ request }) => {
      await window.switchboard?.sessions?.allowFileForSession?.(request.sessionId, path)?.catch(() => null);
    });

  const page = (by: number): void => {
    const n = asks.length;
    const to = asks[(asks.findIndex((a) => a.request.requestId === id) + by + n) % n];
    if (!to) return;
    setShownId(to.request.requestId);
    announce(t('workerAsks.paged', { who: askedBy(t, to), n: asks.indexOf(to) + 1, total: n }));
  };
  const open = (): void => {
    if (shown && !openSessionLink(shown.session.cardId, 'pm-asks')) say(t('pmBoard.openClosed', { item: shown.item.id }));
  };

  // by the request, not by its input: the panel starts over on a new array
  const questions = React.useMemo(
    () => (shown?.request.tool === ASK_USER_QUESTION_TOOL ? parseAskUserQuestion(shown.request.input) : null),
    [id]
  );
  const hold = (e: React.SyntheticEvent): void => {
    if (ready()) return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div
      ref={root}
      className="wa"
      data-worker-asks={props.place}
      // gives way to the message box, whatever is typed there (`composer-fold`)
      data-yields-room=""
      // a place for the focus to go, never a stop on the way
      tabIndex={-1}
      role={shown ? 'group' : undefined}
      aria-label={shown ? t('workerAsks.label', { who }) : undefined}
      onPointerEnter={() => {
        pointerIn.current = true;
        report();
      }}
      onPointerLeave={() => {
        pointerIn.current = false;
        report();
      }}
      onFocus={() => {
        focusIn.current = true;
        report();
      }}
      onBlur={(e) => {
        // the window lost the focus, not this
        if (e.currentTarget.ownerDocument.activeElement === e.target) return;
        focusIn.current = e.currentTarget.contains(e.relatedTarget);
        report();
      }}
      // on the board the row around it opens the session
      onClick={(e) => e.stopPropagation()}
    >
      {note !== '' && (
        <p className="wa-note" data-worker-asks-note>
          {note}
        </p>
      )}
      {shown && (
        <>
          <div className="wa-head" data-kind={askKind(shown.request)}>
            <span className="wa-tag">{t('workerAsks.tag')}</span>
            <strong className="wa-who" data-worker-asks-who title={shown.item.title}>
              {who}
            </strong>
            {asks.length > 1 && (
              <span className="wa-pages">
                <button type="button" data-worker-asks-previous aria-label={t('workerAsks.previous')} onClick={() => page(-1)}>
                  {t('workerAsks.previousMark')}
                </button>
                <span data-worker-asks-count>{t('workerAsks.of', { n: asks.indexOf(shown) + 1, total: asks.length })}</span>
                <button type="button" data-worker-asks-next aria-label={t('workerAsks.next')} onClick={() => page(1)}>
                  {t('workerAsks.nextMark')}
                </button>
              </span>
            )}
            <span className="wa-name" title={title ?? shown.session.name}>
              {title ?? shown.session.name}
            </span>
            <button type="button" className="wa-open" data-worker-asks-open={shown.session.cardId} onClick={open}>
              {t('workerAsks.open')}
            </button>
          </div>
          <div
            // a new request is new controls, never the last one's with other words in them
            key={id}
            className="wa-body"
            data-worker-asks-request={id}
            data-armed={armed}
            onClickCapture={hold}
            onKeyDownCapture={(e) => {
              if (e.key === 'Enter' || e.key === ' ') hold(e);
            }}
          >
            {questions ? (
              <QuestionPanel
                requestId={shown.request.requestId}
                questions={questions}
                input={shown.request.input}
                queued={0}
                onDecide={decide}
                quiet
              />
            ) : (
              <>
                {previewIsCut(shown.request.tool, shown.request.input, props.colorScheme !== undefined) && (
                  <p className="wa-cut" data-worker-asks-cut>
                    {t('workerAsks.cut')}
                  </p>
                )}
                <ApprovalBar
                  approval={shown.request}
                  queued={0}
                  onDecide={decide}
                  onAllowFile={allowFile}
                  colorScheme={props.colorScheme}
                  away
                />
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

const NONE: WorkerAsk[] = [];

/**
 * "Allow all (this session)": the grant the session's own card makes, for that
 * session and no other. Main first: once the window's own copy says so, it no
 * longer lists what the session asks, so that must not be ahead of main.
 *
 * Then what it asked between the click and the grant, which its card would have
 * let through too. Not what was `waiting` at the click: that stays open there
 * as well.
 */
async function allowAllFrom({ request }: WorkerAsk, waiting: ReadonlySet<string>): Promise<void> {
  const { sessionId } = request;
  const api = window.switchboard?.sessions;
  try {
    if (!api?.allowAllSession || isIpcRefusal(await api.allowAllSession(sessionId))) return;
  } catch {
    return; // nothing was granted, so it goes on asking
  }
  sessionStore.setAllowAll(sessionId);
  for (const r of sessionStore.getState().pendingPermissions) {
    if (r.sessionId === sessionId && !waiting.has(r.requestId) && r.tool !== ASK_USER_QUESTION_TOOL) {
      void answerHeld(api, r.requestId, 'allow');
    }
  }
}
