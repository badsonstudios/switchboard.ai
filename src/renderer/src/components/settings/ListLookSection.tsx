// Settings ▸ Appearance ▸ Sessions list look (issue 2198). Built like
// ProjectColoursSection beside it: the choice lives in the renderer's own store
// (`lib/list-look`), and the list behind the dialog changes at once.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { LIST_LOOKS, setListLook, useStoredListLook, type ListLook } from '../../lib/list-look';
import { SettingItem } from './controls';

export function ListLookSection(): React.JSX.Element {
  const { t } = useTranslation();
  const look = useStoredListLook();
  // the id prefix, for the reason TaskLabelSizeSection gives (#654)
  const fieldId = React.useId();
  const option = (l: ListLook): React.JSX.Element => (
    <label
      key={l}
      htmlFor={`${fieldId}l-${l}`}
      style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '2px 8px', alignItems: 'start', cursor: 'pointer' }}
    >
      <input
        id={`${fieldId}l-${l}`}
        data-list-look-option={l}
        type="radio"
        name={`${fieldId}look`}
        checked={look === l}
        onChange={() => setListLook(l)}
        style={{ marginBlockStart: 2 }}
      />
      <span style={{ fontSize: 11.5 }}>{t(`listLook.${l}`)}</span>
      <span />
      <span style={{ fontSize: 11, color: 'var(--muted)' }}>{t(`listLook.${l}Note`)}</span>
    </label>
  );
  return (
    <SettingItem item="list-look" label={t('listLook.title')} blurb={t('listLook.blurb')}>
      <div
        data-settings-block="list-look"
        role="radiogroup"
        aria-label={t('listLook.title')}
        style={{ display: 'grid', gap: 12 }}
      >
        {LIST_LOOKS.map(option)}
      </div>
    </SettingItem>
  );
}
