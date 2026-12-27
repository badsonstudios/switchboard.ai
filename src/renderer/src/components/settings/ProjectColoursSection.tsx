// Settings ▸ Appearance ▸ Project colours (#1599): draw the projects in their own
// colours, or all in the theme's neutral ink. The choice lives in the renderer's
// project-colours store; the list behind the dialog changes at once, and no
// project's colour is changed by it.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { setProjectColours, useProjectColours } from '../../lib/project-colours';
import { SettingCheckbox, SettingItem } from './controls';

export function ProjectColoursSection(): React.JSX.Element {
  const { t } = useTranslation();
  const on = useProjectColours();
  const note = on ? t('projectColours.onNote') : t('projectColours.offNote');
  return (
    <SettingItem item="project-colours" label={t('projectColours.title')} about={`${t('projectColours.label')}. ${note}`} unlabelled>
      <SettingCheckbox field="projectColours" checked={on} onChange={setProjectColours}>
        {t('projectColours.label')}
      </SettingCheckbox>
      <span data-project-colours-hint style={{ fontSize: 11, color: 'var(--muted)', maxInlineSize: '46em' }}>
        {note}
      </span>
    </SettingItem>
  );
}
