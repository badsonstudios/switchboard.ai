// Settings ▸ Sessions ▸ Tell the AI when you change a file (E43 step 6c, issue 2108).
// The choice is `lib/edit-note-pref`'s; what it does is `lib/edit-note`'s.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { setEditNoteAlways, useEditNoteAlways } from '../../lib/edit-note-pref';
import { SettingCheckbox, SettingItem } from './controls';

export function EditNoteSection(): React.JSX.Element {
  const { t } = useTranslation();
  const on = useEditNoteAlways();
  return (
    <SettingItem item="edit-note" label={t('editNote.settingTitle')} blurb={t('editNote.settingBlurb')}>
      <SettingCheckbox field="editNoteAlways" checked={on} onChange={setEditNoteAlways}>
        {t('editNote.settingLabel')}
      </SettingCheckbox>
    </SettingItem>
  );
}
