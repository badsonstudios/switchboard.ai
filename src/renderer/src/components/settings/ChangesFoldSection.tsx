// Settings ▸ General ▸ Fold lockfiles and generated files (issue 1827).
//
// Whether the "Everything in one scroll" panel starts lockfiles and files the
// repository marks generated in `.gitattributes` folded. ON by default; the
// preference lives in `lib/changes-fold-pref` (the workspace `ui` blob), so
// this only draws it and writes a flip through.
import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  getChangesFoldGenerated,
  setChangesFoldGenerated,
  subscribeChangesFoldGenerated,
} from '../../lib/changes-fold-pref';
import { SettingCheckbox, SettingItem } from './controls';

export function ChangesFoldSection(): React.JSX.Element {
  const { t } = useTranslation();
  const on = React.useSyncExternalStore(subscribeChangesFoldGenerated, getChangesFoldGenerated);
  return (
    <SettingItem item="changes-fold" label={t('changesFold.title')} blurb={t('changesFold.blurb')}>
      <SettingCheckbox field="changesFoldGenerated" checked={on} onChange={setChangesFoldGenerated}>
        {t('changesFold.toggle')}
      </SettingCheckbox>
    </SettingItem>
  );
}
