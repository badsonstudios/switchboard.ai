// The heading over the plain sessions in the Sessions list, and how it folds
// them (issue 2374). A click anywhere on it folds the section to this one line,
// and opens it again, as on a project's heading (`ProjectCard`).
//
// Folded, it says what a folded project's heading does, by the same counting
// (`pm-records`) and in the same words: what in it calls the user, the clock of
// an approval, messages that wait, and whether these are the sessions on screen.
// A click on "1 needs you" goes to that session, as it does everywhere, and
// opens the section, so that its row is in sight too. Open, the rows say it all.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { CALLS } from '../../../shared/pm-board';
import { approvalAttrs, approvalHint, NO_APPROVAL } from '../lib/approval-watch';
import { useListLook } from '../lib/list-look';
import { usePlainStands } from '../lib/pm-records';
import { CALL_TONE, callWords } from '../lib/pm-view';
import { CallDot, CallsPeek, CallWord } from './CallCounts';
import { NeedMark } from './NeedMark';
import type { ProjectHides } from './ProjectCard';
import { WaitingCount } from './SessionRow';
import { ShowingMark } from './ShowingMark';
import '../theme/project-row.css';

const SUMMARY = 'rail-plain-summary';

export interface PlainHeadingProps {
  count: number;
  /** the rows it folds */
  bodyId: string;
  /** folded: what the rows out of sight would have said... */
  hides?: ProjectHides;
  /** ...and whose they are */
  cards?: readonly string[];
  onToggle: () => void;
}

export function PlainHeading(props: PlainHeadingProps): React.JSX.Element {
  const { t } = useTranslation();
  const { plain } = useListLook();
  const { hides } = props;
  const folded = hides !== undefined;
  const pulse = hides?.approval ?? NO_APPROVAL;
  const need = plain ? hides?.need : undefined;
  const heading = t('rail.plainHeading', { count: props.count });
  const toggle = React.useRef<HTMLButtonElement | null>(null);
  const byWords = React.useRef(false);
  const fold = (e: React.MouseEvent): void => {
    // the rest of a double click on the words: the first click took them away, and this one lands here
    if (e.detail > 1 && byWords.current) return;
    byWords.current = false;
    props.onToggle();
  };
  const open = (): void => {
    byWords.current = true;
    // the button that was pressed goes with the words; the keyboard stays here
    const el = toggle.current;
    if (el?.closest('[data-plain-heading]')?.contains(el.ownerDocument.activeElement)) el.focus();
    props.onToggle();
  };
  return (
    <div
      data-plain-heading
      data-need={need}
      data-flash={hides?.flash ? 'true' : undefined}
      {...approvalAttrs(pulse)}
      title={pulse.active ? approvalHint(t, pulse) : undefined}
      onClick={fold}
      // the beat after a jump to one of them (§5.8), as on a project's heading
      style={hides?.flash ? { boxShadow: 'inset 0 0 0 2px var(--status-working-ink)' } : undefined}
    >
      <span role="heading" aria-level={2}>
        <button
          ref={toggle}
          type="button"
          className="rail-row-open"
          data-plain-toggle
          aria-expanded={!folded}
          aria-controls={props.bodyId}
          aria-describedby={folded ? SUMMARY : undefined}
          title={t(folded ? 'rail.expand' : 'rail.collapse')}
          onClick={(e) => {
            e.stopPropagation();
            fold(e);
          }}
        >
          <span aria-hidden data-plain-chevron>
            {t('rail.chevron')}
          </span>
          <span data-plain-count>{heading}</span>
        </button>
      </span>
      {hides && (
        <span data-plain-says>
          <ShowingMark cards={props.cards} />
          {need && <NeedMark kind={need} />}
          <PlainSummary of={heading} onOpen={open} />
          {hides.waiting > 0 && <WaitingCount cardId="plain" count={hides.waiting} />}
        </span>
      )}
    </div>
  );
}

/** "1 needs you · 2 waiting for you", and nothing when nothing calls. Its own slice, so an answer redraws these words only. */
function PlainSummary(props: { of: string; onOpen: () => void }): React.JSX.Element {
  const { t } = useTranslation();
  const { stands, called } = usePlainStands();
  return (
    <>
      <span id={SUMMARY} data-plain-summary>
        {CALLS.filter((c) => stands[c] > 0).map((c, i) => (
          <React.Fragment key={c}>
            {i > 0 && <CallDot />}
            <CallWord word={c} text={callWords(t, c, stands[c])} called={called} onGo={props.onOpen} data-tone={CALL_TONE[c]} />
          </React.Fragment>
        ))}
      </span>
      <CallsPeek called={called} of={props.of} onGo={props.onOpen} />
    </>
  );
}
