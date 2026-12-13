// A session's sticky note, drawn as a strip of paper (#1544, §5.11).
//
// Placement A, "above the prompt": the Session tab puts this between the
// conversation and the composer, where the eye lands on coming back to type.
// It shows the note (click the words to edit, × to delete it for good), or the
// editor when the card's 📝 button or the words were clicked. Nothing here
// talks to the session: the note is the user's label on the card, never part
// of the conversation.
import * as React from 'react';
import { useNoteVars } from '../lib/note-colours';
import { useTranslation } from 'react-i18next';
import { NOTE_QUICK_PICK_KEYS, SESSION_NOTE_MAX, type SessionNote } from '../../../shared/session-note';
import { switchWhen } from '../lib/ai-switch-view';
import { nativeConfirm } from '../lib/native-dialog';
import {
  askAiForNote,
  cancelEditingNote,
  deleteNote,
  dismissWaitingNote,
  sessionIsBusy,
  useNoteSession,
  saveNote,
  setNotePopoverOpen,
  startEditingNote,
  useNotePlacement,
  useSessionNote,
} from '../lib/session-notes';
import { useBackgroundTasks } from '../lib/use-background';
import { backgroundNoteLines, backgroundTooltip } from '../lib/background-view';

export interface SessionNoteStripProps {
  cardId: string;
  /** the session's AI by name, for an AI-written note's label */
  aiName?: string;
}

/** "You · Today 2:18 PM" / "✦ Claude · 3 Nov 2026, 9:40 AM" */
export function noteMeta(
  note: SessionNote,
  t: (key: string, vars?: Record<string, string>) => string,
  nowMs: number,
  locale?: string,
  aiName?: string
): string {
  // an automatic idle note (#1618) says so in place of the time: "auto, after 1 h idle"
  const when = note.auto
    ? t('sessionNote.autoIdle', { idle: idleSpan(note.auto.idleMinutes, t) })
    : noteWhen(note, t, nowMs, locale);
  const who =
    note.by === 'ai'
      ? aiName
        ? t('sessionNote.byAi', { ai: aiName })
        : t('sessionNote.byAiUnnamed')
      : t('sessionNote.byYou');
  return t('sessionNote.meta', { who, when });
}

/** "1 h", "90 min": how long the card sat idle before its automatic note. */
export function idleSpan(minutes: number, t: (key: string, vars?: Record<string, string>) => string): string {
  return minutes % 60 === 0
    ? t('sessionNote.idleHours', { n: String(minutes / 60) })
    : t('sessionNote.idleMinutes', { n: String(minutes) });
}

/** "Today 2:18 PM", or a date and time for an older note. */
export function noteWhen(
  note: SessionNote,
  t: (key: string, vars?: Record<string, string>) => string,
  nowMs: number,
  locale?: string
): string {
  const at = Date.parse(note.at);
  const sameDay = new Date(at).toDateString() === new Date(nowMs).toDateString();
  return sameDay ? t('sessionNote.today', { time: switchWhen(at, nowMs, locale) }) : switchWhen(at, nowMs, locale);
}

/** What a quick pick puts in the box: its words, ready to be continued. */
export function pickText(label: string): string {
  return label.replace(/…$/, ' ');
}

/**
 * Put focus back on this card's 📝 button once the editor or the note is gone,
 * so a keyboard user is not dropped onto the page body. Found in the strip's
 * own document: a popped-out card has its own.
 */
function refocusButton(from: Element | null, cardId: string, preferChip = false): void {
  const doc = from?.ownerDocument ?? document;
  requestAnimationFrame(() => {
    const find = (attr: string): HTMLElement | undefined =>
      Array.from(doc.querySelectorAll<HTMLElement>(`[${attr}]`)).find((b) => b.getAttribute(attr) === cardId);
    ((preferChip ? find('data-note-chip') : undefined) ?? find('data-note-button'))?.focus();
  });
}

/** How the paper is laid out in each placement. */
type Variant = 'band' | 'line' | 'corner' | 'popover';

const VARIANT_STYLE: Record<Variant, React.CSSProperties> = {
  // A: a band between the conversation and the prompt box
  band: { marginInline: 10, marginBlock: 6, paddingBlock: 7, borderRadius: 3 },
  // B: a full-width strip under the title bar, one line while it is read
  line: { paddingBlock: 5, borderRadius: 0 },
  // C: a small sticky taped over the conversation's top-right corner
  corner: {
    inlineSize: '100%',
    paddingBlock: 9,
    borderRadius: 2,
    transform: 'rotate(-1.4deg)',
    boxShadow: 'var(--window-shadow)',
  },
  // D: the chip's popover, under the title bar at the card's right
  popover: {
    position: 'absolute',
    insetBlockStart: 'calc(100% + 4px)',
    insetInlineEnd: 0,
    inlineSize: 300,
    maxInlineSize: '90vw',
    paddingBlock: 9,
    borderRadius: 3,
    boxShadow: 'var(--window-shadow)',
    zIndex: 30,
  },
};

/**
 * The note on its paper: its words (click to edit), who wrote it and when,
 * and ×; or the editor. Every placement draws this; only the paper differs.
 */
function NotePaper(
  props: SessionNoteStripProps & { variant: Variant; onClose?: () => void; maxWidth?: number }
): React.JSX.Element | null {
  const { t, i18n } = useTranslation();
  const { note, editing } = useSessionNote(props.cardId);
  const paperVars = useNoteVars('session'); // #1601: the picked colour, if any
  const self = React.useRef<HTMLDivElement>(null);
  if (!note && !editing) return null;
  const ai = note?.by === 'ai';
  const oneLine = props.variant === 'line';
  // in the tight placements the words go under the byline instead of beside it
  const stacked = props.variant === 'corner' || props.variant === 'popover';
  const done = (): void => {
    refocusButton(self.current, props.cardId, props.variant === 'popover');
    props.onClose?.();
  };
  return (
    <div
      ref={self}
      role="note"
      aria-label={t('sessionNote.region')}
      data-session-note={props.cardId}
      data-note-placement={props.variant}
      data-note-by={note?.by ?? ''}
      onKeyDown={(e) => {
        // a popover that is only being read closes on Esc
        if (e.key === 'Escape' && !editing && props.onClose) {
          e.stopPropagation();
          done();
        }
      }}
      style={{
        ...paperVars,
        position: 'relative',
        paddingInlineStart: ai ? 12 : 10,
        paddingInlineEnd: 8,
        background: 'var(--note-paper)',
        color: 'var(--note-ink)',
        // the paper's folded edge along the bottom, and the AI's blue down the left
        borderBlockEnd: '2px solid var(--note-paper-edge)',
        borderInlineStart: ai ? '3px solid var(--note-ai)' : undefined,
        fontFamily: 'var(--font-ui)',
        fontSize: 12.5,
        flexShrink: 0,
        boxSizing: 'border-box',
        ...VARIANT_STYLE[props.variant],
        ...(props.maxWidth !== undefined ? { maxInlineSize: props.maxWidth } : {}),
      }}
    >
      {editing ? (
        <NoteEditor
          cardId={props.cardId}
          aiName={props.aiName}
          initial={note?.text ?? ''}
          onSave={(text) => {
            done();
            void saveNote(props.cardId, text);
          }}
          onCancel={() => {
            done();
            cancelEditingNote(props.cardId);
          }}
        />
      ) : note ? (
        <div
          style={{
            display: 'flex',
            flexWrap: stacked ? 'wrap' : undefined,
            alignItems: oneLine ? 'center' : 'flex-start',
            gap: stacked ? '4px 8px' : 8,
          }}
        >
          <button
            type="button"
            data-note-text=""
            onClick={() => startEditingNote(props.cardId)}
            // where the line is cut short, the whole note is one hover away
            title={oneLine ? note.text : t('sessionNote.editHint')}
            style={{
              flex: stacked ? '1 1 100%' : 1,
              order: stacked ? 3 : undefined,
              minInlineSize: 0,
              textAlign: 'start',
              background: 'transparent',
              border: 'none',
              padding: 0,
              color: 'inherit',
              font: 'inherit',
              cursor: 'text',
              ...(oneLine
                ? { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }
                : { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }),
            }}
          >
            {/* plain text, always: React escapes it, and nothing here is ever
                read as markdown or HTML (an AI may write this note later) */}
            {note.text}
          </button>
          <span
            data-note-meta=""
            style={{
              fontSize: 10.5,
              whiteSpace: 'nowrap',
              flex: stacked ? 1 : undefined,
              color: ai ? 'var(--note-ai-ink)' : 'var(--note-ink-muted)',
              fontWeight: ai ? 600 : undefined,
              paddingBlockStart: oneLine ? 0 : 1,
            }}
          >
            {noteMeta(note, t, Date.now(), i18n.language, props.aiName)}
          </span>
          <button
            type="button"
            data-note-delete=""
            onClick={() => {
              done();
              void deleteNote(props.cardId);
            }}
            title={t('sessionNote.delete')}
            aria-label={t('sessionNote.delete')}
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--note-ink-muted)',
              cursor: 'pointer',
              fontSize: 14,
              lineHeight: 1,
              padding: '0 3px',
            }}
          >
            {t('sessionNote.deleteIcon')}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The automatic WAITING note (#1544 part 4): what the session's AI said it is
 * waiting on when it stopped. YELLOW, because it IS a session needing you
 * (the #1165 rule's own subject; this file is on its allow-list for exactly
 * this). Not editable, since it is the AI's word on what it needs: × dismisses
 * it, and the next prompt clears it by itself.
 */
function WaitingPaper(props: SessionNoteStripProps & { variant: Variant }): React.JSX.Element | null {
  const { t, i18n } = useTranslation();
  const { waiting } = useSessionNote(props.cardId);
  const paperVars = useNoteVars('waiting'); // #1601: the picked colour, if any
  if (!waiting) return null;
  const oneLine = props.variant === 'line';
  const stacked = props.variant === 'corner' || props.variant === 'popover';
  const ai = props.aiName || undefined;
  return (
    <div
      role="note"
      aria-label={ai ? t('sessionNote.waitingRegion', { ai }) : t('sessionNote.waitingRegionUnnamed')}
      data-waiting-note={props.cardId}
      data-note-placement={props.variant}
      style={{
        ...paperVars,
        position: 'relative',
        paddingInline: 10,
        background: 'var(--waiting-paper, color-mix(in srgb, var(--status-needs-input) 42%, white))',
        color: 'var(--waiting-ink, var(--note-ink))',
        borderBlockEnd: '2px solid var(--status-needs-input)',
        fontFamily: 'var(--font-ui)',
        fontSize: 12.5,
        flexShrink: 0,
        boxSizing: 'border-box',
        ...VARIANT_STYLE[props.variant],
      }}
    >
      <div
        style={{
          display: 'flex',
          flexWrap: stacked ? 'wrap' : undefined,
          alignItems: oneLine ? 'center' : 'flex-start',
          gap: stacked ? '4px 8px' : 8,
        }}
      >
        <span
          data-waiting-text=""
          title={waiting.text}
          style={{
            flex: stacked ? '1 1 100%' : 1,
            order: stacked ? 3 : undefined,
            minInlineSize: 0,
            ...(oneLine
              ? { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }
              : { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }),
          }}
        >
          {/* plain text, always: the AI wrote it */}
          {waiting.text}
        </span>
        <span
          data-waiting-meta=""
          style={{
            fontSize: 10.5,
            whiteSpace: 'nowrap',
            fontWeight: 600,
            // in a narrow sticky the byline gives way, so × stays on its row
            ...(stacked ? { flex: 1, minInlineSize: 0, overflow: 'hidden', textOverflow: 'ellipsis' } : {}),
          }}
        >
          {t('sessionNote.waitingMeta', {
            who: ai ? t('sessionNote.byAi', { ai }) : t('sessionNote.byAiUnnamed'),
            when: noteWhen(waiting, t, Date.now(), i18n.language),
          })}
        </span>
        <button
          type="button"
          data-waiting-dismiss=""
          onClick={() => void dismissWaitingNote(props.cardId)}
          title={t('sessionNote.waitingDismiss')}
          aria-label={t('sessionNote.waitingDismiss')}
          style={{
            background: 'transparent',
            border: 'none',
            color: 'var(--waiting-ink, var(--note-ink))',
            cursor: 'pointer',
            fontSize: 14,
            lineHeight: 1,
            padding: '0 3px',
          }}
        >
          {t('sessionNote.deleteIcon')}
        </button>
      </div>
    </div>
  );
}

/** The calm blue the background note is drawn in (#1752): not the "needs you" yellow. */
const BACKGROUND_PAPER = 'color-mix(in srgb, var(--status-working) 22%, white)';

/** Re-render every half minute while `on`: the note's "(12 min)" moves. */
function useMinuteClock(on: boolean): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, [on]);
  return now;
}

/**
 * The automatic BACKGROUND note (#1752): what the session started that is
 * still running, and for how long. Built from the engine's own description of
 * each task (no AI call, nothing sent), so it is there the moment the work
 * starts and gone the moment the engine's list is empty. BLUE, the calm
 * colour: unlike the waiting note above it, nothing here needs you. No ×:
 * it is a fact about the session, not a message to dismiss.
 */
function BackgroundPaper(props: SessionNoteStripProps & { variant: Variant }): React.JSX.Element | null {
  const { t } = useTranslation();
  const tasks = useBackgroundTasks(props.cardId);
  const now = useMinuteClock(tasks.length > 0);
  if (tasks.length === 0) return null;
  const oneLine = props.variant === 'line';
  const { lines, more } = backgroundNoteLines(t, tasks, now);
  const clip: React.CSSProperties = oneLine
    ? { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }
    : { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' };
  return (
    <div
      role="note"
      aria-label={t('backgroundNote.region')}
      data-background-note={props.cardId}
      data-note-placement={props.variant}
      title={oneLine ? backgroundTooltip(t, tasks) : t('backgroundNote.hint')}
      style={{
        position: 'relative',
        paddingInline: 10,
        background: BACKGROUND_PAPER,
        color: 'var(--note-ink)',
        borderBlockEnd: '2px solid var(--status-working)',
        fontFamily: 'var(--font-ui)',
        fontSize: 12.5,
        flexShrink: 0,
        boxSizing: 'border-box',
        ...VARIANT_STYLE[props.variant],
      }}
    >
      <div
        style={{
          display: 'flex',
          flexDirection: oneLine ? 'row' : 'column',
          alignItems: oneLine ? 'center' : 'stretch',
          gap: oneLine ? 8 : 2,
          minInlineSize: 0,
        }}
      >
        <span data-background-title="" style={{ fontSize: 10.5, fontWeight: 600, whiteSpace: 'nowrap' }}>
          {t('railStatus.glyphBackground')} {t('backgroundNote.title')}
        </span>
        {lines.map((l) => (
          // plain text, always: the engine's description is the model's words
          <span key={l.id} data-background-task={l.id} style={{ minInlineSize: 0, ...clip }}>
            {t('backgroundNote.line', { what: l.what, elapsed: l.elapsed })}
          </span>
        ))}
        {more > 0 && (
          <span data-background-more="" style={{ fontSize: 10.5, whiteSpace: 'nowrap' }}>
            {t('backgroundNote.more', { count: more })}
          </span>
        )}
      </div>
    </div>
  );
}

/** Placement A: above the prompt box (the Session tab draws this). */
export function SessionNoteStrip(props: SessionNoteStripProps): React.JSX.Element | null {
  if (useNotePlacement() !== 'prompt') return null;
  return (
    <>
      <BackgroundPaper {...props} variant="band" />
      <WaitingPaper {...props} variant="band" />
      <NotePaper {...props} variant="band" />
    </>
  );
}

/** Placement B: a one-line strip under the card's title bar, on every tab. */
export function SessionNoteLine(props: SessionNoteStripProps): React.JSX.Element | null {
  if (useNotePlacement() !== 'header') return null;
  return (
    <>
      <BackgroundPaper {...props} variant="line" />
      <WaitingPaper {...props} variant="line" />
      <NotePaper {...props} variant="line" />
    </>
  );
}

/** Placement C: a sticky over the top-right corner of the conversation. */
export function SessionNoteCorner(props: SessionNoteStripProps): React.JSX.Element | null {
  const placement = useNotePlacement();
  const { note, editing, waiting } = useSessionNote(props.cardId);
  const background = useBackgroundTasks(props.cardId).length > 0;
  if (placement !== 'corner' || (!note && !editing && !waiting && !background)) return null;
  return (
    <div
      data-note-corner=""
      style={{
        position: 'absolute',
        // below the conversation's own toolbar row (quiet / normal / firehose),
        // which sits at the top right and must stay clickable
        insetBlockStart: 44,
        insetInlineEnd: 16,
        inlineSize: 240,
        maxInlineSize: 'calc(100% - 32px)',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        zIndex: 5,
      }}
    >
      <BackgroundPaper {...props} variant="corner" />
      <WaitingPaper {...props} variant="corner" />
      <NotePaper {...props} variant="corner" />
    </div>
  );
}

/**
 * Placement D's background chip (#1752): blue, beside the waiting chip. The
 * first task and how long it has run; every task on hover. Not a button:
 * there is nothing to open or dismiss.
 */
export function SessionBackgroundChip(props: SessionNoteStripProps): React.JSX.Element | null {
  const { t } = useTranslation();
  const placement = useNotePlacement();
  const tasks = useBackgroundTasks(props.cardId);
  const now = useMinuteClock(placement === 'chip' && tasks.length > 0);
  if (placement !== 'chip' || tasks.length === 0) return null;
  const first = backgroundNoteLines(t, tasks, now).lines[0];
  return (
    <span
      role="note"
      aria-label={t('backgroundNote.region')}
      data-background-chip={props.cardId}
      title={backgroundTooltip(t, tasks)}
      style={{
        display: 'inline-block',
        flex: '0 1 auto',
        minInlineSize: 0,
        maxInlineSize: 200,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        background: BACKGROUND_PAPER,
        color: 'var(--note-ink)',
        borderRadius: 3,
        padding: '1px 8px',
        fontSize: 11.5,
        fontFamily: 'var(--font-ui)',
      }}
    >
      {t('railStatus.glyphBackground')} {t('backgroundNote.line', { what: first.what, elapsed: first.elapsed })}
      {tasks.length > 1 ? ` ${t('backgroundNote.more', { count: tasks.length - 1 })}` : ''}
    </span>
  );
}

/**
 * Placement D's waiting chip: yellow, beside the sticky note's chip. Clicking
 * it opens the waiting note in its own popover.
 */
export function SessionWaitingChip(props: SessionNoteStripProps): React.JSX.Element | null {
  const { t } = useTranslation();
  const placement = useNotePlacement();
  const { waiting } = useSessionNote(props.cardId);
  const paperVars = useNoteVars('waiting'); // #1601: the picked colour, if any
  const [open, setOpen] = React.useState(false);
  const box = React.useRef<HTMLSpanElement>(null);
  // a waiting note that went away takes its open popover with it, so the next
  // one arrives closed
  React.useEffect(() => {
    if (!waiting) setOpen(false);
  }, [waiting]);
  React.useEffect(() => {
    if (!open) return;
    const doc = box.current?.ownerDocument ?? document;
    const away = (e: MouseEvent): void => {
      const target = e.target as { nodeType?: number } | null;
      if (box.current && target && target.nodeType && !box.current.contains(target as Node)) setOpen(false);
    };
    doc.addEventListener('mousedown', away);
    return () => doc.removeEventListener('mousedown', away);
  }, [open]);
  if (placement !== 'chip' || !waiting) return null;
  return (
    <span
      ref={box}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
        }
      }}
      style={{ ...paperVars, position: 'relative', display: 'flex', minInlineSize: 0, flex: '0 1 auto' }}
    >
      <button
        type="button"
        data-waiting-chip={props.cardId}
        data-no-maximize
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        title={waiting.text}
        aria-label={t('sessionNote.waitingChipLabel', { note: waiting.text })}
        style={{
          display: 'inline-block',
          flex: '0 1 auto',
          minInlineSize: 0,
          maxInlineSize: 200,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          background: 'var(--waiting-paper, color-mix(in srgb, var(--status-needs-input) 42%, white))',
          color: 'var(--waiting-ink, var(--note-ink))',
          border: 'none',
          borderRadius: 3,
          padding: '1px 8px',
          fontSize: 11.5,
          fontFamily: 'var(--font-ui)',
          cursor: 'pointer',
        }}
      >
        {waiting.text}
      </button>
      {open && <WaitingPaper {...props} variant="popover" />}
    </span>
  );
}

/**
 * Placement D: a chip in the title bar holding the note's words; clicking it
 * opens the note in a popover. The popover also holds the editor, so the 📝
 * button has somewhere to open it. Its parent must be `position: relative`.
 */
export function SessionNoteChip(props: SessionNoteStripProps): React.JSX.Element | null {
  const { t } = useTranslation();
  const placement = useNotePlacement();
  const { note, editing, open } = useSessionNote(props.cardId);
  const paperVars = useNoteVars('session'); // #1601: the picked colour, if any
  const box = React.useRef<HTMLSpanElement>(null);
  const showPop = editing || (open && !!note);
  // The popover hangs from the chip's right edge, so it may be no wider than
  // the room between the card's left edge and there; 300px otherwise.
  const [room, setRoom] = React.useState<number | undefined>(undefined);
  React.useLayoutEffect(() => {
    if (!showPop || !box.current) return;
    const header = box.current.closest('[data-testid="card-header"]');
    if (!header) return;
    const right = box.current.getBoundingClientRect().right;
    setRoom(Math.max(160, Math.floor(right - header.getBoundingClientRect().left - 8)));
  }, [showPop]);
  // a click anywhere else closes a popover that is only being read
  React.useEffect(() => {
    if (placement !== 'chip' || !open || editing) return;
    const doc = box.current?.ownerDocument ?? document;
    const away = (e: MouseEvent): void => {
      const target = e.target as { nodeType?: number } | null;
      if (box.current && target && target.nodeType && !box.current.contains(target as Node)) {
        setNotePopoverOpen(props.cardId, false);
      }
    };
    doc.addEventListener('mousedown', away);
    return () => doc.removeEventListener('mousedown', away);
    // `box.current?.ownerDocument` too: a card popped out with its popover open
    // moves to another window's document
  }, [placement, open, editing, props.cardId, box.current?.ownerDocument]);
  if (placement !== 'chip') return null;
  if (!note && !showPop) return null;
  const ai = note?.by === 'ai';
  return (
    <span
      ref={box}
      data-note-chip-box=""
      // Esc closes a popover that is only being read, wherever focus is in it,
      // the chip included
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open && !editing) {
          e.preventDefault();
          e.stopPropagation();
          setNotePopoverOpen(props.cardId, false);
        }
      }}
      style={{ ...paperVars, position: 'relative', display: 'flex', minInlineSize: 0, flex: '0 1 auto' }}
    >
      {note && (
        <button
          type="button"
          data-note-chip={props.cardId}
          data-no-maximize
          aria-expanded={showPop}
          onClick={() => setNotePopoverOpen(props.cardId, !open)}
          title={note.text}
          aria-label={t('sessionNote.chipLabel', { note: note.text })}
          style={{
            display: 'inline-block',
            flex: '0 1 auto',
            minInlineSize: 0,
            maxInlineSize: 220,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            background: 'var(--note-paper)',
            color: 'var(--note-ink)',
            border: 'none',
            borderInlineStart: ai ? '3px solid var(--note-ai)' : undefined,
            borderRadius: 3,
            padding: '1px 8px',
            fontSize: 11.5,
            fontFamily: 'var(--font-ui)',
            cursor: 'pointer',
          }}
        >
          {note.text}
        </button>
      )}
      {showPop && (
        <NotePaper
          {...props}
          variant="popover"
          maxWidth={room}
          onClose={() => setNotePopoverOpen(props.cardId, false)}
        />
      )}
    </span>
  );
}

function NoteEditor(props: {
  cardId: string;
  aiName?: string;
  initial: string;
  onSave: (text: string) => void;
  onCancel: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [text, setText] = React.useState(props.initial);
  const box = React.useRef<HTMLTextAreaElement>(null);
  const live = useNoteSession(props.cardId);
  const ai = props.aiName || live?.aiName;
  const [asking, setAsking] = React.useState(false);
  const [askError, setAskError] = React.useState<string | null>(null);
  // "Let Claude write it" (#1544): sends the session one ordinary prompt asking
  // its AI to set the note. A busy session is asked about first, never sent to
  // without a yes. The note arrives later, by the AI's own tool call.
  const askAi = async (): Promise<void> => {
    if (!live || asking) return;
    const win = box.current?.ownerDocument.defaultView ?? undefined;
    if (sessionIsBusy(live.status)) {
      const yes = nativeConfirm(
        ai ? t('sessionNote.askBusy', { ai }) : t('sessionNote.askBusyUnnamed'),
        win
      );
      if (!yes) return;
    }
    setAsking(true);
    setAskError(null);
    const answer = await askAiForNote(live.liveId);
    setAsking(false);
    // a half-typed note is the user's words: keep the editor open on it
    // rather than throw it away, and say what happens next
    if (answer.ok) {
      if (text.trim() && text !== props.initial) setAskError(t('sessionNote.askSent'));
      else props.onCancel();
    } else {
      const known = ['no-session', 'no-tools', 'not-sent'].includes(answer.reason) ? answer.reason : 'not-sent';
      setAskError(t(`sessionNote.askFailed.${known}`));
    }
  };
  React.useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const pick = (label: string): void => {
    setText(pickText(label));
    // back to the box, caret at the end, so the pick can be finished by typing
    requestAnimationFrame(() => {
      const el = box.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  };
  return (
    <div data-note-editor="">
      <textarea
        ref={box}
        data-note-input=""
        rows={2}
        value={text}
        maxLength={SESSION_NOTE_MAX}
        placeholder={t('sessionNote.placeholder')}
        aria-label={t('sessionNote.placeholder')}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          // the card listens for keys too (Esc may stop a turn elsewhere):
          // the editor's own keys stop here
          // Shift+Enter too: the note is one line, and a break would be
          // turned into a space on save anyway
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.stopPropagation();
            props.onSave(text);
          } else if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.stopPropagation();
            props.onCancel();
          }
        }}
        style={{
          inlineSize: '100%',
          boxSizing: 'border-box',
          resize: 'none',
          border: '1px solid var(--note-ink-muted)',
          background: 'var(--note-paper)',
          color: 'var(--note-ink)',
          font: 'inherit',
          borderRadius: 3,
          padding: '4px 6px',
          outlineColor: 'var(--note-ink)',
        }}
      />
      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center', marginBlockStart: 5 }}>
        {NOTE_QUICK_PICK_KEYS.map((key) => (
          <button
            key={key}
            type="button"
            data-note-pick={key}
            onClick={() => pick(t(key))}
            style={{
              background: 'transparent',
              border: '1px solid var(--note-ink-muted)',
              borderRadius: 10,
              padding: '1px 9px',
              fontSize: 11.5,
              color: 'var(--note-ink)',
              cursor: 'pointer',
            }}
          >
            {t(key)}
          </button>
        ))}
        {live && (
          <button
            type="button"
            data-note-ask-ai=""
            disabled={asking}
            onClick={() => void askAi()}
            title={t('sessionNote.askHint')}
            style={{
              background: 'transparent',
              border: '1px solid var(--note-ai)',
              borderRadius: 10,
              padding: '1px 9px',
              fontSize: 11.5,
              color: 'var(--note-ai-ink)',
              fontWeight: 600,
              cursor: asking ? 'progress' : 'pointer',
            }}
          >
            {ai ? t('sessionNote.ask', { ai }) : t('sessionNote.askUnnamed')}
          </button>
        )}
        {/* The hint and the two buttons wrap as one group at the row's right
            end, and Cancel + Save never part, so on a narrow card (the corner
            sticky, the title-bar popover) Save is never stranded alone at the
            left of a line (#1713). */}
        <span
          data-note-actions=""
          style={{
            marginInlineStart: 'auto',
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'flex-end',
            alignItems: 'center',
            gap: 5,
          }}
        >
          <span style={{ fontSize: 10.5, color: 'var(--note-ink-muted)' }}>{t('sessionNote.hint')}</span>
          <span style={{ display: 'flex', gap: 5, alignItems: 'center', whiteSpace: 'nowrap' }}>
            <button
              type="button"
              data-note-cancel=""
              onClick={() => props.onCancel()}
              title={t('sessionNote.cancelHint')}
              style={{
                background: 'transparent',
                border: 'none',
                padding: '1px 4px',
                fontSize: 11.5,
                color: 'var(--note-ink)',
                cursor: 'pointer',
              }}
            >
              {t('sessionNote.cancel')}
            </button>
            {/* The same call Enter makes: one save path. Filled with the note's
                own ink and lettered in its paper, so its contrast is the
                note's, which holds on every theme and every picked colour
                (`inksFor` clears 4.5:1). Square-ish, so it does not read as
                one more quick pick. There is no blur-cancel to beat: the
                editor has no blur handler, and the popover's click-elsewhere
                close is off while editing. */}
            <button
              type="button"
              data-note-save=""
              onClick={() => props.onSave(text)}
              title={t('sessionNote.saveHint')}
              style={{
                background: 'var(--note-ink)',
                border: '1px solid var(--note-ink)',
                borderRadius: 3,
                padding: '1px 10px',
                fontSize: 11.5,
                fontWeight: 600,
                color: 'var(--note-paper)',
                cursor: 'pointer',
              }}
            >
              {t('sessionNote.save')}
            </button>
          </span>
        </span>
      </div>
      {askError && (
        <div data-note-ask-error="" role="status" style={{ fontSize: 11, color: 'var(--note-ink)', marginBlockStart: 4 }}>
          {askError}
        </div>
      )}
    </div>
  );
}
