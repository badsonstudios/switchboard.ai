// The card of a finished worker session that sleeps (issue 2377): why nothing
// runs in it, what waits for it, and the box whose message wakes it. Looking at
// it starts nothing.
//
// The draft is the prompt box's own, so what is typed here and not sent stands in
// that box once the session is awake.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { answered } from '../../../shared/ipc/refusal';
import { SLEEP_MAIL_CHARS, type CardAsleep, type SleepFailure, type SleepHold } from '../../../shared/worker-sleep';
import { loadDraft, saveDraft } from '../lib/composer-draft';
import { registerDraftBox } from '../lib/draft-port';
import { resetWhen } from '../lib/plan-limit-view';
import { sessionStore } from '../store/session-store';
import type { MovedFolderFlow } from './MovedFolder';
import '../theme/pm-board.css';

/** The sentence for a sleep that could not be ended. */
export function sleepFailureKey(failed: SleepFailure): string {
  return `asleep.failed.${failed.why === 'limit' && failed.until !== undefined ? 'limitUntil' : failed.why}`;
}

/** Who can wake it: not a PM that is gone, or whose item is over. */
export function bodyKey(hold: SleepHold | undefined, pmGone = false, pmLoose = false): string {
  if (hold === 'held') return pmGone ? 'asleep.bodyHeldPmGone' : pmLoose ? 'asleep.bodyHeldPmLoose' : 'asleep.bodyHeld';
  return hold === 'over' || hold === 'gone' ? 'asleep.bodyOnlyYou' : 'asleep.body';
}

/** When what waits for it goes in. */
export function waitingKey(hold: SleepHold | undefined): string {
  if (hold === 'paused') return 'asleep.waitingPaused';
  if (hold === 'closed') return 'asleep.waitingClosed';
  if (hold === 'held') return 'asleep.waitingHeld';
  return hold ? 'asleep.waitingYou' : 'asleep.waiting';
}

async function wake(cardId: string, text?: string): Promise<{ ok: boolean; kept?: true }> {
  try {
    return answered(await window.switchboard.sessions.wakeAsleep(cardId, text)) ?? { ok: false };
  } catch (err) {
    console.error('[sessions] a sleeping session was not woken', err);
    return { ok: false };
  }
}

export function SleepingCard(props: {
  cardId: string;
  name: string;
  /** undefined for a moment, until the list has said it */
  asleep: CardAsleep | undefined;
  /** the way to give it the folder's new place, for one whose folder is gone */
  movedFolder: MovedFolderFlow;
  /** what other sessions have in line for the user to send here */
  waiting: React.ReactNode;
  /** the button that moves it to another AI, for one that cannot be woken on its own */
  otherAi: React.ReactNode;
  onClose: () => void;
  button: (primary: boolean) => React.CSSProperties;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { cardId, asleep, movedFolder } = props;
  const failed = asleep?.failed;
  const held = asleep?.hold === 'held';
  const pmGone = React.useSyncExternalStore((l) => sessionStore.subscribe(l), () => sessionStore.isCardHeldForGood(cardId));
  const pmLoose = React.useSyncExternalStore((l) => sessionStore.subscribe(l), () => sessionStore.isPmOfNoProject(cardId));
  const [text, setText] = React.useState(() => loadDraft(cardId));
  const [busy, setBusy] = React.useState(false);
  const [notTaken, setNotTaken] = React.useState(false);
  const now = React.useRef(text);
  const change = (next: string): void => {
    now.current = next;
    setText(next);
    saveDraft(cardId, next);
  };
  React.useEffect(() => {
    return registerDraftBox(cardId, (f) => change(f(now.current)));
  }, [cardId]);

  const run = async (said?: string): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setNotTaken(false);
    if (said !== undefined) {
      const { kept } = await wake(cardId, said);
      if (!kept) {
        setNotTaken(true);
        return setBusy(false);
      }
      // it is kept with the session now, and must not stand in the woken one's box too
      change('');
    }
    // awake: this view goes. Not: the row says why, and so does this view
    await wake(cardId);
    setBusy(false);
  };
  const send = (): void => {
    if (text.trim() !== '' && !held) void run(text);
  };

  return (
    <div style={{ flex: 1, minBlockSize: 0, overflow: 'auto', background: 'var(--bg)' }}>
      <form
        className="pm-first"
        data-sleeping-card={cardId}
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <h2>{t('asleep.title')}</h2>
        <p>{t(bodyKey(asleep?.hold, pmGone, pmLoose))}</p>
        {failed && (
          <p role="alert" data-sleep-failed={failed.why} style={{ color: 'var(--status-crashed-ink)', marginBlockStart: 8 }}>
            {t(sleepFailureKey(failed), { when: failed.until === undefined ? '' : resetWhen(failed.until, Date.now()) })}
          </p>
        )}
        {!!asleep?.waiting && (
          <p data-sleep-waiting={asleep.waiting} style={{ marginBlockStart: 8 }}>
            {t(waitingKey(asleep.hold), { count: asleep.waiting })}
          </p>
        )}
        <textarea
          data-sleeping-text
          aria-label={t('feedView.composerLabel', { name: props.name, lists: 'off' })}
          placeholder={t('asleep.placeholder')}
          maxLength={SLEEP_MAIL_CHARS}
          rows={4}
          value={text}
          readOnly={busy}
          onChange={(e) => change(e.target.value)}
          onKeyDown={(e) => {
            // the prompt box's own keys: Enter sends, Shift+Enter is a new line
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key !== 'Enter' || e.shiftKey) return;
            e.preventDefault();
            if (!e.repeat) send();
          }}
        />
        <div>
          <p role="alert">{notTaken ? t('asleep.notTaken') : ''}</p>
          <button type="button" data-sleeping-close onClick={props.onClose} style={props.button(false)}>
            {t('grid.close')}
          </button>
          {held && props.otherAi}
          <button type="button" data-sleeping-wake disabled={busy || held} onClick={() => void run()} style={props.button(false)}>
            {t(busy ? 'asleep.waking' : 'asleep.wake')}
          </button>
          <button type="submit" data-sleeping-send disabled={busy || held || text.trim() === ''}>
            {t('asleep.send')}
          </button>
        </div>
        <p style={{ fontSize: 11, marginBlockStart: 8 }}>{t('asleep.attachments')}</p>
      </form>
      {/* outside the form: its buttons are not this form's to send */}
      {failed?.why === 'folder' && (
        <div style={{ textAlign: 'center', padding: '0 18px 12px', color: 'var(--text)', fontSize: 12 }}>
          {movedFolder.view ?? (
            <>
              <button
                type="button"
                ref={movedFolder.chooseRef}
                data-testid="card-choose-folder"
                onClick={movedFolder.choose}
                disabled={movedFolder.busy}
                style={props.button(false)}
              >
                {t('movedFolder.choose')}
              </button>
              {movedFolder.notice && <p role="status">{movedFolder.notice}</p>}
            </>
          )}
        </div>
      )}
      {props.waiting}
    </div>
  );
}
