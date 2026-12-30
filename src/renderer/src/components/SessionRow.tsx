// One session, as a row (#1143).
//
// Lifted out of SessionsRail.tsx, where it was a closure over the whole rail,
// so that the sessions strip's drop-down lists can draw THE SAME ROW rather
// than a second one that agrees with it today. The three rules at the top of
// SessionsRail.tsx (no icon, a needy row is loud, the ring is the only
// animation) are rules about this row, and bind it wherever it is drawn.
//
// It is presentational. What a drag means, where the context menu opens,
// which row is being renamed and what has been typed into it so far are facts
// about the LIST the row is in, so they arrive as props: the rail and the
// strip answer them differently.
//
// ONE ROW, THREE DRAWINGS (issue 2198). The Sessions list has a look
// (`lib/list-look`): boxed, or one of two with no boxes. What a row IS (its
// state, its words, what it can do) is worked out once, and every piece of it
// (the word, the marks, the buttons, the AI's icon) is made once; the look
// only says where the pieces go. The boxed row's own styles are inline, as
// they always were; the other two are `theme/list-look.css`. So a new state or
// a new button is written here once and is in all three.
//
// A PM'S ROW is this row with its pieces in another order (issue 2354), the same
// in all three looks and always one line: the PM badge where another row has the
// AI's icon, the name, its branch while there is room, then how it stands in
// words, and the icon with its ring at the far end.
import { useNoteVars } from '../lib/note-colours';
import React from 'react';
import { ShowingMark } from './ShowingMark';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { RailSession } from '../model/types';
import { MAX_RAIL_DEPTH, railDepthIndent } from '../lib/dispatch-lineage';
import { useItemOfWorker } from '../lib/pm-records';
import { usePmRowFacts, type PmRowFacts } from '../lib/pm-row-facts';
import { useListLook } from '../lib/list-look';
import { SESSION_CALLS, type SessionCall } from '../../../shared/pm-board';
import { attentionPaint, presentStatus, waitPaint, type RailStatusName } from '../lib/rail-view';
import { useBackgroundTasks } from '../lib/use-background';
import { RemoteControlBadge, useRemoteControlOn } from './RemoteControl';
import { backgroundTooltip } from '../lib/background-view';
import { approvalAttrs, approvalHint, approvalLeftWord, NO_APPROVAL, NO_CARDS, type ApprovalWatch } from '../lib/approval-watch';
import { useApprovalWatch } from '../lib/use-approval-watch';
import { useShownStatus } from '../lib/use-shown-status';
import { dismissWaiting, isDismissClick } from '../lib/seen';
import { tint } from '../lib/tint';
import { AiBadge, useAiName } from './AiBadge';
import { mostUrgent, NeedMark, needKind, type NeedKind } from './NeedMark';
import { CallDot, CallsPeek, CallWord } from './CallCounts';
import { useSessionNote } from '../lib/session-notes';
import { useHasWorkers } from '../lib/session-workers';
import { HelpersLine, WorkerRollup } from './WorkerRow';
import { StartedChip, StartedRollup, startedChipClicked } from './StartedBy';
import { openStarterOf } from '../lib/started-sessions';
import { FOLD_ROOM, PmFold, PmTag, useItemWord, WorkerItem, type PmFoldProps } from './PmRow';
import { DEFAULT_TASK_LABEL_SIZE, LABEL_LINES } from '../../../shared/task-label-size';

/**
 * The rename box.
 *
 * THE DRAFT IS NOT STATE HERE, and that is deliberate. A row is unmounted and
 * remounted whenever its list re-parents it: into or out of the sticky pinned
 * block, or into a folder group that forms when a second session opens beside
 * it. Neither needs the user to do anything. A draft kept in this component
 * would come back as the old name halfway through typing a new one, and Enter
 * would then commit the old name.
 */
function RenameField(props: {
  draft: string;
  onDraftChange: (draft: string) => void;
  onRename: (name: string) => void;
  onEnd: () => void;
}): React.JSX.Element {
  const draft = props.draft;
  return (
    <input
      autoFocus
      value={draft}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => props.onDraftChange(e.target.value)}
      onBlur={() => props.onEnd()}
      /* A BLANK NAME IS NOT A RENAME (#294).
         An empty commit used to put `''` in the store as a legal title,
         and every display site (card header, tab, close confirm) grew its
         own "empty counts as absent" rule to compensate. Worse, the rail
         row itself renders the raw title, so the session went nameless in
         the one place you would go to fix it.
         Two guards, deliberately: main's `sessions:renameCard` is what
         makes `''` impossible, and this is what makes the FIELD behave —
         in the idiom it already has for an edit that goes nowhere. Escape
         and blur both end the edit and leave the name that was there, and
         so does this; a rejection the user cannot dismiss is a trap. The
         name is trimmed on the way through for the same reason the task
         label is — surrounding whitespace is never what was meant, and it
         is what makes "blank" a rule you can state. */
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          // CONSUMED (#1143). In the strip's list, ending the edit hands the
          // keyboard back to this row's button, and a button that gains focus
          // while Enter is still going down is "clicked" by that same Enter —
          // which there means "go to this session" and closes the list. See
          // `StripRenameBox`, where it was found.
          e.preventDefault();
          const name = draft.trim();
          if (name) props.onRename(name);
          props.onEnd();
        }
        if (e.key === 'Escape') props.onEnd();
      }}
      style={{
        inlineSize: '100%',
        background: 'var(--panel2)',
        color: 'var(--text)',
        border: '1px solid var(--control-edge)',
        borderRadius: 4,
        fontSize: 11.5,
        fontFamily: 'var(--font-ui)',
      }}
    />
  );
}

/**
 * What a session is called out loud: its name, pinned or not, what it is
 * doing, what it is working on, and what other sessions have left in it.
 *
 * A function of its own since #1143: the strip's pill is a second control that
 * stands for a session, and two controls for one session must not describe it
 * differently.
 */
/** A session as its surfaces SHOW it: its status may be the derived "background" (#1752). */
export type ShownSession = Omit<RailSession, 'status'> & { status?: RailStatusName };

export function sessionSpokenName(
  t: TFunction,
  s: ShownSession,
  isPinned: boolean,
  waiting: number,
  /** the AI it runs on (#1319): the badge shows it, and the badge is hidden
   *  from a screen reader inside a labelled control */
  ai?: string
): string {
  // #1434 added ", allowing all without asking" here, to go with a ✓✓ mark
  // beside the row. Dan removed the mark (#1462), and the words went with it:
  // the mode chip under the prompt box is the one place that is said.
  return baseSpokenName(t, s, isPinned, waiting, ai);
}

function baseSpokenName(
  t: TFunction,
  s: ShownSession,
  isPinned: boolean,
  waiting: number,
  ai?: string
): string {
  const p = presentStatus(s.status);
  const status = s.asleep?.failed ? 'railStatus.asleepFailed' : p.labelKey;
  return t(isPinned ? 'rail.rowLabelPinned' : 'rail.rowLabel', {
    title: ai ? t('rail.rowTitleAi', { title: s.title, ai }) : s.title,
    state: ((): string => {
      // #877: the label is announced WHENEVER there is one, including
      // on a row that needs you. It used to be dropped in exactly
      // that case — so the one moment you most want to know WHICH
      // piece of work is asking, the row stopped saying. The ask
      // (`p.labelKey`) still leads, because that is the demand; the
      // label follows as the detail.
      const state = s.taskLabel
        ? t('rail.rowDetail', { detail: s.taskLabel, state: t(status) })
        : t(status);
      const owed = s.owed ?? 0;
      const here = waiting > owed ? t('rail.rowWaiting', { state, count: waiting - owed }) : state;
      return owed > 0 ? t('rail.rowOwed', { state: here, count: owed }) : here;
    })(),
  });
}

/** Its card is folded away in the workspace: the dashed outline's place, where nothing has an outline. */
export function AwayGlyph(): React.JSX.Element {
  return (
    <svg aria-hidden data-away-glyph className="away-glyph" width="11" height="10" viewBox="0 0 11 10">
      <path d="M1 3V1h9v8H1V7M1 5h5M4.2 3 6.2 5 4.2 7" />
    </svg>
  );
}

/**
 * Is this very thing being dragged? The looks with no boxes fade it, so the
 * line that says where it lands is the strongest thing there. A beat late: the
 * picture that follows the pointer is taken as the drag starts, and is not faded.
 */
export function useDragFade(
  on: boolean,
  on2: { onDragStart?: React.DragEventHandler<HTMLDivElement>; onDragEnd?: React.DragEventHandler<HTMLDivElement> }
): {
  dragging: boolean;
  dragProps: { onDragStart?: React.DragEventHandler<HTMLDivElement>; onDragEnd?: React.DragEventHandler<HTMLDivElement> };
} {
  const [dragging, setDragging] = React.useState(false);
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  React.useEffect(() => {
    return () => clearTimeout(timer.current);
  }, []);
  const { onDragStart, onDragEnd } = on2;
  if (!on || !onDragStart) return { dragging: false, dragProps: { onDragStart, onDragEnd } };
  return {
    dragging,
    dragProps: {
      onDragStart: (e) => {
        onDragStart(e);
        timer.current = setTimeout(() => setDragging(true), 0);
      },
      onDragEnd: (e) => {
        clearTimeout(timer.current);
        setDragging(false);
        onDragEnd?.(e);
      },
    },
  };
}

/**
 * The insertion line. `--status-working-ink` is the app's one per-theme-tuned
 * accent (tokens.css) — the same one the focus ring uses, because this is the
 * same kind of statement: here is where the thing you are doing will land. On a
 * row, or on a row with all that is under it (issue 2188).
 */
export function DropLine(props: { edge: 'before' | 'after' }): React.JSX.Element {
  const { plain } = useListLook();
  return (
    <span
      aria-hidden
      data-drop-line={props.edge}
      style={plain ? undefined : {
        position: 'absolute',
        insetInline: 0,
        [props.edge === 'before' ? 'insetBlockStart' : 'insetBlockEnd']: -2,
        blockSize: 2,
        borderRadius: 1,
        background: 'var(--status-working-ink)',
      }}
    />
  );
}

/** What calls the user from under a folded row: "1 session under it needs you · 1 crashed". */
function underWords(t: TFunction, n: Record<SessionCall, number>): string {
  return SESSION_CALLS.filter((c) => n[c] > 0)
    .map((c) => t(`rail.tree.calls.${c}`, { n: n[c] }))
    .join(t('rail.rollupJoin'));
}

/**
 * What a session is called out loud on a row of its own, or on the row of the
 * project it is the PM of: `sessionSpokenName`, and with it everything the
 * row's marks say, which are decoration.
 */
export function useSpokenRow(
  s: ShownSession,
  f: { pinned: boolean; waiting: number; folded?: boolean; /** what is folded away under it and calls the user */ under?: Record<SessionCall, number> }
): string {
  const { t } = useTranslation();
  const ai = useAiName(s.providerId);
  const remoteOn = useRemoteControlOn(s.id);
  const { note, waiting } = useSessionNote(s.id);
  const plain = sessionSpokenName(t, s, f.pinned, f.waiting, ai);
  const name = remoteOn ? t('remoteControl.spoken', { label: plain }) : plain;
  // the sticky note (#1544) is said too: its marker is decoration
  const noted = note ? t(note.by === 'ai' ? 'rail.rowNoteAi' : 'rail.rowNote', { label: name, note: note.text }) : name;
  // the waiting note (#1544 part 4) leads: it is what the AI needs
  const asked = waiting ? t('rail.rowWaitingNote', { label: noted, note: waiting.text }) : noted;
  const under = f.under ? underWords(t, f.under) : '';
  const said = under ? t('rail.rowDetail', { detail: under, state: asked }) : asked;
  return f.folded ? t('strip.pillFolded', { name: said }) : said;
}

/** The small marks after a session's name: its two notes, and the pin. */
export function RowMarks(props: { cardId: string; pinned: boolean }): React.JSX.Element {
  const { t } = useTranslation();
  const { note, waiting } = useSessionNote(props.cardId);
  // #1601: the markers wear the picked note colours too
  const waitingVars = useNoteVars('waiting');
  const noteVars = useNoteVars('session');
  return (
    <>
      {/* The waiting note's marker (#1544 part 4): the "needs you" yellow,
          because the AI stopped needing something from you. */}
      {waiting && (
        <span
          aria-hidden
          data-rail-waiting-note={props.cardId}
          title={t('sessionNote.railWaitingHint', { note: waiting.text })}
          style={{
            inlineSize: 11,
            blockSize: 11,
            flexShrink: 0,
            borderRadius: 2,
            ...waitingVars,
            background: 'var(--waiting-paper, color-mix(in srgb, var(--status-needs-input) 42%, white))',
            boxShadow: 'inset 0 -2px 0 var(--status-needs-input)',
          }}
        />
      )}
      {/* The sticky note's marker (#1544): a small square of the note's mint
          paper, the note on hover, a blue ring when the AI wrote it.
          Decoration to a screen reader — the note is in the row's name. */}
      {note && (
        <span
          aria-hidden
          data-rail-note={props.cardId}
          data-note-by={note.by}
          title={t(note.by === 'ai' ? 'sessionNote.railHintAi' : 'sessionNote.railHint', { note: note.text })}
          style={{
            inlineSize: 11,
            blockSize: 11,
            flexShrink: 0,
            borderRadius: 2,
            ...noteVars,
            background: 'var(--note-paper)',
            boxShadow: 'inset 0 -2px 0 var(--note-paper-edge)',
            outline: note.by === 'ai' ? '2px solid var(--note-ai)' : undefined,
            outlineOffset: 1,
          }}
        />
      )}
      {/* §5.8's pin (E9-09), on the row itself. AFTER the name block and
          not before it: a marker in front of the title would indent the
          pinned row's name away from every other row's, so the one row
          you pinned is the one that no longer lines up. Decoration to a
          screen reader — the fact is folded into the row button's own
          accessible name, where it is read as part of "this
          session" rather than as a loose glyph beside it. */}
      {props.pinned && (
        <span
          aria-hidden
          title={t('rail.pinnedHint')}
          style={{ fontSize: 9, lineHeight: 1, flexShrink: 0, color: 'var(--muted)' }}
        >
          {t('rail.pinIcon')}
        </span>
      )}
    </>
  );
}

/**
 * #774: what other sessions have left here. Decoration, like
 * every other mark on the row — the count is in the row button's
 * accessible name.
 *
 * IN THE STATUS COLUMN, NOT REPLACING THE STATUS GLYPH: what the
 * session is doing and what is waiting for you in it are
 * independent facts, and a working session with a message in it
 * is the normal case rather than a corner. It sits ABOVE the
 * glyph so the status column still ends on the glyph every row
 * has, and it is BLUE, the same ink the Session tab's badge
 * uses. It was the "needs input" yellow until #1165: a message
 * waiting to be read is something to read, not a session
 * blocked on you (it is kept out of the "N need you" count for
 * the same reason), and yellow is now for that and nothing
 * else. Rule 3 of SessionsRail.tsx's header holds: no
 * animation.
 */
export function WaitingCount(props: {
  cardId: string;
  count: number;
  /** how many of them wait for a PM the user closed, and what is said of those (issue 2432) */
  owed?: { count: number; words: string };
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const { count, owed } = props;
  const here = count - (owed?.count ?? 0);
  if (count === 0) return null;
  return (
    <span
      aria-hidden
      data-rail-waiting={props.cardId}
      title={[...(here > 0 ? [t('rail.waitingHint', { count: here })] : []), ...(owed ? [owed.words] : [])].join('\n')}
      style={{
        minInlineSize: 16,
        blockSize: 16,
        borderRadius: 8,
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        paddingInline: 4,
        fontFamily: 'var(--font-ui)',
        fontWeight: 700,
        fontSize: 9.5,
        lineHeight: 1,
        color: 'var(--status-working-ink)',
        background: tint('var(--status-working)', 18),
      }}
    >
      {count}
    </span>
  );
}

export interface SessionRowProps {
  session: RailSession;
  /** This is a PM session: its row is in the PM's own order (see the top of this file) */
  isPm?: boolean;
  /** the button that folds the sessions listed under it (issues 2144, 2183); absent when there are none, or nowhere to fold them */
  fold?: PmFoldProps;
  /**
   * What the folded sessions would have said on their own rows: how many of
   * them call the user and why, and the approval one of them is waiting on.
   */
  hides?: { calls: Record<SessionCall, number>; approval: ApprovalWatch; need?: NeedKind };
  /**
   * The PM session whose tree this one is in: the row is one line, led by the
   * item it is on. "Started by" is not said again: the tree says it.
   */
  underPm?: string;
  /**
   * This row IS its item's line under the PM (issue 2256): the item's number
   * and title, where another row has the session's name.
   */
  line?: boolean;
  /**
   * The line that counts its helpers, and folds their rows open and shut
   * (issue 2256). Absent where those rows have no place (the strip's lists):
   * the row then only counts them.
   */
  helpers?: { open: boolean; controls: string; onToggle: () => void };
  /** why its list counts this session as calling the user, if it does (#1137, issue 2341) */
  call?: SessionCall;
  /** finished, and nobody has looked (#1219): the OTHER count, never both */
  finished?: boolean;
  /** the card the grid is currently showing, for the selected-row tint */
  selected: boolean;
  pinned: boolean;
  /** messages other sessions have left here, waiting for the user (#774) */
  waiting: number;
  /**
   * How deep the row is in the tree of who was started for whom (issue 2183);
   * absent at the top. The list it is in draws that: `treeIndent` for one with
   * no containers of its own to indent (the strip's lists).
   */
  treeDepth?: number;
  treeIndent?: boolean;
  /**
   * How many lines the task label may take (#877) — `LABEL_LINES` from the
   * shared size vocabulary, never a number invented by a caller. Omitted reads
   * as the DEFAULT size, which is the truth for a render test that never
   * mentions it.
   */
  labelLines?: number;
  /** show the rename box in place of the name */
  editing: boolean;
  /** what the rename box holds; the list's, so it outlives a remount of the row */
  draft: string;
  onDraftChange: (draft: string) => void;
  /** draw the insertion line on this side of the row (#559) */
  dropEdge?: 'before' | 'after';
  /**
   * This session's place in the jump order — the N of `Ctrl+N` (#1143).
   *
   * Only the strip's drop-down lists pass it. The rail never has: there the
   * position is the row's place on screen, where you can count it. A list that
   * opens from a group entry has no such place — the entry shows a range and
   * the rows say which is which.
   */
  ordinal?: number;
  /**
   * This is the session the last jump landed on, for the beat that says so
   * (§5.8). The rail and the strip's lists both pass it: since #1164 there is
   * no row of lamps, and this outline is the whole of that signal.
   */
  flash?: boolean;
  /**
   * Its card is collapsed or hidden: not on screen until asked for (#1143).
   * The rail and the strip's lists both pass it: since #1164 there is no
   * Collapsed strip, and this dashed edge is the only thing that says so.
   */
  folded?: boolean;
  onFocus: () => void;
  onClose: () => void;
  /** a non-blank, trimmed name; the edit ends either way */
  onRename: (name: string) => void;
  onStartRename: () => void;
  onEndRename: () => void;
  onDragStart?: React.DragEventHandler<HTMLDivElement>;
  onDragEnd?: React.DragEventHandler<HTMLDivElement>;
  onDragOver?: React.DragEventHandler<HTMLDivElement>;
  onDrop?: React.DragEventHandler<HTMLDivElement>;
  onContextMenu?: React.MouseEventHandler<HTMLDivElement>;
}

export function SessionRow(props: SessionRowProps): React.JSX.Element {
  return props.isPm ? <PmSessionRow {...props} /> : <Row {...props} />;
}

/** What only a PM's row asks for is asked here, so that no other row does. */
function PmSessionRow(props: SessionRowProps): React.JSX.Element {
  return <Row {...props} pm={usePmRowFacts(props.session, !!props.fold?.folded)} />;
}

function Row(props: SessionRowProps & { pm?: PmRowFacts }): React.JSX.Element {
  const { t } = useTranslation();
  const { look, plain } = useListLook();
  const { pm } = props;
  const { dragging, dragProps } = useDragFade(plain, props);
  // the status as it is SHOWN: a held question says "question", not
  // "approval", though main gives both the same status (#1351)
  const shown = { ...props.session, status: useShownStatus(props.session.id, props.session.status) };
  const s = shown;
  const p = presentStatus(s.status);
  // WHO CALLS YOU is the count's own answer (#1137), not the status's: a row
  // is lit exactly when its session is one of those that are counted.
  const paint = attentionPaint(s.status, props.call, props.finished);
  // #1202: an approval runs out, so the row that is waiting on one moves, and
  // says how long is left. Lit by the same rule as the tint above.
  const approval = useApprovalWatch(
    s.status === 'needs-permission' ? [s.id] : NO_CARDS
  );
  // ...the CLOCK is read for every held approval (#1351: a dismissed one is
  // still held, and its word says how long it has left), but the PULSE stays
  // the count's (#1202): it never claims an approval the count has dropped
  const own = paint.call === 'needs' ? approval : NO_APPROVAL;
  const pulse = own.active ? own : (props.hides?.approval ?? NO_APPROVAL);
  // #1351: a session WAITING on you says so whether or not the count is still
  // on it; `paint.lit` keeps the 4px bar and the bold
  const wait = waitPaint(s.status, paint);
  const hue = `var(--status-${paint.token})`;
  const ink = `var(--status-${paint.token}-ink)`;
  const accent = s.accent ?? 'var(--faint)';
  const selected = props.selected;
  const isPinned = props.pinned;
  const waiting = props.waiting;
  const indent = railDepthIndent(props.treeIndent ? props.treeDepth : undefined);
  const helped = useHasWorkers(props.helpers ? s.id : undefined);
  // the line of an item says the item; its session is what a click opens
  const lineOf = useItemOfWorker(props.line ? props.underPm : undefined, s.id);
  const title = lineOf?.title.trim() || s.title;
  // a row under another keeps the arrow's place when it has none, so its name
  // starts further in than the name above it, which does have one (issue 2183)
  const noArrow = !props.fold && (!!pm || props.underPm !== undefined || props.treeDepth !== undefined);
  // SELECTION OWNS THE FILL (#1405). A waiting row used to outrank selection
  // with a gold wash, so two waiting rows looked the same and the list could
  // not say which session was open. Waiting is said by the word (in its ink)
  // and the start bar (in its hue); the tint is the open session's alone.
  const rowTint = selected ? tint(accent, 10) : 'transparent';
  // the state's word, the same as every other surface's since #1752, and an
  // approval's time left beside it (#1202's clock, said on the row now)
  // one that could not be woken says so (issue 2377)
  const word = t(s.asleep?.failed ? 'status.asleepFailed' : p.shortKey);
  const left = approvalLeftWord(t, approval);
  const stateWord = left ? t('rail.stateClock', { state: word, left }) : word;
  // a finished turn nobody has dismissed (#1413): `s` is the SHOWN status, so
  // a dismissed one already reads calm here. Not while a review that came back
  // says the same word: that is dealt with on the review, not dismissed
  const dismissable = s.status === 'done' && props.call !== 'waiting' && props.underPm === undefined;
  // what it is waiting on, when that is background work (#1752)
  const background = useBackgroundTasks(s.id);
  const backgroundHint = s.status === 'background' ? backgroundTooltip(t, background) : undefined;
  // under a PM session, where its item stands says more than "working" does
  // (unless the session itself calls you: then the count and the word agree)
  const itemWord = useItemWord(props.call ? undefined : props.underPm, s.id, s.status);
  const summaryId = React.useId();
  const spoken = useSpokenRow(lineOf ? { ...s, title: t('rail.lineOf', { id: lineOf.id, title, session: s.title }) } : s, {
    pinned: isPinned,
    waiting,
    folded: props.folded,
    // the PM's own line says how many
    under: props.isPm ? undefined : props.hides?.calls,
  });

  // ── the pieces, each made once and placed by the look ──
  // Why it needs you, or why a session folded away under it does: a mark with
  // a shape of its own, in the looks that have no box to say it with.
  const need = plain ? mostUrgent([needKind(paint), props.hides?.need]) : undefined;
  // Status column does not write "working": the icon turns. The word is still
  // there for a screen reader, and in what the row says on hover.
  const quietWord = look === 'column' && s.status === 'working' && !itemWord && !pm;
  // ...and under a PM session the word is its item's stage, which can be called
  // anything, "Working" too. In the look that leaves "working" out, it says that
  // it is a stage.
  const railWord = !itemWord
    ? stateWord
    : look === 'column' && itemWord.stage
      ? t('rail.stage', { stage: itemWord.word })
      : itemWord.word;
  const level = Math.min(props.treeDepth ?? 0, MAX_RAIL_DEPTH);
  // the tree says who started it, when that session is the one above it
  const underStarter = plain && props.treeDepth !== undefined && props.treeDepth > 0;
  const stateEl = (
    <span
      // Named, like the title and the label beside it: the visible
      // state moved from the long ask on line 2 to this short word
      // (#877), and a spec that looks for it by its words is a spec
      // that breaks the next time the vocabulary is reworded.
      data-rail-state={s.id}
      id={props.underPm !== undefined ? `${summaryId}-state` : undefined}
      data-tone={itemWord?.tone}
      data-quiet={quietWord ? 'true' : undefined}
      // the user's own name for it, as long as they like: cut with an ellipsis
      data-stage={plain && itemWord?.stage ? 'true' : undefined}
      // the click target that dismisses "waiting" (#1413). Read by
      // the button's own click below; a keyboard user has the tab's
      // word, the card header's pill and "Mark as seen" in the menu
      data-dismiss-waiting={dismissable ? 'row' : undefined}
      title={dismissable ? t('rail.dismissWaitingHint') : backgroundHint}
      style={{
        // the ask's ink when it needs you, quiet otherwise — the
        // §5.8 ladder still reads at a glance, and the tint, the
        // 4px edge bar and the bold name all still carry it
        // …and a BLOCKED session whose event was dismissed keeps
        // the ink without the rest: off the count, still asking
        ...(plain
          ? { ['--word' as string]: itemWord ? 'var(--tone-ink)' : paint.stateInk || p.spinner ? ink : 'var(--muted)' }
          : {
              flexShrink: 0,
              fontFamily: 'var(--font-ui)',
              fontSize: 9,
              fontWeight: 700,
              color: itemWord ? 'var(--tone-ink)' : paint.stateInk ? ink : 'var(--muted)',
              whiteSpace: 'nowrap',
            }),
      }}
    >
      {railWord}
    </span>
  );
  const item = props.underPm !== undefined && <WorkerItem pmCard={props.underPm} cardId={s.id} title={title} id={summaryId} />;
  const marks = (
    <>
      <ShowingMark cards={[s.id]} />
      <RowMarks cardId={s.id} pinned={isPinned} />
    </>
  );
  const closeButton = (
    <button
      className="rail-x"
      title={t('rail.closeSession')}
      aria-label={t('rail.closeSession')}
      onClick={(e) => {
        e.stopPropagation();
        props.onClose();
      }}
      style={{ fontSize: 10 }}
    >
      {t('rail.closeSessionIcon')}
    </button>
  );
  // folded, a PM says what all that is under it comes to; else only how it is itself
  const pmWords = pm && pm.words.length > 0 && (
    <span data-pm-words>
      {pm.words.map((w, i) => (
        <React.Fragment key={w.key}>
          {i > 0 && <CallDot />}
          <CallWord word={w.key} text={w.text} called={pm.called} data-tone={w.tone} data-pm-word={w.key} />
        </React.Fragment>
      ))}
      {pm.ownToo && (
        <>
          <span className="pm-dot">{t('pmBoard.row.join')}</span>
          {stateEl}
        </>
      )}
    </span>
  );
  const waitingCount = (
    <WaitingCount cardId={s.id} count={waiting} {...(s.owed && pm?.owed ? { owed: { count: s.owed, words: pm.owed } } : {})} />
  );
  // The AI's icon in its status ring (#1293), where the status
  // glyph was. The state is still in the row button's own name and
  // in the short word on line 1; the badge is an image named
  // "<AI>, <status>", which is the one fact the row did not say
  // before: which AI this session is on.
  const remoteBadge = <RemoteControlBadge cardId={s.id} decorative />;
  const aiBadge = <AiBadge providerId={s.providerId} status={s.status} call={props.call} />;
  const hintLines = [
    // what the row is called, which it may have cut (a PM's is further on, with its branch)
    ...(pm ? [] : [title]),
    // the session's own name, where the row has its item's
    ...(lineOf ? [t('rail.lineSession', { session: s.title })] : []),
    // why its item is the user's move, which has a word on the row and no more
    ...(itemWord?.reason ? [itemWord.reason] : []),
    ...(pulse.active ? [approvalHint(t, pulse)] : []),
    ...(props.folded && !pulse.active ? [t('strip.pillFoldedHint')] : []),
    // all of a stage's name, which the row may have cut
    ...(plain && itemWord?.stage ? [t('rail.stage', { stage: itemWord.word })] : []),
    // the session's own state, where the row has no word for it
    ...(plain && (quietWord || itemWord) ? [word] : []),
    // nothing else says why this one does not go to sleep like the others (issue 2432)
    ...(s.scheduled ? [t('rail.scheduled')] : []),
    // a PM's name and branch in full, which the row may have cut, and its work
    ...(pm ? pm.hint : []),
  ];
  const hint = hintLines.length > 0 ? hintLines.join('\n') : undefined;
  // One hint at a time: with no boxes the last prompt's popup says these lines
  // too. It has nothing to show for a session that is not running.
  const hintInPopup = plain && s.liveId !== undefined;
  // A click on "waiting for you" takes the word away, and the row's buttons
  // would come to where it was, under a pointer that may click again. They stay
  // away until the pointer has left the row.
  const [held, setHeld] = React.useState(false);
  // ...of a PM too, when its row says that word and not only what its work comes to
  const wordIsButton = plain && dismissable && (!pm || pm.ownToo || pm.words.length === 0);

  return (
    <div
      className="rail-row"
      // `data-needs-you` is the SEMANTIC one — does a human have to act —
      // and is read by the specs. Its old companion `data-tinted` went with
      // the dead hover rule it existed for (#253): its only reader was
      // `.rail-row[data-tinted='true']:hover`, the exception that kept a
      // needy row's tint from being repainted. No hover rule, nothing to
      // except it from.
      // "needs you" is an approval or a question, and nothing else (issue
      // 2341). What calls you for something else is lit too, and says what.
      data-needs-you={paint.call === 'needs'}
      data-call={paint.call}
      data-finished={paint.finished ? 'true' : undefined}
      {...approvalAttrs(pulse)}
      // its own word for background work (#1752), not its colour's: a
      // `working` here would switch on the "working" looks' animation
      data-session-status={s.status === 'background' ? 'background' : p.token}
      // which of the three waiting states, for the specs and the stylesheet
      data-wait-state={wait.state}
      // which row is the session you have open, for the stylesheet (#718): a
      // "working" look repaints the tint and the edge bar that used to be the
      // only things saying so
      data-selected={selected ? 'true' : undefined}
      // §5.8's pinning contract (E9-09). An attribute rather than only a
      // glyph: the protection is a fact about the row that the e2e suite has
      // to be able to read, and styling may want it later.
      data-pinned={isPinned}
      data-pm={props.isPm ? 'true' : undefined}
      data-pm-not-started={pm && s.status === 'not-started' ? 'true' : undefined}
      data-under-pm={props.underPm}
      data-item-line={lineOf?.id}
      // the looks with no boxes (list-look.css)
      data-dragging={dragging ? 'true' : undefined}
      data-need={need}
      data-actions-held={held ? 'true' : undefined}
      onPointerLeave={held ? () => setHeld(false) : undefined}
      // #559: the row a drop would land against, and which side of it. Read
      // by the e2e — an insertion line is a 2px bar and nothing else on the
      // page can be asked whether it is in the right place.
      data-drop-edge={props.dropEdge}
      // only where the list has said what a drag means: a row that can be
      // picked up and dropped nowhere is a gesture that goes nowhere
      draggable={props.onDragStart !== undefined}
      {...dragProps}
      onDragOver={props.onDragOver}
      onDrop={props.onDrop}
      onClick={() => props.onFocus()}
      onDoubleClick={() => {
        // THE SECOND DOOR TO THE SAME FIELD (#687). The menu's Rename is
        // dimmed for a card main has never heard of, because
        // `sessions:renameCard` is `if (prior) upsert(...)` and would write
        // nothing while the next refresh painted the old name back. Gating one
        // of the two entry points would just move the silent no-op behind a
        // gesture with no label on it. Per ROW, not the rail menu's `notStartedRow`
        // — that one is about whichever row the menu was opened on.
        // Nor on an item's line (issue 2256): it says the item's title, and the
        // field would change the session's name, which the line does not show.
        if (s.status === 'not-started' || props.line) return;
        props.onStartRename();
      }}
      onContextMenu={props.onContextMenu}
      // #951: how deep the nesting put this row. An attribute because the e2e
      // has to be able to ask — indentation is a few pixels of padding and
      // nothing else on the page can be asked whether it is right.
      data-rail-depth={props.treeDepth}
      data-flash={props.flash ? 'true' : undefined}
      // hover shows this session's last prompt (#631, `LastPromptHover`)
      data-last-prompt-for={s.id}
      data-folded={props.folded ? 'true' : undefined}
      // the pill's own hint: a dashed edge is not self-explanatory
      data-last-prompt-hint={hintInPopup ? hint : undefined}
      title={hintInPopup ? undefined : hint}
      style={plain ? { ['--work-accent' as string]: accent, ['--lvl' as string]: level } : {
        // the session's own colour, for whichever "working" look is in force
        // (#718, tokens.css "a working session"). A row only says what its
        // colour is; the look is CSS.
        ['--work-accent' as string]: accent,
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        columnGap: 9,
        // only for the line that counts its helpers; every other row is one line
        flexWrap: helped && !props.editing ? 'wrap' : undefined,
        rowGap: 3,
        // LOGICAL padding, and the inline-start edge carries the nesting indent
        // (#951). Logical rather than `padding: '8px 8px 8px 13px'` because the
        // rail is mirrored in RTL and a nested row has to indent toward the
        // reading direction, not always to the right.
        paddingBlock: pm ? 6 : props.underPm === undefined ? 8 : 4,
        paddingInlineEnd: 8,
        paddingInlineStart: 13 + indent + (noArrow ? FOLD_ROOM : 0),
        borderRadius: 7,
        marginBlockEnd: 2,
        background: rowTint,
        // the post-jump beat (§5.8): the focus accent, drawn INSIDE the row so
        // it costs no layout and cannot be clipped by the list it is in
        boxShadow: props.flash ? 'inset 0 0 0 2px var(--status-working-ink)' : undefined,
        // folded away: the pill's dashed edge, on a row. An outline, so it
        // costs no layout and a row that is not folded is untouched.
        outline: props.folded ? '1px dashed var(--group-frame)' : undefined,
        outlineOffset: props.folded ? -1 : undefined,
      }}
    >
      {props.dropEdge && <DropLine edge={props.dropEdge} />}
      {!plain && <span
        aria-hidden
        data-accent-bar
        style={{
          position: 'absolute',
          insetInlineStart: 0,
          insetBlockStart: 3,
          insetBlockEnd: 3,
          // thickens to 4px when it needs you — legible from the far edge of
          // the screen without reading a word (the COUNT's, #1137) — and takes
          // the state's colour whenever the row is washed (#1351)
          inlineSize: paint.lit ? 4 : 2.5,
          borderRadius: '0 2px 2px 0',
          background: wait.washed ? hue : selected ? accent : tint(accent, 45),
        }}
      />}
      {look === 'column' && need && <NeedMark kind={need} />}
      {props.fold && <PmFold {...props.fold} name={s.title} />}
      {pm ? <PmTag id={`${summaryId}-tag`} /> : plain && aiBadge}
      {props.editing ? (
        <RenameField
          draft={props.draft}
          onDraftChange={props.onDraftChange}
          onRename={props.onRename}
          onEnd={props.onEndRename}
        />
      ) : (
        <>
          {/* The row's real control (#197). It carries the whole name block
              rather than just the title so the focus ring outlines what a
              sighted user reads as "the row", and so the sub-label — which is
              the ASK when the session needs you — is part of the accessible
              name instead of loose text beside it. */}
          <button
            type="button"
            className="rail-row-open"
            data-rail-open={s.id}
            // The state in words, because the only other place it appears is
            // the status glyph, which is decorative to a screen reader. The
            // detail is the row's OWN second line, and an `aria-label`
            // replaces the contents outright — so it has to be folded in here
            // or a task label would be readable to the eye and to nobody
            // else. (Not when the session needs you: the second line IS the
            // ask then, and the state already says it.)
            // …and a sibling's waiting message is wrapped around that same
            // `state` argument (#774) rather than given its own pair of row
            // labels. Composing keeps this at two row labels instead of four,
            // exactly as `rowDetail` already does for the task label — and it
            // has to be here at all because the mark beside the row is
            // `aria-hidden` decoration like every other glyph on the row.
            aria-label={spoken}
            // "this is the session the grid is showing" — a fact about the
            // rail's own list, which is what aria-current is for
            aria-current={selected ? 'true' : undefined}
            // the label replaces what is inside, and how the job stands, or
            // which item it is on and where that is, are inside
            aria-describedby={pm ? `${summaryId}-tag ${summaryId}` : props.underPm !== undefined ? `${lineOf ? '' : `${summaryId} `}${summaryId}-state${itemWord?.reason ? ` ${summaryId}-why` : ''}` : undefined}
            onClick={(e) => {
              // the row div below already focuses on click; without this the
              // mouse would run it twice
              e.stopPropagation();
              // a click on the "waiting" word dismisses it, and only that
              // (#1413): it is not a second way to open the session
              if (dismissable && isDismissClick(e.target)) {
                dismissWaiting(s.id);
                // a finger has left already when its click arrives, and nothing
                // would let the row go again
                if (wordIsButton && (e.nativeEvent as PointerEvent).pointerType === 'mouse') setHeld(true);
                return;
              }
              // a click on "started by ..." goes to the session that started
              // this one (#1800); when that session is gone, the row opens as usual
              if (startedChipClicked(e.target) && openStarterOf(s.id)) return;
              props.onFocus();
            }}
            style={{
              flex: 1,
              minInlineSize: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-start',
              gap: 2,
              background: 'transparent',
              border: 'none',
              padding: 0,
              margin: 0,
              textAlign: 'start',
              font: 'inherit',
              color: 'inherit',
              cursor: 'pointer',
            }}
          >
            {/* LINE 1 — the name, and the state as ONE SHORT WORD to its
                right (#877, the layout Dan picked off the mockup).

                The row used to show EITHER the label or the status on line 2,
                never both, so a session that needed you lost its task label
                entirely — at the one moment you most want to know which piece
                of work is asking. The short word is
                `presentStatus().shortKey` — the same `status.*` vocabulary the
                card header's pill uses, so two surfaces cannot describe one
                session differently.

                ⚠️ IT IS NOT DERIVED FROM `token`, which is what this first
                did. `token` is the COLOUR RAMP stem and the ramp collapses
                states that share a hue, so that spelling renamed a SUSPENDED
                session "idle" — the very distinction the rail exists to draw.
                CI caught it on Windows; `rail-view.test.ts` pins all three
                collapsed pairs now.

                The longer ask ("Wants
                permission to run") leaves the visible row and stays in the
                row button's accessible name, where nothing is lost to a
                screen reader. */}
            <div data-row-line style={{ display: 'flex', alignItems: 'baseline', gap: 6, inlineSize: '100%' }}>
              {!plain && item}
              {props.ordinal !== undefined && (
                // Decoration, like every other mark on the row: the chord is a
                // fact about the keyboard, not part of the session's name.
                <span
                  aria-hidden
                  data-rail-ordinal={props.ordinal}
                  style={{
                    flexShrink: 0,
                    minInlineSize: 12,
                    paddingInline: 3,
                    borderRadius: 3,
                    textAlign: 'center',
                    fontFamily: 'var(--font-mono)',
                    fontSize: 9,
                    lineHeight: 1.4,
                    color: 'var(--muted)',
                    background: 'var(--chip)',
                  }}
                >
                  {props.ordinal}
                </span>
              )}
              {plain || pm ? (
                <span data-row-name>
                  {item}
                  <span data-rail-title={s.id}>{title}</span>
                  {/* it gives its place up first (project-row.css) */}
                  {pm?.branch && <span data-pm-branch>{pm.branch}</span>}
                </span>
              ) : (
              <span
                // A NAMED hook, because the structural one broke here (#877).
                // Four e2e specs read the rail's order through
                // `[data-rail-open] > span` — the title was the button's first
                // direct child span until this row grew a flex wrapper, and
                // then that selector silently started returning the TASK
                // LABEL instead. Three tests failed on a mismatched string
                // rather than on anything to do with ordering, which is a
                // twenty-minute detour for whoever next touches this markup.
                data-rail-title={s.id}
                style={{
                  flex: 1,
                  minInlineSize: 0,
                  fontSize: 11.5,
                  fontWeight: paint.lit ? 700 : 600,
                  color: 'var(--text)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {title}
              </span>
              )}
              {/* where the buttons end when the next word is one itself (list-look.css) */}
              {wordIsButton && <i aria-hidden data-word-edge />}
              {plain ? (
                <span data-row-tail>
                  {marks}
                  {/* always in sight: it says that others can drive this session (#1782) */}
                  {remoteBadge}
                  {props.folded && <AwayGlyph />}
                  {waitingCount}
                  {pmWords || stateEl}
                </span>
              ) : (
                (pmWords || stateEl)
              )}
            </div>
            {/* LINES 2…N — the task label, in its own space.

                `labelLines` comes from the shared size vocabulary, so "full"
                means the same here as on the card header. The em dash holds
                ONE line open when there is no label yet: §5.11 asks that the
                row not reflow when one lands, and a label arrives late or
                never. */}
            {/* for a screen reader, which hears it after the name */}
            {pm && (
              <span id={summaryId} hidden>
                {pm.spoken}
              </span>
            )}
            {itemWord?.reason && (
              <span id={`${summaryId}-why`} hidden>
                {itemWord.reason}
              </span>
            )}
            {/* a worker session's row is one line: its item says what it is about */}
            {/* ...and with no boxes a row with nothing to say is one line: no dash */}
            {props.underPm === undefined && !props.isPm && (!plain || s.taskLabel) && (
            <span
              // The clamp is the only thing the size setting DOES, and it is
              // a computed style — so e2e needs a name to measure it on.
              data-rail-label={s.id}
              style={plain ? { WebkitLineClamp: props.labelLines ?? LABEL_LINES[DEFAULT_TASK_LABEL_SIZE] } : {
                fontFamily: 'var(--font-mono)',
                fontWeight: 400,
                fontSize: 9.5,
                lineHeight: 1.35,
                color: s.taskLabel ? 'var(--muted)' : 'var(--faint)',
                display: '-webkit-box',
                WebkitLineClamp: props.labelLines ?? LABEL_LINES[DEFAULT_TASK_LABEL_SIZE],
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden',
                maxInlineSize: '100%',
              }}
            >
              {s.taskLabel ?? '—'}
            </span>
            )}
            {/* what a fold hides, for a session with no summary to say it in (issue 2183) */}
            {!pm && props.hides && underWords(t, props.hides.calls) !== '' && (
              <span
                data-tree-needs={props.hides.calls.needs || undefined}
                data-tree-calls
                style={{ fontFamily: 'var(--font-ui)', fontSize: 10, fontWeight: 600, color: `var(--status-${props.hides.calls.needs > 0 ? 'needs-input' : props.hides.calls.crashed > 0 ? 'crashed' : 'waiting'}-ink)` }}
              >
                {underWords(t, props.hides.calls)}
              </span>
            )}
            {/* the helpers this session started (#1776): nothing for none */}
            {!props.helpers && <WorkerRollup cardId={s.id} />}
            {/* the real sessions this one started (#1800), and who started it */}
            {!pm && (
              <StartedRollup
                cardId={s.id}
                idle={s.status === 'done' || s.status === 'idle'}
                // their rows are listed under this one, and say everything but how many
                onlyReported={plain && props.fold !== undefined && !props.fold.folded}
              />
            )}
            {props.underPm === undefined && !pm && <StartedChip cardId={s.id} onlyReport={underStarter} />}
          </button>
          {pm && pm.called.length > 0 && <CallsPeek called={pm.called} of={s.title} />}
          {!plain && marks}
          <div
            data-row-actions
            style={plain ? undefined : {
              display: 'flex',
              // a worker session's row is one line, and a PM's: their buttons too
              flexDirection: props.underPm === undefined && !pm ? 'column' : 'row',
              alignItems: props.underPm === undefined && !pm ? 'flex-end' : 'center',
              gap: 4,
              flexShrink: 0,
              alignSelf: 'stretch',
            }}
          >
            {closeButton}
            {!plain && (
              <>
                {waitingCount}
                {remoteBadge}
                {aiBadge}
              </>
            )}
          </div>
          {look === 'tree' && need && <NeedMark kind={need} />}
          {plain && pm && aiBadge}
          {look === 'column' && selected && <span aria-hidden data-row-notch />}
          {helped && props.helpers && (
            <span data-row-helpers style={plain ? undefined : { flexBasis: '100%', display: 'flex', paddingInlineStart: props.fold ? FOLD_ROOM : 0 }}>
              <HelpersLine cardId={s.id} name={s.title} {...props.helpers} />
            </span>
          )}
        </>
      )}
    </div>
  );
}
