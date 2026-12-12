// Settings ▸ Sessions ▸ New sessions start in (#1804): the mode a brand-new
// session begins at. The choices wear the session chip's own names and its own
// descriptions (`autonomyDescription`), so a mode reads the same here as in the
// menu under the prompt box. Full-auto is not on the list; `lib/new-session-mode`
// says why. The choice lives in that module's store (the ui blob), read and
// written by this section itself, like the group style.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { autonomyDescription, type Autonomy } from '../../lib/autonomy';
import {
  NEW_SESSION_MODE_ITEM,
  NEW_SESSION_MODES,
  setNewSessionMode,
  useNewSessionMode,
} from '../../lib/new-session-mode';
import { SettingItem } from './controls';

export function NewSessionModeSection(): React.JSX.Element {
  const { t } = useTranslation();
  const mode = useNewSessionMode();
  // the id prefix, for the reason TaskLabelSizeSection gives (#654)
  const fieldId = React.useId();
  const option = (m: Autonomy): React.JSX.Element => (
    <label
      key={m}
      htmlFor={`${fieldId}m-${m}`}
      style={{
        display: 'grid',
        gridTemplateColumns: 'auto 1fr',
        gap: '2px 8px',
        alignItems: 'start',
        cursor: 'pointer',
      }}
    >
      <input
        id={`${fieldId}m-${m}`}
        data-new-session-mode={m}
        type="radio"
        name={`${fieldId}mode`}
        checked={mode === m}
        onChange={() => setNewSessionMode(m)}
        style={{ marginBlockStart: 2 }}
      />
      <span style={{ fontSize: 11.5 }}>
        {m === 'ask' ? t('newSessionMode.default', { mode: t(`autonomy.menu.name.${m}`) }) : t(`autonomy.menu.name.${m}`)}
      </span>
      <span />
      <span style={{ fontSize: 11, color: 'var(--muted)' }}>{autonomyDescription(t, m)}</span>
    </label>
  );
  return (
    <SettingItem item={NEW_SESSION_MODE_ITEM} label={t('newSessionMode.title')} blurb={t('newSessionMode.blurb')}>
      <div
        data-settings-block={NEW_SESSION_MODE_ITEM}
        role="radiogroup"
        aria-label={t('newSessionMode.title')}
        style={{ display: 'grid', gap: 12 }}
      >
        {NEW_SESSION_MODES.map(option)}
      </div>
      <span data-new-session-mode-note style={{ fontSize: 11, color: 'var(--muted)' }}>
        {t('newSessionMode.fullAutoNote')}
      </span>
    </SettingItem>
  );
}
