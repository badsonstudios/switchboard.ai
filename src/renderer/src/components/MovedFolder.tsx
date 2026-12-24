// "Choose its new folder…" on a card whose folder is gone (issue 2190): the
// picker, the questions, and what the user has to know afterwards. All of it on
// the card itself, in the place of the "Session didn't start" words.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { answered } from '../../../shared/ipc/refusal';
import type { MovedFolderLook, MovedNote } from '../../../shared/moved-folder';
import { namesOf, noteWords, questionsOf, unsureOf, type MoveQuestion } from '../lib/moved-folder';

type Step =
  | { k: 'idle'; notice?: string }
  | { k: 'busy' }
  | { k: 'ask'; look: MovedFolderLook; left: MoveQuestion[]; others: string[] }
  | { k: 'done'; to: string; notes: MovedNote[] };

export interface MovedFolderFlow {
  choose: () => void;
  busy: boolean;
  /** why it did not work out, for under the buttons */
  notice?: string;
  /** a question, or what happened: drawn instead of the card's own words */
  view: React.JSX.Element | null;
  /** the card has moved and waits for the user to have read that */
  holding: () => boolean;
}

export function useMovedFolder(opts: {
  cardId: string | undefined;
  folder: string | undefined;
  popoutGroupId: () => string | undefined;
  /** these cards are in their new folders now */
  onMoved: (moved: readonly { cardId: string; folder: string }[]) => void;
  /** start this card, after it was held for its notes */
  onStart: () => void;
  button: (primary: boolean) => React.CSSProperties;
}): MovedFolderFlow {
  const { t } = useTranslation();
  const [step, setStep] = React.useState<Step>({ k: 'idle' });
  const held = React.useRef(false);
  const under = React.useRef(false);
  const box = React.useRef<HTMLDivElement>(null);
  const { cardId, folder } = opts;

  const guarded = (run: () => Promise<Step>): void => {
    if (under.current) return;
    under.current = true;
    setStep({ k: 'busy' });
    void run()
      .catch((err: unknown): Step => {
        console.error('[sessions] could not move a card to its new folder', err);
        return { k: 'idle', notice: 'movedFolder.refused.failed' };
      })
      .then((next) => {
        under.current = false;
        setStep(next);
      });
  };

  const move = async (to: string, others: string[]): Promise<Step> => {
    if (!cardId || !folder) return { k: 'idle' };
    const done = answered(await window.switchboard.sessions.movedFolderMove({ cardId, folder, to, others }));
    if (!done?.ok) return { k: 'idle', notice: `movedFolder.refused.${done?.reason ?? 'failed'}` };
    held.current = done.notes.length > 0;
    opts.onMoved(done.moved);
    return held.current ? { k: 'done', to, notes: done.notes } : { k: 'idle' };
  };

  const choose = (): void =>
    guarded(async () => {
      if (!cardId || !folder) return { k: 'idle' };
      const { sessions } = window.switchboard;
      const to = answered(await sessions.pickFolder(opts.popoutGroupId(), folder));
      if (typeof to !== 'string' || !to) return { k: 'idle' };
      const look = answered(await sessions.movedFolderLook({ cardId, folder, to }));
      if (!look?.ok) return { k: 'idle', notice: `movedFolder.refused.${look?.reason ?? 'failed'}` };
      const left = questionsOf(look);
      return left.length > 0 ? { k: 'ask', look, left, others: [] } : move(to, []);
    });

  /** This question is answered: the next one, or the move. */
  const goOn = (at: Extract<Step, { k: 'ask' }>, others = at.others): void => {
    const left = at.left.slice(1);
    if (left.length > 0) setStep({ ...at, left, others });
    else guarded(() => move(at.look.to, others));
  };

  // Each question takes the focus as a whole, so that it is read out and Enter
  // does not answer it by accident.
  const shown = step.k === 'ask' ? step.left[0] : step.k === 'done' ? 'done' : undefined;
  React.useEffect(() => {
    if (shown) box.current?.focus();
  }, [shown]);

  const draw = (title: string, lines: string[], buttons: [string, () => void][], testid: string): React.JSX.Element => (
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
        {buttons.map(([label, onClick], n) => (
          <button key={label} data-moved-folder-button={n} onClick={onClick} style={opts.button(n === 0)}>
            {label}
          </button>
        ))}
      </div>
    </div>
  );

  const cancel: [string, () => void] = [t('movedFolder.cancel'), () => setStep({ k: 'idle' })];
  let view: React.JSX.Element | null = null;
  if (step.k === 'done') {
    const lines = step.notes.map((n) => {
      const { key, vars } = noteWords(n);
      return t(key, vars);
    });
    const start = (): void => {
      held.current = false;
      setStep({ k: 'idle' });
      opts.onStart();
    };
    view = draw(t('movedFolder.doneTitle', { folder: step.to }), lines, [[t('movedFolder.start'), start]], 'done');
  } else if (step.k === 'ask') {
    const { look } = step;
    if (step.left[0] === 'other-project') {
      const o = look.otherProject;
      view = draw(
        t('movedFolder.otherTitle'),
        [
          o?.by === 'origin'
            ? t('movedFolder.otherOrigin', { was: o.was, now: o.now })
            : t('movedFolder.otherHistory', { folder: look.to }),
        ],
        [[t('movedFolder.otherConfirm'), () => goOn(step)], cancel],
        'other-project'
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
            () =>
              goOn(
                step,
                look.others.map((o) => o.cardId)
              ),
          ],
          [t('movedFolder.othersOnlyThis'), () => goOn(step, [])],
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
    ...(step.k === 'idle' && step.notice ? { notice: t(step.notice) } : {}),
    view,
    holding: () => held.current,
  };
}
