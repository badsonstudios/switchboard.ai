// A model and an effort on the PM sessions page. The lists are a running
// Claude session's own, or another AI's (`lib/pm-model-offers`). What is SET is always shown,
// on the list or not: a menu that cannot show its own value would seem to have
// changed it.
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { ModelChoice } from '../../../../../shared/pm';
import { modelLabel, unlistedModelLabel } from '../../../lib/model-choices';
import { effortsFor, offerFor, type ModelOffer } from '../../../lib/pm-model-offers';
import { pmNoteStyle } from './PmItem';

const selectStyle: React.CSSProperties = { fontSize: 12, maxInlineSize: '100%' };
const pairStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, minInlineSize: 0 };

export function PmModelChoice(props: {
  field: string;
  name: string;
  value: ModelChoice | undefined;
  /** null: no running session has given a list */
  offers: readonly ModelOffer[] | null;
  /** the AI they are of, when that is not Claude (issue 2344) */
  ai?: string;
  /** only what changed: the other half may still be on its way to main */
  onPick: (value: Partial<ModelChoice>) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const offers = props.offers ?? [];
  const value = props.value ?? { model: '', effort: '' };
  const disabled = props.value === undefined;
  const entry = offerFor(offers, value.model);
  const efforts = effortsFor(offers, value.model);
  const unlisted = value.model !== '' && offers.length > 0 && !entry;
  const noEfforts = entry !== undefined && entry.efforts.length === 0;
  const pickModel = (model: string): void => {
    // an effort the new model does not have would only be refused later; with
    // no list, nobody knows, and it stays
    const lacks = offers.length > 0 && value.effort !== '' && !effortsFor(offers, model).includes(value.effort);
    props.onPick(lacks ? { model, effort: '' } : { model });
  };
  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 18px' }}>
        <label style={pairStyle}>
          <span>{t('pmSettings.model')}</span>
          <select
            data-settings-field={`${props.field}.model`}
            aria-label={t('pmSettings.modelOf', { name: props.name })}
            value={entry?.value ?? value.model}
            disabled={disabled}
            onChange={(e) => pickModel(e.currentTarget.value)}
            style={selectStyle}
          >
            <option value="">{props.ai ? t('workerAi.modelDefault', { ai: props.ai }) : t('pmSettings.modelDefault')}</option>
            {value.model !== '' && !entry && <option value={value.model}>{unlistedModelLabel(value.model)}</option>}
            {offers.map((o) => (
              <option key={o.value} value={o.value}>
                {modelLabel(o)}
              </option>
            ))}
          </select>
        </label>
        <label style={pairStyle}>
          <span>{t('pmSettings.effort')}</span>
          <select
            data-settings-field={`${props.field}.effort`}
            aria-label={t('pmSettings.effortOf', { name: props.name })}
            value={value.effort}
            disabled={disabled || (noEfforts && value.effort === '')}
            onChange={(e) => props.onPick({ effort: e.currentTarget.value })}
            style={selectStyle}
          >
            <option value="">{t('pmSettings.effortDefault')}</option>
            {value.effort !== '' && !efforts.includes(value.effort) && <option value={value.effort}>{value.effort}</option>}
            {efforts.map((level) => (
              <option key={level} value={level}>
                {level}
              </option>
            ))}
          </select>
        </label>
      </div>
      {unlisted && (
        <span data-pm-unlisted={props.field} style={pmNoteStyle}>
          {props.ai ? t('workerAi.unlisted', { model: value.model, ai: props.ai }) : t('pmSettings.unlisted', { model: value.model })}
        </span>
      )}
      {noEfforts && <span style={pmNoteStyle}>{t('pmSettings.noEfforts')}</span>}
    </>
  );
}
