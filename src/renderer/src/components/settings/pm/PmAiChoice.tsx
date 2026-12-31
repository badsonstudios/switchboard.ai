// Which AI worker sessions run on, on the PM sessions page (issue 2344), above the
// model and effort that belong to it.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { CLAUDE_AI_ID } from '../../../../../shared/ais';
import { PM_SETTINGS_DEFAULTS, type ModelChoice } from '../../../../../shared/pm';
import { aiLook, getAisState, subscribeAis } from '../../../lib/ais-store';
import { workerAiNotes, workerAiOptions } from '../../../lib/worker-ai-options';
import { pmNoteStyle } from './PmItem';

export function PmAiChoice(props: {
  field: 'worker' | 'light';
  name: string;
  value: ModelChoice | undefined;
  onPick: (value: Partial<ModelChoice>) => void;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const ais = React.useSyncExternalStore(subscribeAis, getAisState);
  const options = workerAiOptions(t, ais.items);
  const on = props.value?.ai ?? CLAUDE_AI_ID;
  const known = options.some((o) => o.id === on);
  // nothing to choose from, and nothing chosen
  if (options.length === 1 && on === CLAUDE_AI_ID) return null;
  // once is enough: the light option says it only for what it is set to
  const notes = workerAiNotes(t, props.field === 'worker' ? options : options.filter((o) => o.id === on));
  return (
    <>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, minInlineSize: 0 }}>
        <span>{t('workerAi.label')}</span>
        <select
          data-settings-field={`${props.field}.ai`}
          aria-label={t('workerAi.of', { name: props.name })}
          value={on}
          disabled={props.value === undefined}
          onChange={(e) => {
            const ai = e.currentTarget.value;
            // another AI has models of its own; back on Claude, the ones the app comes with
            props.onPick(ai === CLAUDE_AI_ID ? { ai: '', ...PM_SETTINGS_DEFAULTS[props.field] } : { ai, model: '', effort: '' });
          }}
          style={{ fontSize: 12, maxInlineSize: '100%' }}
        >
          {!known && <option value={on}>{t('workerAi.gone', { ai: aiLook(ais, on, '').name })}</option>}
          {options.map((o) => (
            <option key={o.id} value={o.id} disabled={o.why !== undefined && o.id !== on}>
              {o.name}
            </option>
          ))}
        </select>
      </label>
      {notes.map((note) => (
        <span key={note} data-pm-ai-note style={pmNoteStyle}>
          {note}
        </span>
      ))}
    </>
  );
}
