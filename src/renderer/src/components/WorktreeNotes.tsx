// What was skipped when a worktree was made, as a small "notes" button (issue
// 2175) on the worktree's box, on the row of the worker session in it, or on
// the project's header when several worktrees say the same thing. Which goes
// where is `lib/worktree-notes`'s answer.
//
// The text is in the button's tooltip and its accessible name. A click, Enter
// or Space opens it as a small panel, which is where Dismiss is: a tooltip
// alone is out of the keyboard's reach and cannot hold a button. The project
// card owns the one panel, as it owns its one menu.
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { placeMenuAtBox, type MenuPlacement } from '../lib/menu-placement';
import { directionOf } from '../lib/writing-direction';
import type { WorktreeNote } from '../lib/worktree-notes';

export interface NotesBadgeProps {
  /** which place's notes (`NotePlace.at`): what the button is found by when it has been redrawn */
  at: string;
  /** whose notes: "Notes on feat/login" */
  label: string;
  /** the notes, one to a line */
  hint: string;
  open: boolean;
  /** the panel's id, for the button to point at while it is open */
  panelId: string;
  onOpen: () => void;
}

/** A note as lines of text: what happened, the system's own words, and where. */
export function noteLines(t: TFunction, n: WorktreeNote): { text: string; detail?: string; where?: string } {
  return {
    text: t(`worktrees.warning.${n.warning.code}`, { entry: n.warning.entry }),
    ...(n.warning.detail ? { detail: n.warning.detail } : {}),
    ...(n.named ? { where: t('worktrees.notes.in', { list: n.from.map((f) => f.name).join(', ') }) } : {}),
  };
}

export function notesHint(t: TFunction, notes: readonly WorktreeNote[]): string {
  return notes
    .map((n) => noteLines(t, n))
    .flatMap((l) => [l.text, l.detail, l.where])
    .filter((l) => l !== undefined)
    .join('\n');
}

/** The button for `at` as it is drawn now: a row that moves in the list is a new one. */
export function findNotesBadge(card: HTMLElement | null | undefined, at: string): HTMLElement | undefined {
  return Array.from(card?.querySelectorAll<HTMLElement>('[data-worktree-notes]') ?? []).find(
    (b) => b.dataset.worktreeNotes === at
  );
}

/** Where the keyboard goes when the button leaves with its notes: the ⋯ beside it, else its row. */
export function besideNotesBadge(button: HTMLElement | undefined): HTMLElement | null | undefined {
  const holder = button?.closest('.rail-row, [data-worktree-head], [data-project-header]');
  return (
    holder?.querySelector<HTMLElement>('[data-worktree-menu], [data-project-menu]') ??
    holder?.querySelector<HTMLElement>('[data-rail-open]')
  );
}

export function NotesBadge(props: NotesBadgeProps): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className="worktree-notes-badge"
      data-worktree-notes={props.at}
      title={props.hint}
      aria-label={t('worktrees.notes.spoken', { label: props.label, notes: props.hint.split('\n').join('. ') })}
      aria-expanded={props.open}
      aria-controls={props.open ? props.panelId : undefined}
      // the row or header under it folds, opens a session or starts a rename
      onClick={(e) => {
        e.stopPropagation();
        props.onOpen();
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      // the panel closes on a press anywhere else; this press is the button's
      // own. Only the main button: a right-click opens a menu, and the panel goes
      onPointerDown={(e) => {
        if (props.open && e.button === 0) e.stopPropagation();
      }}
    >
      {t('worktrees.notes.badge')}
    </button>
  );
}

export function NotesPanel(props: {
  id: string;
  /** the button it hangs from, looked up each time (`findNotesBadge`) */
  button: () => HTMLElement | undefined;
  label: string;
  notes: readonly WorktreeNote[];
  onDismiss: () => void;
  /** `restoreFocus`: the keyboard goes back to the button */
  onClose: (restoreFocus: boolean) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { notes, onClose } = props;
  const box = React.useRef<HTMLDivElement | null>(null);
  const dismiss = React.useRef<HTMLButtonElement | null>(null);
  const [place, setPlace] = React.useState<MenuPlacement | null>(null);
  const textId = React.useId();
  const close = React.useRef(onClose);
  close.current = onClose;
  const button = React.useRef(props.button);
  button.current = props.button;

  // after every drawing: a worker that starts moves the row this hangs from
  React.useLayoutEffect(() => {
    const el = box.current;
    const from = button.current();
    if (!el || !from) return;
    const root = el.ownerDocument.documentElement;
    const at = from.getBoundingClientRect();
    const direction = directionOf(el);
    const width = el.offsetWidth;
    const next = placeMenuAtBox(
      // `placeMenuAtBox` lines up the END edges; this starts where its button does
      direction === 'rtl'
        ? { left: at.right - width, right: at.right, top: at.top, bottom: at.bottom }
        : { left: at.left, right: at.left + width, top: at.top, bottom: at.bottom },
      { width, height: el.scrollHeight + el.offsetHeight - el.clientHeight },
      { width: root.clientWidth, height: root.clientHeight },
      { direction, gap: 3 }
    );
    setPlace((was) =>
      was &&
      was.insetInlineStart === next.insetInlineStart &&
      was.insetBlockStart === next.insetBlockStart &&
      was.maxBlockSize === next.maxBlockSize
        ? was
        : next
    );
  });

  const placed = place !== null;
  React.useLayoutEffect(() => {
    if (placed) dismiss.current?.focus({ preventScroll: true });
  }, [placed]);

  React.useEffect(() => {
    const win = box.current?.ownerDocument.defaultView;
    if (!win) return;
    const away = (): void => close.current(false);
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      close.current(true);
    };
    // the list was scrolled and the button moved from under it. Only the list:
    // a session's feed scrolls by itself all day
    const onScroll = (e: Event): void => {
      const from = button.current();
      if (from && (e.target as Node | null)?.contains(from)) away();
    };
    win.addEventListener('pointerdown', away);
    win.addEventListener('resize', away);
    win.addEventListener('keydown', onKey, true);
    win.document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => {
      win.removeEventListener('pointerdown', away);
      win.removeEventListener('resize', away);
      win.removeEventListener('keydown', onKey, true);
      win.document.removeEventListener('scroll', onScroll, { capture: true });
    };
  }, []);

  return (
    <div
      ref={box}
      id={props.id}
      // A POPOVER, NOT A MODAL: nothing behind it is blocked, so it claims no
      // dialog role (that is the modal stack's, lib/modal-layer)
      role="group"
      aria-label={props.label}
      aria-describedby={textId}
      data-worktree-notes-panel
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        // one control in it: Tab leaves, and the keyboard goes back to the button
        if (e.key !== 'Tab') return;
        e.preventDefault();
        onClose(true);
      }}
      style={{
        position: 'fixed',
        insetInlineStart: place?.insetInlineStart ?? 0,
        insetBlockStart: place?.insetBlockStart ?? 0,
        visibility: place ? undefined : 'hidden',
        maxBlockSize: place?.maxBlockSize,
        overflowY: 'auto',
        zIndex: 50,
        inlineSize: 'max-content',
        maxInlineSize: 300,
        background: 'var(--rail-card)',
        color: 'var(--text)',
        border: '1px solid var(--border)',
        borderRadius: 6,
        boxShadow: 'var(--window-shadow)',
        padding: '7px 9px',
        fontSize: 11,
        overflowWrap: 'anywhere',
      }}
    >
      <ul id={textId} style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}>
        {notes.map((n) => {
          const l = noteLines(t, n);
          return (
            <li key={n.key} data-worktree-note={n.warning.code}>
              <div>{l.text}</div>
              {l.detail && <div style={{ color: 'var(--muted)' }}>{l.detail}</div>}
              {l.where && (
                <div data-worktree-note-where style={{ color: 'var(--muted)' }}>
                  {l.where}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <button
        ref={dismiss}
        type="button"
        className="worktree-notes-badge"
        data-worktree-notes-dismiss
        onClick={props.onDismiss}
        style={{ marginBlockStart: 7, fontSize: 10.5, padding: '3px 7px', color: 'var(--text)' }}
      >
        {t('worktrees.notes.dismiss')}
      </button>
    </div>
  );
}
