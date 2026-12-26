// The default template on the PM sessions page (issue 2248): the stage template
// every project is on that has not picked another in its Project settings.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { defaultTemplateOf } from '../../../../../shared/pm';
import type { PmSettingsState } from '../../../lib/pm-settings';
import { useWanted } from '../../../lib/use-wanted';
import { PmItem } from './PmItem';

export function DefaultTemplateField(props: { state: PmSettingsState }): React.JSX.Element {
  const { t } = useTranslation();
  const { settings, save } = props.state;
  const [shown, pick] = useWanted(settings ? defaultTemplateOf(settings).id : '');
  return (
    <PmItem
      k="defaultTemplate"
      state={props.state}
      label={t('pmSettings.defaultTemplate.title')}
      blurb={t('pmSettings.defaultTemplate.blurb')}
    >
      <div>
        <select
          data-settings-field="defaultTemplate"
          aria-label={t('pmSettings.defaultTemplate.title')}
          disabled={!settings}
          value={shown}
          onChange={(e) => {
            const id = e.currentTarget.value;
            pick(id, save('defaultTemplate', id));
          }}
          style={{ fontSize: 12, maxInlineSize: '100%' }}
        >
          {(settings?.stageTemplates ?? []).map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </div>
    </PmItem>
  );
}
