// Settings ▸ Sessions ▸ Lists and bold in the prompt box (issue 1669).
//
// One switch for the small editing helps in `lib/composer-lists`: lists that
// continue on Enter, Tab to nest an item, numbers kept in order, Ctrl/Cmd+B
// and +I. Off, the prompt box is a literal textarea again. The choice lives in
// `lib/composer-lists-pref` (the workspace `ui` blob), so this section only
// draws it and writes it through; every prompt box follows at once.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { setComposerLists, useComposerLists } from '../../lib/composer-lists-pref';
import { SettingCheckbox, SettingItem } from './controls';

export function ComposerListsSection(): React.JSX.Element {
  const { t } = useTranslation();
  const on = useComposerLists();
  return (
    <SettingItem item="composer-lists" label={t('composerLists.settingTitle')} blurb={t('composerLists.settingBlurb')}>
      <SettingCheckbox field="composerLists" checked={on} onChange={setComposerLists}>
        {t('composerLists.settingLabel')}
      </SettingCheckbox>
    </SettingItem>
  );
}
