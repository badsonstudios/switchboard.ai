// "Choose its new folder…" on a card whose folder is gone (issue 2190): the
// picker, the questions, and what the user has to know afterwards. All of it on
// the card itself, in the place of the "Session didn't start" words.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { answered } from '../../../shared/ipc/refusal';
import type { MovedFolderLook, MovedFolderRefused, MovedNote } from '../../../shared/moved-folder';
import {
  foldersMoved,
  namesOf,
  needsReason,
  noteWords,
  questionsOf,
  unsureOf,
  type MoveQuestion,
} from '../lib/moved-folder';

type Places = readonly { cardId: string; folder: string }[];
/** What the card shows when nothing is asked: its own words, or where it went and has not started yet. */
type Rest = { notice?: Notice } & (
  | { k: 'idle' }
  | { k: 'done'; to: string; notes: MovedNote[]; moved: Places; sure: boolean }
);
interface Notice {
  key: string;
  folder?: string;
}
interface Answers {
  others: string[];
  projects: string[];
}
type Step = Rest | { k: 'busy' } | { k: 'ask'; look: MovedFolderLook; left: MoveQuestion[]; said: Answers };

export interface MovedFolderFlow {
  choose: () => void;
  busy: boolean;
  /** why it did not work out, for under the buttons */
  notice?: string;
  /** a question, or what happened: drawn instead of the card's own words */
  view: React.JSX.Element | null;
  /** goes on the button that calls `choose`: the keyboard comes back to it */
  chooseRef: React.RefObject<HTMLButtonElement | null>;
}

/** `true`: this one is the way to choose (again). */
type Button = [string, () => void, true?];

export function useMovedFolder(opts: {
  cardId: string | undefined;
  folder: string | undefined;
  popoutGroupId: () => string | undefined;
  /**
   * These cards may start in their new folders. Not before the user is done
   * here: until then the pick can still be made good, for all of them.
   */
  onMoved: (moved: Places) => void;
  /** start this card where it was */
  onStart: () => void;
  button: (primary: boolean) => React.CSSProperties;
}): MovedFolderFlow {
  const { t } = useTranslation();
  const [step, setStep] = React.useState<Step>({ k: 'idle' });
  const rest = React.useRef<Rest>({ k: 'idle' });
  const back = React.useRef(false);
  const chooseRef = React.useRef<HTMLButtonElement>(null);
  const under = React.useRef(false);
  const box = React.useRef<HTMLDivElement>(null);
  const { cardId, folder } = opts;

  /** Nothing is asked any more, and the card is as it was before the pick. */
  const asBefore = (why?: Omit<MovedFolderRefused, 'ok'>): Rest => {
    back.current = true;
    return { ...rest.current, notice: why && { key: `movedFolder.refused.${why.reason}`, folder: why.folder } };
  };

  const guarded = (run: () => Promise<Step>): void => {
    if (under.current) return;
    under.current = true;
    setStep({ k: 'busy' });
    void run()
      .catch((err: unknown): Step => {
        console.error('[sessions] could not move a card to its new folder', err);
        return asBefore({ reason: 'failed' });
      })
      .then((next) => {
        under.current = false;
        setStep(next);
      });
  };

  const release = (moved: Places): void => {
    rest.current = { k: 'idle' };
    opts.onMoved(moved);
    // back in the folder it was in, which is no change that starts it
    if (moved.some((m) => m.cardId === cardId && m.folder === folder)) opts.onStart();
  };

  const move = async (to: string, said: Answers): Promise<Step> => {
    if (!cardId || !folder) return asBefore();
    const again = rest.current.k === 'done' ? { again: true as const } : {};
    const done = answered(await window.switchboard.sessions.movedFolderMove({ cardId, folder, to, ...said, ...again }));
    if (!done?.ok) return asBefore(done ?? { reason: 'failed' });
    foldersMoved();
    if (done.sure && done.notes.length === 0) {
      release(done.moved);
      return { k: 'idle' };
    }
    rest.current = { k: 'done', to, notes: done.notes, moved: done.moved, sure: done.sure };
    return rest.current;
  };

  const choose = (): void =>
    guarded(async () => {
      if (!cardId || !folder) return asBefore();
      const { sessions } = window.switchboard;
      const to = answered(await sessions.pickFolder(opts.popoutGroupId(), folder));
      if (typeof to !== 'string' || !to) return asBefore();
      const again = rest.current.k === 'done' ? { again: true as const } : {};
      const look = answered(await sessions.movedFolderLook({ cardId, folder, to, ...again }));
      if (!look?.ok) return asBefore(look ?? { reason: 'failed' });
      const left = questionsOf(look);
      const said = { others: [], projects: [] };
      return left.length > 0 ? { k: 'ask', look, left, said } : move(to, said);
    });

  /** This question is answered: the next one, or the move. */
  const goOn = (at: Extract<Step, { k: 'ask' }>, more: Partial<Answers> = {}): void => {
    const left = at.left.slice(1);
    const said = { ...at.said, ...more };
    if (left.length > 0) setStep({ ...at, left, said });
    else guarded(() => move(at.look.to, said));
  };

  // Each question takes the focus as a whole, so that it is read out and Enter
  // does not answer it by accident.
  const shown = step.k === 'ask' ? step.left[0] : step.k === 'done' ? 'done' : undefined;
  React.useEffect(() => {
    if (shown) box.current?.focus();
  }, [shown]);
  // ...and when nothing came of it, the button it began with has it again. The
  // button was off meanwhile, which drops the focus on the page.
  React.useEffect(() => {
    if ((step.k !== 'idle' && step.k !== 'done') || !back.current) return;
    back.current = false;
    const button = chooseRef.current;
    const at = button?.ownerDocument.activeElement;
    if (!at || at === button?.ownerDocument.body || at === box.current) button?.focus();
  }, [step]);

  const draw = (title: string, lines: string[], buttons: Button[], testid: string, notice?: string): React.JSX.Element => (
    <div
      ref={box}
      role="group"
      tabIndex={-1}
      aria-label={[title, ...lines].join(' ')}
      data-testid="moved-folder"
      data-moved-folder={testid}
      style={{ outline: 'none', maxInlineSize: 340, marginInline: 'auto' }}
    >
      <div style={{ color: 'var(--text)', fontSize: 13, marginBlockEnd: 4 }}>{title}</div>
      {lines.map((line) => (
        <div
          key={line}
          style={{
            color: 'var(--muted)',
            fontSize: 11,
            marginBlockEnd: 6,
            overflowWrap: 'anywhere',
            userSelect: 'text',
          }}
        >
          {line}
        </div>
      ))}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center', marginBlockStart: 12 }}>
        {buttons.map(([label, onClick, chooses], n) => (
          <button
            key={label}
            {...(chooses ? { ref: chooseRef } : {})}
            data-moved-folder-button={n}
            onClick={onClick}
            style={opts.button(n === 0)}
          >
            {label}
          </button>
        ))}
      </div>
      {notice && (
        <div role="status" style={{ color: 'var(--status-crashed-ink)', fontSize: 11, marginBlockStart: 8 }}>
          {notice}
        </div>
      )}
    </div>
  );

  const said = (n: Notice): string => t(n.key, { folder: n.folder });
  const cancel: Button = [t('movedFolder.cancel'), () => setStep(asBefore())];
  let view: React.JSX.Element | null = null;
  if (step.k === 'done') {
    const lines = [
      ...(needsReason(step.sure, step.notes) ? [t('movedFolder.unsure')] : []),
      ...step.notes.flatMap(noteWords).map(({ key, vars }) => t(key, vars)),
    ];
    const start = (): void => {
      setStep({ k: 'idle' });
      release(step.moved);
    };
    view = draw(
      t('movedFolder.doneTitle', { folder: step.to }),
      lines,
      [
        [t('movedFolder.start'), start],
        [t('movedFolder.chooseAgain'), choose, true],
      ],
      'done',
      step.notice && said(step.notice)
    );
  } else if (step.k === 'ask') {
    const { look } = step;
    if (step.left[0] === 'other-project') {
      const o = look.otherProject;
      view = draw(
        t('movedFolder.otherTitle'),
        [
          t(o?.by === 'none' ? 'movedFolder.otherNone' : 'movedFolder.otherHistory', { from: look.from, to: look.to }),
          ...(o?.by === 'origin' ? [t('movedFolder.otherOrigin', { was: o.was, now: o.now })] : []),
        ],
        [[t('movedFolder.otherConfirm'), () => goOn(step)], cancel],
        'other-project'
      );
    } else if (step.left[0] === 'projects') {
      const count = look.projects.length;
      view = draw(
        t('movedFolder.projectsTitle', { count }),
        [...look.projects.map(({ name, from, to }) => t('movedFolder.projectsLine', { name, from, to })), t('movedFolder.projectsWhy')],
        [
          [t('movedFolder.projectsConfirm', { count }), () => goOn(step, { projects: look.projects.map((p) => p.id) })],
          [t('movedFolder.projectsLeave', { count }), () => goOn(step)],
          cancel,
        ],
        'projects'
      );
    } else if (step.left[0] === 'others') {
      const all = look.others.map((o) => o.title);
      const unsure = unsureOf(look.others);
      const count = all.length;
      view = draw(
        t('movedFolder.othersTitle', { count }),
        [
          t('movedFolder.names', namesOf(all)),
          ...(unsure.length > 0 ? [t('movedFolder.othersUnsure', namesOf(unsure))] : []),
          ...(look.stay.length > 0 ? [t('movedFolder.othersStay', namesOf(look.stay))] : []),
        ],
        [
          [
            t('movedFolder.othersConfirm', { count }),
            () => goOn(step, { others: look.others.map((o) => o.cardId) }),
          ],
          [t('movedFolder.othersOnlyThis'), () => goOn(step)],
          cancel,
        ],
        'others'
      );
    } else {
      view = draw(
        t('movedFolder.conversationTitle'),
        [
          t(look.conversation === 'starts-new' ? 'movedFolder.conversationNew' : 'movedFolder.conversationMaybe', {
            ai: look.aiName,
          }),
        ],
        [[t('movedFolder.conversationConfirm'), () => goOn(step)], cancel],
        'conversation'
      );
    }
  }

  return {
    choose,
    busy: step.k === 'busy',
    ...(step.k === 'idle' && step.notice ? { notice: said(step.notice) } : {}),
    view,
    chooseRef,
  };
}
