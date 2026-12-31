// The card of a project's PM that has not started (issue 2254): what it is, and
// the box for its first message, which is what starts it. Looking at it costs
// nothing.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { JOB_TEXT_MAX, openJobs } from '../../../shared/pm';
import { loadDraft, saveDraft } from '../lib/composer-draft';
import { registerDraftBox } from '../lib/draft-port';
import { useUnsentToPm } from '../lib/hand-to-pm';
import { PmAiPick } from './PmAiPick';
import { beginFirst, registerFirstBox, sendFirstMessage } from '../lib/pm-first';
import { usePmRecord } from '../lib/pm-records';
import { owedToPm } from '../lib/pm-row-facts';
import { pmRefusalWords } from '../lib/pm-refusals';
import { sessionStore } from '../store/session-store';
import '../theme/pm-board.css';

const subscribeStore = (l: () => void): (() => void) => sessionStore.subscribe(l);

/** On the card of a PM that is not running, which shows no message box: one it holds is not lost (issue 2259). */
export function UnsentToClosedPm({ cardId }: { cardId: string | undefined }): React.JSX.Element | null {
  const { t } = useTranslation();
  if (!useUnsentToPm(cardId)) return null;
  return (
    <div data-testid="pm-unsent" style={{ color: 'var(--text)', fontSize: 12, marginBlockStart: 12, maxInlineSize: 260, marginInline: 'auto' }}>
      {t('pm.hand.unsent')}
    </div>
  );
}

/** On the card of a PM the user closed: what it is given when they open it (issue 2432). */
export function OwedToClosedPm({ cardId }: { cardId: string | undefined }): React.JSX.Element | null {
  const { t } = useTranslation();
  const count = React.useSyncExternalStore(subscribeStore, () => sessionStore.getCardOwed(cardId));
  const words = owedToPm(t, count, usePmRecord(cardId));
  if (words === undefined) return null;
  return (
    <div data-testid="pm-owed" style={{ color: 'var(--text)', fontSize: 12, marginBlock: 12, maxInlineSize: 260, marginInline: 'auto' }}>
      {words}
    </div>
  );
}

/** On the card of a closed PM whose work is paused: opening the PM does not let that go on (issue 2380). */
export function PausedInClosedPm({ cardId }: { cardId: string | undefined }): React.JSX.Element | null {
  const { t } = useTranslation();
  if (!openJobs(usePmRecord(cardId)).some((j) => j.state === 'paused')) return null;
  return <div style={{ marginBlockStart: 6 }}>{t('pm.closed.paused')}</div>;
}

export function PmNotStarted(props: {
  cardId: string;
  /** the PM's own name */
  name: string;
  /** main holds a start for it: begin it */
  onStart: (startId: string) => void;
  /** the same, when the card was taken off the screen before main had answered */
  onStartUnseen: (startId: string) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { cardId } = props;
  const [text, setText] = React.useState(() => loadDraft(cardId));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const now = React.useRef(text);
  const change = (next: string): void => {
    now.current = next;
    setText(next);
    saveDraft(cardId, next);
  };
  React.useEffect(() => {
    return registerDraftBox(cardId, (f) => change(f(now.current)));
  }, [cardId]);

  const { onStart } = props;
  const begin = React.useRef(onStart);
  begin.current = onStart;
  React.useEffect(() => {
    return registerFirstBox(cardId, (startId) => begin.current(startId));
  }, [cardId]);

  const send = async (): Promise<void> => {
    if (busy || text.trim() === '') return;
    setBusy(true);
    setError('');
    const said = await sendFirstMessage(cardId, text);
    // busy to the end: the card starts now and this view goes
    if (said.ok) return beginFirst(cardId, said.startId, props.onStartUnseen);
    setBusy(false);
    setError(pmRefusalWords(t, said.refusal));
  };

  return (
    <form
      className="pm-first"
      data-pm-first={cardId}
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <h2>{t('pm.first.title')}</h2>
      <p>{t('pm.first.body')}</p>
      <PmAiPick cardId={cardId} name={props.name} disabled={busy} onSaid={setError} />
      <textarea
        data-pm-first-text
        aria-label={t('feedView.composerLabel', { name: props.name, lists: 'off' })}
        placeholder={t('pm.first.placeholder')}
        maxLength={JOB_TEXT_MAX}
        rows={5}
        value={text}
        readOnly={busy}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          // the message box's own keys: Enter sends, Shift+Enter is a new line
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key !== 'Enter' || e.shiftKey) return;
          e.preventDefault();
          if (!e.repeat) void send();
        }}
      />
      <div>
        <p role="alert">{error}</p>
        <button type="submit" data-pm-first-send disabled={busy || text.trim() === ''}>
          {t(busy ? 'pm.first.sending' : 'pm.first.send')}
        </button>
      </div>
    </form>
  );
}
