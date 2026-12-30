// The counts in the Sessions list that call the user, and what they count (issue
// 2298): "2 waiting for you" names the two and why on hover, and a click goes to
// the first of them. On a PM's row, a project's heading, the foot of the list and
// the line across the top, all from `shared/pm-board`'s `calledOf`, so a count
// and what it names cannot disagree.
//
// With the keyboard: `CallsPeek`, a button for each such count, which is out of
// sight until the focus is on it and then says the same in a small panel. The
// count itself cannot be one: it stands inside the row's own button.
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { CALLS, type Call, type Called } from '../../../shared/pm-board';
import { revealItem } from '../lib/board-reveal';
import { shownStatusOf, useListStands } from '../lib/pm-records';
import { showBoard } from '../lib/pm-role';
import { CALL_TONE, callWords } from '../lib/pm-view';
import { openSessionLink } from '../lib/session-link';
import { sessionStore } from '../store/session-store';
import { namesItem } from './PmRow';
import '../theme/pm-board.css';
import '../theme/project-row.css';

/** Named one by one up to here; the rest are counted. */
const NAMED = 8;
/** A reason can be a page: the board has all of it. */
const REASON_MAX = 240;

/** Why this one is counted, in a few words, or in the PM's own. */
function why(t: TFunction, c: Called): string {
  const move = c.row?.move;
  if (c.call === move?.tone && move.tone !== 'needs') {
    return move.reason.length > REASON_MAX ? `${move.reason.slice(0, REASON_MAX - 1)}\u2026` : move.reason;
  }
  if (c.call !== 'needs') return t(`calls.why.${c.call}`);
  const question = move?.tone === 'needs' && move.cardId === c.cardId ? move.why === 'question' : c.cardId !== undefined && shownStatusOf(c.cardId) === 'needs-input';
  return t(question ? 'calls.why.question' : 'calls.why.approval');
}

/** "T-1 Fix the login: sign in first", a line for each. */
function linesOf(t: TFunction, called: readonly Called[]): string[] {
  const titles = new Map(sessionStore.getState().sessions.map((s) => [s.id, s.title]));
  const lines = called.slice(0, NAMED).map((c) => {
    const { item } = c.row ?? {};
    const who = item ? (namesItem(item.title, item.id) ? item.title : `${item.id} ${item.title}`.trim()) : (titles.get(c.cardId ?? '') ?? '');
    return t('calls.line', { who, why: why(t, c) });
  });
  return called.length > NAMED ? [...lines, t('calls.more', { n: called.length - NAMED })] : lines;
}

/** To the first of them: its item on the PM's board, else the session itself. Starts nothing. */
function goTo(called: readonly Called[]): void {
  const c = called[0];
  if (!c) return;
  if (c.pm !== undefined && c.row) {
    revealItem(c.pm, c.row.job.id, c.row.item.id);
    showBoard(c.pm);
  } else if (c.cardId !== undefined) openSessionLink(c.cardId, 'call-count');
}

const isCall = (key: string): key is Call => (CALLS as readonly string[]).includes(key);
const ofKind = (called: readonly Called[], call: Call): Called[] => called.filter((c) => c.call === call);

/** Between two of them. A line can end after it, and nowhere else (project-row.css). */
export function CallDot(): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <>
      <span className="pm-dot">{t('pmBoard.row.join')}</span>
      <wbr />
    </>
  );
}

/**
 * One word of a summary. One that calls the user says on hover what it counts, and a click goes there.
 * `onGo`: what else that click does, first.
 */
export function CallWord(props: { word: string; text: string; called: readonly Called[]; onGo?: () => void } & Omit<React.HTMLAttributes<HTMLSpanElement>, 'onClick'>): React.JSX.Element {
  const { t } = useTranslation();
  const { word, text, called, onGo, ...rest } = props;
  const mine = isCall(word) ? ofKind(called, word) : [];
  if (mine.length === 0) return <span {...rest}>{text}</span>;
  return (
    <span
      {...rest}
      data-call-count={word}
      title={[...linesOf(t, mine), t(mine[0].row ? 'calls.openBoard' : 'calls.openSession')].join('\n')}
      onClick={(e) => {
        // the row or the heading it stands on has a click of its own
        e.stopPropagation();
        onGo?.();
        goTo(mine);
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {text}
    </span>
  );
}

/** The same for the keyboard: beside the row's button, and in sight only while the focus is on it. */
export function CallsPeek(props: { called: readonly Called[]; of: string; onGo?: () => void }): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <>
      {CALLS.map((call) => {
        const mine = ofKind(props.called, call);
        if (mine.length === 0) return null;
        const count = callWords(t, call, mine.length);
        const lines = linesOf(t, mine);
        const go = t(mine[0].row ? 'calls.openBoard' : 'calls.openSession');
        return (
          <button
            key={call}
            type="button"
            className="calls-peek"
            data-calls-peek={call}
            aria-label={t('calls.spoken', { count, of: props.of, lines: lines.map((l) => (/[.!?\u2026]$/.test(l) ? l : `${l}.`)).join(' '), go })}
            onClick={(e) => {
              e.stopPropagation();
              props.onGo?.();
              goTo(mine);
            }}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <b data-tone={CALL_TONE[call]}>{count}</b>
            {lines.map((l, i) => (
              <span key={i}>{l}</span>
            ))}
            <i>{go}</i>
          </button>
        );
      })}
    </>
  );
}

/**
 * What calls the user beside "N need you", for the whole list: "1 crashed · 2
 * waiting for you". Its foot and the line across the top say it, quieter than
 * that number, so that what is scrolled out of sight is still said (issue 2341).
 */
export function OtherCalls(): React.JSX.Element | null {
  const { t } = useTranslation();
  const { stands, called } = useListStands();
  const calls = CALLS.filter((c) => c !== 'needs' && stands[c] > 0);
  if (calls.length === 0) return null;
  const words = calls.map((c) => callWords(t, c, stands[c]));
  return (
    <span data-other-calls title={words.join(t('pmBoard.row.join'))}>
      {calls.map((c, i) => (
        <React.Fragment key={c}>
          {i > 0 && <CallDot />}
          <CallWord word={c} text={words[i]} called={called} data-tone={CALL_TONE[c]} data-other-call={stands[c]} />
        </React.Fragment>
      ))}
    </span>
  );
}
