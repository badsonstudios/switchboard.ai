// Settings ▸ Appearance ▸ Project group style (#1801): how a project group's
// heading looks in the Sessions list. Built like GroupStyleSection beside it,
// with one difference: each choice shows a small PREVIEW, drawn by the same
// component the list uses, so the picker cannot drift from the real thing.
import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  PROJECT_GROUP_STYLES,
  setProjectGroupStyle,
  useProjectGroupStyle,
  type ProjectGroupStyle,
} from '../../lib/project-group-style';
import { drawnGroupColour, useGroupColours } from '../../lib/group-colours';
import { ProjectGroupClose, ProjectGroupHeader } from '../ProjectGroupHeader';
import { GROUP_PALETTE } from '../../../../shared/group-palette';
import { SettingItem } from './controls';

/** the preview's group colour: the first of the group palette */
const PREVIEW_COLOUR = GROUP_PALETTE[0];

export function ProjectGroupStyleSection(): React.JSX.Element {
  const { t } = useTranslation();
  const style = useProjectGroupStyle();
  const colour = drawnGroupColour('group', PREVIEW_COLOUR, useGroupColours());
  // the id prefix, for the reason TaskLabelSizeSection gives (#654)
  const fieldId = React.useId();
  const option = (s: ProjectGroupStyle): React.JSX.Element => (
    <label
      key={s}
      htmlFor={`${fieldId}pg-${s}`}
      style={{
        display: 'grid',
        gridTemplateColumns: 'auto 1fr',
        gap: '2px 8px',
        alignItems: 'start',
        cursor: 'pointer',
      }}
    >
      <input
        id={`${fieldId}pg-${s}`}
        data-project-group-style-option={s}
        type="radio"
        name={`${fieldId}style`}
        checked={style === s}
        onChange={() => setProjectGroupStyle(s)}
        style={{ marginBlockStart: 2 }}
      />
      <span style={{ fontSize: 11.5 }}>{t(`projectGroupStyle.${s}`)}</span>
      <span />
      <span style={{ fontSize: 11, color: 'var(--muted)' }}>{t(`projectGroupStyle.${s}Note`)}</span>
      <span />
      <div
        // a picture of the list, not a control: nothing in it takes the keyboard
        aria-hidden
        inert
        data-project-group-style-preview={s}
        style={{
          maxInlineSize: 280,
          padding: '4px 8px 0',
          border: '1px solid var(--border)',
          borderRadius: 6,
          background: 'var(--rail-canvas)',
          pointerEvents: 'none',
        }}
      >
        <ProjectGroupHeader
          groupId={`preview-${s}`}
          name={t('projectGroupStyle.previewName')}
          color={colour}
          look={s}
          collapsed={false}
          onToggle={() => {}}
          projects={1}
          sessions={3}
          need={0}
        />
        <div
          style={{
            padding: '5px 9px',
            marginBlockEnd: 9,
            fontSize: 11,
            border: '1px solid var(--group-frame)',
            borderRadius: 8,
            background: 'var(--rail-card)',
          }}
        >
          {t('projectGroupStyle.previewProject')}
        </div>
        <ProjectGroupClose groupId={`preview-${s}`} color={colour} look={s} />
      </div>
    </label>
  );
  return (
    <SettingItem
      item="project-group-style"
      label={t('projectGroupStyle.title')}
      blurb={t('projectGroupStyle.blurb')}
    >
      <div
        data-settings-block="project-group-style"
        role="radiogroup"
        aria-label={t('projectGroupStyle.title')}
        style={{ display: 'grid', gap: 12 }}
      >
        {PROJECT_GROUP_STYLES.map(option)}
      </div>
    </SettingItem>
  );
}
