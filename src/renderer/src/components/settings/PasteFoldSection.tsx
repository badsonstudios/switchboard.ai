// Settings ▸ Sessions ▸ Fold long pastes (issue 1661).
//
// How long a paste must be before the prompt box folds it into a chip, or
// "Never fold". The threshold lives in `lib/paste-fold-pref` (the workspace
// `ui` blob), so this section only draws it and writes a choice through; every
// prompt box and every sent turn follows at once.
//
// A list of a few sizes rather than a number field: the choice is "about how
// much", and a list cannot be typed into a state that means nothing.
import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  PASTE_FOLD_CHOICES,
  setPasteFoldLines,
  usePasteFoldLines,
} from '../../lib/paste-fold-pref';
import { SettingItem } from './controls';

export function PasteFoldSection(): React.JSX.Element {
  const { t } = useTranslation();
  const lines = usePasteFoldLines();
  return (
    <SettingItem item="paste-fold" label={t('pasteFold.settingTitle')} blurb={t('pasteFold.settingBlurb')}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
        <span>{t('pasteFold.settingLabel')}</span>
        <select
          data-settings-field="pasteFoldLines"
          aria-label={t('pasteFold.settingLabel')}
          value={lines}
          onChange={(e) => setPasteFoldLines(Number(e.currentTarget.value))}
          style={{ fontSize: 12 }}
        >
          {PASTE_FOLD_CHOICES.map((n) => (
            <option key={n} value={n}>
              {n === 0 ? t('pasteFold.never') : t('pasteFold.lines', { lines: n })}
            </option>
          ))}
        </select>
      </label>
    </SettingItem>
  );
}
