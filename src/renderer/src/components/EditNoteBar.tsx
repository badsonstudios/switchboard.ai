// "Tell ledger-core what you changed?" (E43 step 6c, issue 2108): one quiet line
// after a save, for the sessions that have read the file. What it does, and when it
// is there at all, is `lib/edit-note.ts`'s.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { declineNote, noteFor, putNote, subscribeNotes } from '../lib/edit-note';

/** more sessions than this have read one file: the first few are asked about */
const BUTTONS_MAX = 3;

export function EditNoteBar(props: {
  path: string;
  /** the line is going, with the keyboard still in it */
  onLeaving: () => void;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const { path, onLeaving } = props;
  const offer = React.useSyncExternalStore(subscribeNotes, () => noteFor(path));
  if (!offer) return null;
  const names = offer.to.map((s) => s.name).join(', ');
  return (
    <div className="doc-notice doc-unfollowed doc-note" data-testid="doc-note">
      <span role="status">{offer.sending ? t('editNote.waiting', { names }) : t('editNote.offer')}</span>
      {offer.sending
        ? null
        : offer.to.slice(0, BUTTONS_MAX).map((to) => (
            <button
              key={to.card}
              type="button"
              className="doc-btn doc-note-tell"
              data-testid="doc-note-tell"
              title={t('editNote.tellTitle')}
              onClick={() => {
                putNote(path, to.card);
                if (!noteFor(path)) onLeaving();
              }}
            >
              {t('editNote.tell', { name: to.name })}
            </button>
          ))}
      <button
        type="button"
        className="doc-btn"
        data-testid="doc-note-no"
        title={t('editNote.noTitle')}
        onClick={() => {
          declineNote(path);
          onLeaving();
        }}
      >
        {t(offer.sending ? 'editNote.dontSend' : 'editNote.no')}
      </button>
    </div>
  );
}
