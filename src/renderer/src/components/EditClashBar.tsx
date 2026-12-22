// "ledger-core changed this file while you were editing" (E43 step 6a, issue
// 2106, §5.37): the bar over unsaved text when the disk has another version.
//
// What each button does is `lib/edit-buffer.ts`'s. Each is handed the copy this
// bar was drawn for, so an answer is never taken to be about a later one.
// Compare and merge (step 6b, issue 2107) opens `ClashCompare` under it, which has
// its own answers: the two about the whole file are away while it is up.
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { Clash, LoadedFile, SaveProblem } from '../lib/edit-buffer';
import { announce } from '../lib/live-region';

export function EditClashBar(props: {
  /** the file's name, for a screen reader that is somewhere else */
  name: string;
  clash: Clash;
  /** the two are being compared under this bar, and that says what it has to say itself */
  comparing: boolean;
  /** a save is running, and will answer this or ask it again */
  busy: boolean;
  /** the last save's refusal: a new object for every save that is refused */
  refused: SaveProblem | null;
  /** the bar is going, with the keyboard still in it */
  onLeaving: () => void;
  onKeepMine: (theirs: LoadedFile) => void;
  onTakeTheirs: (theirs: LoadedFile) => void;
  onCompare: (on: boolean) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { theirs, undone } = props.clash;
  const { comparing } = props;
  const text = !theirs
    ? t('document.clash.unreadable')
    : theirs.writer
      ? t(undone ? 'document.clash.undoneSession' : 'document.clash.bySession', { name: theirs.writer.name })
      : t(undone ? 'document.clash.undone' : 'document.clash.bySomebody');
  const spoken = t('document.clash.announce', { file: props.name, text });
  const version = theirs?.version.hash;
  // said again for another version of the file, and for each save the question
  // holds up, even in the same words (§5.32)
  const { refused } = props;
  const quiet = React.useRef(comparing);
  quiet.current = comparing;
  React.useEffect(() => {
    if (!quiet.current) announce(spoken);
  }, [spoken, version, refused]);

  // it can go by itself, when the file is put back or deleted: a button in it that
  // has the keyboard must not drop it on the page
  const bar = React.useRef<HTMLDivElement | null>(null);
  const leaving = React.useRef(props.onLeaving);
  leaving.current = props.onLeaving;
  React.useLayoutEffect(() => {
    const el = bar.current;
    return () => {
      if (el?.contains(el.ownerDocument.activeElement)) leaving.current();
    };
  }, []);

  const choice = (id: string, label: string, title: string, run: (theirs: LoadedFile) => void): React.JSX.Element => (
    <button
      type="button"
      className="doc-btn"
      data-testid={id}
      title={title}
      aria-disabled={props.busy || undefined}
      onClick={() => {
        if (theirs && !props.busy) run(theirs);
      }}
    >
      {label}
    </button>
  );
  return (
    <div ref={bar} className="doc-notice doc-clash" role="group" aria-label={text} data-testid="doc-clash">
      <span>{text}</span>
      {theirs ? (
        <button
          type="button"
          className="doc-btn"
          data-testid="doc-compare-open"
          title={t('document.clash.compareTitle')}
          aria-pressed={comparing}
          onClick={() => props.onCompare(!comparing)}
        >
          {t('document.clash.compare')}
        </button>
      ) : null}
      {theirs && !comparing ? (
        <>
          {choice('doc-keep-mine', t('document.clash.keepMine'), t('document.clash.keepMineTitle'), props.onKeepMine)}
          {choice(
            'doc-take-theirs',
            t('document.clash.takeTheirs'),
            t('document.clash.takeTheirsTitle'),
            props.onTakeTheirs
          )}
        </>
      ) : null}
    </div>
  );
}
