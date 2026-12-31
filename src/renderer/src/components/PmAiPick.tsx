// Which AI a PM runs on, on the page of one that has not started (issue 2345).
// Picking one moves the card and starts nothing. An AI that cannot be a PM is greyed
// in the menu and why is said below it, where there is room for it.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { CLAUDE_AI_ID } from '../../../shared/ais';
import { answered } from '../../../shared/ipc/refusal';
import { aiLook, getAisState, subscribeAis } from '../lib/ais-store';
import { afterSwitchAiAnswer } from '../lib/ai-switch-view';
import { pmAiOptions } from '../lib/pm-ai-choices';
import { sessionStore } from '../store/session-store';

const subscribeStore = (l: () => void): (() => void) => sessionStore.subscribe(l);

export function PmAiPick(props: {
  cardId: string;
  /** the PM's own name */
  name: string;
  disabled: boolean;
  /** what stood in the way, and '' when that is over */
  onSaid: (words: string) => void;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const { cardId, onSaid } = props;
  const ais = React.useSyncExternalStore(subscribeAis, getAisState);
  const held = React.useSyncExternalStore(subscribeStore, () => sessionStore.getCardProvider(cardId));
  /** the one that is on its way to main */
  const [picked, setPicked] = React.useState<string | null>(null);
  const options = pmAiOptions(t, ais.items);
  // main has not said yet which one it is on: nothing is claimed
  if (held === undefined || ais.items === null) return null;
  const on = picked ?? held;
  const known = options.find((o) => o.id === on);
  // nothing to choose from
  if (options.length < 2 && known) return null;

  const pick = async (ai: string): Promise<void> => {
    setPicked(ai);
    onSaid('');
    let said: string | undefined;
    try {
      const next = afterSwitchAiAnswer(answered(await window.switchboard.sessions.switchAi(cardId, ai, {})), true);
      if (next.kind === 'notice') said = t(next.key, { ai: aiLook(ais, ai, '').name });
    } catch {
      said = t('pmAi.failed', { ai: aiLook(ais, held, '').name });
    }
    // main's list has it by now: the push goes out before the answer
    setPicked(null);
    if (said !== undefined) onSaid(said);
  };

  const notes = [
    // the one it is on first: that is the one that keeps it from starting
    ...(known?.why ? [known.why] : []),
    ...(known?.notes ?? []),
    ...(known && known.id !== CLAUDE_AI_ID ? [t('pmAi.model', { ai: known.name })] : []),
    ...options.flatMap((o) => (o.why && o.id !== on ? [t('pmAi.dimmed', { why: o.why })] : [])),
  ];
  return (
    <div className="pm-first-ai">
      <label>
        <span>{t('pmAi.label')}</span>
        <select
          data-pm-first-ai
          aria-label={t('pmAi.of', { name: props.name })}
          value={on}
          disabled={props.disabled || picked !== null}
          onChange={(e) => void pick(e.currentTarget.value)}
        >
          {!known && <option value={on}>{t('pmAi.gone', { ai: aiLook(ais, on, '').name })}</option>}
          {options.map((o) => (
            <option key={o.id} value={o.id} disabled={o.why !== undefined && o.id !== on}>
              {o.name}
            </option>
          ))}
        </select>
      </label>
      {notes.map((note) => (
        <p key={note} data-pm-ai-note>
          {note}
        </p>
      ))}
    </div>
  );
}
