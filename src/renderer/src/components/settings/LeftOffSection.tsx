// Settings ▸ Appearance ▸ Mark where I left off (issue 1871).
//
// Whether the session view draws its "New since you last looked" line and
// offers "Where I left off" (litmus 4, the escape hatch). ON by default; the
// preference lives in `lib/left-off-pref` (the workspace `ui` blob), so this
// only draws it and writes a flip through. Off is the view from before.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { getLeftOffMarker, setLeftOffMarker, subscribeLeftOffMarker } from '../../lib/left-off-pref';
import { SettingCheckbox, SettingItem } from './controls';

export function LeftOffSection(): React.JSX.Element {
  const { t } = useTranslation();
  const on = React.useSyncExternalStore(subscribeLeftOffMarker, getLeftOffMarker);
  return (
    <SettingItem item="left-off" label={t('leftOff.title')} blurb={t('leftOff.blurb')}>
      <SettingCheckbox field="leftOffMarker" checked={on} onChange={setLeftOffMarker}>
        {t('leftOff.toggle')}
      </SettingCheckbox>
    </SettingItem>
  );
}
