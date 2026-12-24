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
//    (`useArmed`), and a control takes no press for a moment after it MOVED,
//    whatever moved it (`MovedUnder`): it slid under a pointer that was on
//    something else;
//  * what is typed in a text field always goes in. Only the Enter that would
//    send waits for the request to be answerable;
//  * a request that does not fit in the room there is, is not offered: the way
//    to its session is.
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { ASK_USER_QUESTION_TOOL, parseAskUserQuestion } from '../../../shared/ask-user-question';
import type { DecideHeld } from '../../../shared/ipc/permissions';
import { isIpcRefusal } from '../../../shared/ipc/refusal';
import { allowHeldFile, answerHeld, type HeldAnswer } from '../lib/answer-held';
import { announce } from '../lib/live-region';
import { LOOK_MS, MovedUnder } from '../lib/moved-under';
import { usePmRecord } from '../lib/pm-records';
import { REARM_CEILING_MS, useArmed } from '../lib/rearm';
import { openSessionLink } from '../lib/session-link';
import { askKind, firstTimeSaid, useWorkerAsks, type WorkerAsk } from '../lib/worker-asks';
import { sessionStore } from '../store/session-store';
import { ApprovalBar } from './ApprovalBar';
import { QuestionPanel } from './QuestionPanel';
import '../theme/worker-asks.css';

/** how long a line of words about an answer stays */
const NOTE_MS = 6_000;

const subscribeStore = (l: () => void): (() => void) => sessionStore.subscribe(l);

/** what the user presses in it, and what he types in */
const CONTROLS = 'button, a, [role="radio"], [role="checkbox"], [role="tab"]';
const isField = (el: Element): boolean => el.matches('input, textarea');

/** "2166", "2166 review": the item, and which of its sessions */
const nameOf = (t: TFunction, a: WorkerAsk): string => t(`workerAsks.name.${a.session.purpose}`, { item: a.item.id });
/** "2166 review The export" */
const titleOf = (t: TFunction, a: WorkerAsk): string => t('workerAsks.title', { name: nameOf(t, a), title: a.item.title });
/** "3 questions", "needs your approval" */
const wantOf = (t: TFunction, a: WorkerAsk): string =>
  askKind(a.request) === 'approval'
    ? t('workerAsks.approval')
    : t('workerAsks.questions', { count: parseAskUserQuestion(a.request.input)?.length ?? 1 });
/** "2166 review The export: needs your approval" */
export const askedBy = (t: TFunction, a: WorkerAsk): string =>
  t('workerAsks.who', { title: titleOf(t, a), want: wantOf(t, a) });

/** the least of a request's text that can be called readable: a few lines */
const READABLE_PX = 75;
const READABLE_DIFF_PX = 96;

/** Can the request in here be read, with its buttons beside it? */
function readable(body: HTMLElement): boolean {
  if (body.clientHeight === 0) return true; // not drawn
  const over = (el: HTMLElement): boolean => el.scrollHeight > el.clientHeight + 1;
  const bar = body.querySelector<HTMLElement>('[data-approval-bar]');
  // A question scrolls by itself down to a floor of its own (#1751). Below that
  // it goes too, but never from under someone who is answering it.
  if (!bar) return !over(body) || body.contains(body.ownerDocument.activeElement);
  const diff = bar.querySelector('[data-approval-diff-slot]');
  const text = bar.querySelector('[data-approval-plan], [data-preview]');
  const enough =
    (!diff || diff.clientHeight >= READABLE_DIFF_PX) &&
    (diff !== null || !text || text.clientHeight >= Math.min(text.scrollHeight, READABLE_PX));
  return enough && !over(bar) && !over(body);
}

/**
 * Where the request's text goes on below what can be seen: how far that edge is
 * from the bottom of `body`, or null when the end is on screen. A scroll bar is
 * not enough of a sign: blank lines can stand before the part that matters.
 */
function goesOn(body: HTMLElement): number | null {
  const at = [...body.querySelectorAll(SCROLLS)].find(
    (el) => el.matches('[data-more-below]') || el.scrollHeight - el.scrollTop - el.clientHeight > 4
  );
  return at ? Math.round(body.getBoundingClientRect().bottom - at.getBoundingClientRect().bottom) : null;
}
/** what of an approval can scroll. The diff editor scrolls by itself, and says so in `data-more-below` */
const SCROLLS =
  '[data-approval-plan], [data-preview], [data-preview] *, [data-approval-diff-slot], [data-approval-diff-host][data-more-below]';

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
  // A queue: one request at a time, oldest first. It stays until it ends or the
  // user picks another one; then the oldest of the rest is next.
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
  const ready = (): boolean => armed && sent !== id;

  // ── can it be read, and is the control where it was ───────────────────────
  const root = React.useRef<HTMLDivElement | null>(null);
  const body = React.useRef<HTMLDivElement | null>(null);
  const [small, setSmall] = React.useState(false);
  const [still, setStill] = React.useState(true);
  const [more, setMore] = React.useState<number | null>(null);
  const places = React.useRef(new MovedUnder()).current;
  const look = (own?: boolean): void => {
    if (root.current) places.look(root.current.querySelectorAll(CONTROLS), own);
    if (!body.current) return;
    setSmall(!readable(body.current));
    setMore(goesOn(body.current));
    setStill([...body.current.querySelectorAll(CONTROLS)].every((el) => places.steady(el)));
  };
  /** the document it is in, which is another one once the session is popped out */
  const [doc, setDoc] = React.useState<Document | null>(null);
  React.useEffect(() => {
    if (!visible || id === null) return;
    const now = (): void => {
      look();
      setDoc(root.current?.ownerDocument ?? null);
    };
    now();
    const timer = setInterval(now, LOOK_MS);
    return () => clearInterval(timer);
  }, [visible, id]);

  // ── what is said when a press did nothing ─────────────────────────────────
  // Only then: a request that was answered in its own session just goes. It
  // takes no room from the next request, and never stays.
  const [note, setNote] = React.useState('');
  const nothingAsked = asks.length === 0;
  React.useEffect(() => {
    if (note === '') return;
    const timer = setTimeout(() => setNote(''), NOTE_MS);
    return () => clearTimeout(timer);
  }, [note]);
  const say = (words: string): void => {
    setNote(words);
    announce(words);
  };
  const late = (title: string): string => t('workerAsks.late', { who: title });

  // ── the pointer and the focus ─────────────────────────────────────────────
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

  // Shift+Tab from the message box would land on the last button, which is the
  // one that turns the request down. It lands on the frame, and Tab goes in.
  const backwards = React.useRef(false);
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Tab' || !e.shiftKey) return;
      // the focus moves before the next task
      backwards.current = true;
      setTimeout(() => (backwards.current = false), 0);
    };
    doc?.addEventListener('keydown', onKey, true);
    return () => doc?.removeEventListener('keydown', onKey, true);
  }, [doc]);

  const answeredHere = React.useRef(new Set<string>());
  const last = React.useRef<{ id: string; title: string } | null>(null);
  /** the request before this one, if it ended somewhere else: a press that comes too soon was meant for it */
  const ended = React.useRef<string | null>(null);
  // every commit: what had the focus may have gone in it
  React.useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const doc = el.ownerDocument;
    const on = doc.activeElement;
    const hidden = small && body.current?.contains(on) && !body.current.querySelector('[data-deny-feedback]');
    if (focusIn.current && (on === null || on === doc.body || hidden)) el.focus({ preventScroll: true });
    if (body.current) setSmall(!readable(body.current));

    const was = last.current;
    last.current = shown ? { id: shown.request.requestId, title: titleOf(t, shown) } : null;
    if (was?.id === id) return;
    const over = was && !answeredHere.current.has(was.id) && !asks.some((a) => a.request.requestId === was.id);
    ended.current = over ? was.title : null;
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
  // The grants come AFTER main took the answer, or with it, where the session's
  // own card makes them before. Here a request can have been denied somewhere
  // else a moment ago, and a late "Allow all" must then do nothing: not that
  // request, and not every later one either.
  const answer = async (
    allows: boolean,
    send: (requestId: string) => Promise<HeldAnswer>,
    then?: (ask: WorkerAsk) => Promise<void>
  ): Promise<void> => {
    if (!shown || !ready()) return;
    // the room can have gone since the last look
    if (allows && body.current && !readable(body.current)) return setSmall(true);
    const { requestId } = shown.request;
    answeredHere.current.add(requestId);
    setNote('');
    setSent(requestId);
    const got = await send(requestId);
    if (got === 'sent') return then?.(shown);
    if (got === 'gone') say(late(titleOf(t, shown)));
    else {
      setSent(null);
      say(t('workerAsks.unsure', { who: titleOf(t, shown) }));
    }
  };
  const decide: DecideHeld = (decision, allowAll = false, updatedInput, reason) => {
    const waiting = new Set(sessionStore.getState().pendingPermissions.map((r) => r.requestId));
    void answer(
      decision === 'allow',
      (requestId) => answerHeld(window.switchboard?.sessions, requestId, decision, reason, updatedInput),
      allowAll ? (ask) => allowAllFrom(ask, waiting) : undefined
    );
  };
  // The grant and the answer are one step in main: a grant needs the request to
  // be held, and the answer ends that. The file is the request's own.
  const allowFile = (): void => void answer(true, (requestId) => allowHeldFile(window.switchboard?.sessions, requestId));

  const jumpTo = (to: WorkerAsk): void => {
    setShownId(to.request.requestId);
    announce(askedBy(t, to));
  };
  const open = (): void => {
    if (shown && !openSessionLink(shown.session.cardId, 'pm-asks')) say(t('pmBoard.openClosed', { item: shown.item.id }));
  };

  // by the request, not by its input: the panel starts over on a new array
  const questions = React.useMemo(
    () => (shown?.request.tool === ASK_USER_QUESTION_TOOL ? parseAskUserQuestion(shown.request.input) : null),
    [id]
  );
  /** Does this press count? One that does not is stopped here, so that nothing is half chosen either. */
  const press = (e: React.SyntheticEvent, control: Element, typed: boolean): void => {
    look();
    if (ready() && (typed || places.steady(control))) {
      // what this press itself moves is where the user expects it
      setTimeout(() => look(true), 0);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (!armed && ended.current !== null && control.matches(CONTROLS)) say(late(ended.current));
  };
  const onClick = (e: React.MouseEvent): void => {
    const at = e.target as Element;
    if (!isField(at)) press(e, at.closest(CONTROLS) ?? at, false);
  };
  const onKey = (e: React.KeyboardEvent): void => {
    const at = e.target as Element;
    const typed = isField(at);
    if (typed ? e.key === 'Enter' && !e.shiftKey : e.key === 'Enter' || e.key === ' ') press(e, at, typed);
  };
  const waiting = asks.filter((a) => a !== shown);
  const spaced = ` ${shown?.item.title}`;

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
      onFocus={(e) => {
        if (backwards.current && !focusIn.current) e.currentTarget.focus({ preventScroll: true });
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
      {note !== '' && nothingAsked && (
        <p className="wa-note" data-worker-asks-note>
          {note}
        </p>
      )}
      {shown && (
        <>
          <div className="wa-head" data-kind={askKind(shown.request)}>
            <span className="wa-tag">{t('workerAsks.tag')}</span>
            <strong className="wa-who" data-worker-asks-who title={who}>
              <span>{nameOf(t, shown)}</span>
              <span className="wa-title">{spaced}</span>
              <span>{t('workerAsks.want', { want: wantOf(t, shown) })}</span>
            </strong>
            <button type="button" className="wa-open" data-worker-asks-open={shown.session.cardId} onClick={open}>
              {t('workerAsks.open')}
            </button>
          </div>
          {/* there with nobody waiting too, and one line however many are: a request
              that arrives must not move the one that is being answered */}
          <div className="wa-line">
            {/* the words stand in the name's place: a line of their own would take the request's room */}
            {note === '' ? (
              <span className="wa-name" title={title ?? shown.session.name}>
                {title ?? shown.session.name}
              </span>
            ) : (
              <span className="wa-name wa-said" title={note} data-worker-asks-note>
                {note}
              </span>
            )}
            {waiting.length > 0 && (
              <div
                className="wa-waiting"
                data-worker-asks-waiting
                role="group"
                aria-label={t('workerAsks.waitingLabel')}
                onWheel={(e) => void (e.currentTarget.scrollLeft += e.deltaY)}
              >
                <span>{t('workerAsks.waiting', { count: waiting.length })}</span>
                {waiting.map((a) => (
                  <button
                    key={a.request.requestId}
                    type="button"
                    data-worker-asks-jump={a.request.requestId}
                    aria-label={askedBy(t, a)}
                    title={askedBy(t, a)}
                    onClick={() => jumpTo(a)}
                  >
                    {nameOf(t, a)}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div
            // a new request is new controls, never the last one's with other words in them
            key={id}
            ref={body}
            className="wa-body"
            // too little room to read it in: the text and its buttons are kept, out
            // of sight and out of reach, so that they can be measured
            data-small={small || undefined}
            data-worker-asks-request={id}
            // would a press count now?
            data-armed={armed && still}
            onClickCapture={onClick}
            onKeyDownCapture={onKey}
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
              <ApprovalBar
                approval={shown.request}
                queued={0}
                onDecide={decide}
                onAllowFile={allowFile}
                colorScheme={props.colorScheme}
                away
              />
            )}
            {more !== null && !small && (
              // seen, not heard: a screen reader reads the text to its end
              <span className="wa-more" style={{ insetBlockEnd: more + 4 }} data-worker-asks-more aria-hidden>
                {t('workerAsks.more')}
              </span>
            )}
            {small && (
              <p className="wa-small" data-worker-asks-small>
                {t('workerAsks.small')}
              </p>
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
