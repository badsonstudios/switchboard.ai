// Settings ▸ Sessions ▸ API key billing badge (issue 1920): the escape hatch
// for the footer's "Billing an API key" badge. Someone who bills an API key on
// purpose does not need to be told on every session.
//
// The choice lives in `lib/api-key-billing.ts`'s store (the ui blob), read and
// written by this section itself, like the new-session mode beside it. On by
// default: the badge only ever shows for a session that really is billing a
// key, so the default costs nobody on the subscription anything.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { API_KEY_BADGE_ITEM, setApiKeyBadgeShown, useApiKeyBadgeShown } from '../../lib/api-key-billing';
import { SettingCheckbox, SettingItem } from './controls';

export function ApiKeyBadgeSection(): React.JSX.Element {
  const { t } = useTranslation();
  const shown = useApiKeyBadgeShown();
  return (
    <SettingItem item={API_KEY_BADGE_ITEM} label={t('apiKeyBadge.setting.title')} blurb={t('apiKeyBadge.setting.blurb')}>
      <SettingCheckbox field="apiKeyBadge" checked={shown} onChange={setApiKeyBadgeShown}>
        {t('apiKeyBadge.setting.toggle')}
      </SettingCheckbox>
    </SettingItem>
  );
}
