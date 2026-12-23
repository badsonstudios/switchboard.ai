// What every editor of a text that lives in a file shares (issues 2143, 2145):
// the box it is typed in, and the question to ask when the file was changed
// outside the app while there were unsaved changes here.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { SettingsButton } from '../controls';

export const longTextStyle: React.CSSProperties = {
  background: 'var(--panel2)',
  color: 'var(--text)',
  border: '1px solid var(--control-edge)',
  borderRadius: 4,
  padding: '6px 8px',
  fontSize: 12,
  lineHeight: 1.45,
  fontFamily: 'var(--font-mono)',
  resize: 'vertical',
  minInlineSize: 0,
};

export function FileClash(props: { keepDisabled: boolean; useDisabled: boolean; onKeep: () => void; onUse: () => void }): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <div
      role="alert"
      data-pm-text-clash
      style={{ display: 'grid', gap: 6, border: '1px solid var(--status-crashed-ink)', borderRadius: 6, padding: '8px 10px' }}
    >
      <span style={{ fontSize: 11.5 }}>{t('pmSettings.text.clash')}</span>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <SettingsButton disabled={props.keepDisabled} onClick={props.onKeep}>
          {t('pmSettings.text.keepMine')}
        </SettingsButton>
        <SettingsButton disabled={props.useDisabled} onClick={props.onUse}>
          {t('pmSettings.text.useFile')}
        </SettingsButton>
      </div>
    </div>
  );
}
