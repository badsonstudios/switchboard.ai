// One setting on the PM sessions page (issue 2143): its name, its own Reset on
// the same line, a sentence, the control, and why the last change did not take.
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { PmSettingsKey } from '../../../../../shared/pm';
import { isPmDefault, type PmSettingsState } from '../../../lib/pm-settings';
import { SettingItem, SettingsButton } from '../controls';

export const pmNoteStyle: React.CSSProperties = { fontSize: 11, color: 'var(--muted)', maxInlineSize: '46em' };
export const pmProblemStyle: React.CSSProperties = { ...pmNoteStyle, color: 'var(--status-crashed-ink)' };

export function PmItem(props: {
  k: PmSettingsKey;
  state: PmSettingsState;
  label: string;
  blurb?: string;
  /** what it does, for the search box, when there is no `blurb` */
  about?: string;
  /** what Reset does, when it is not simply "back to the default" */
  resetLabel?: string;
  /** asked before Reset, for one that throws away more than a choice; false = don't */
  mayReset?: () => boolean;
  /** after Reset has run, for a control that holds an edit of its own */
  onReset?: () => void;
  children: React.ReactNode;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { k, state, label } = props;
  const why = state.notSaved[k];
  return (
    <SettingItem item={`pm-${k}`} label={label} about={props.about ?? props.blurb} unlabelled>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <span data-select="none" style={{ fontSize: 12, fontWeight: 600 }}>{label}</span>
        <span data-pm-reset={k} data-settings-minor style={{ flexShrink: 0 }}>
          <SettingsButton
            label={t('pmSettings.resetOne', { reset: props.resetLabel ?? t('pmSettings.reset'), name: label })}
            disabled={state.settings === null || isPmDefault(state.settings, k)}
            onClick={() => {
              if (props.mayReset?.() === false) return;
              void state.reset(k).then(() => props.onReset?.());
            }}
          >
            {props.resetLabel ?? t('pmSettings.reset')}
          </SettingsButton>
        </span>
      </div>
      {props.blurb && <span style={pmNoteStyle}>{props.blurb}</span>}
      {props.children}
      {why && (
        <span role="alert" data-pm-not-saved={k} style={pmProblemStyle}>
          {t(`pmSettings.notSaved.${why}`)}
        </span>
      )}
    </SettingItem>
  );
}
