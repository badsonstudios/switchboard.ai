// Settings ▸ General ▸ Languages by file type (issue 2096): what "Use Python for
// all .xyz files" has remembered, to change or to remove. A type is ADDED from a
// file, in the language list under its text, where the result can be seen.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { LANGUAGE_CHOICES } from '../../lib/editor-language';
import { fileTypeOfKey, setFileLanguage, useFileLanguages } from '../../lib/language-memory';
import { SettingItem, SettingsButton } from './controls';

export function FileLanguagesSection(): React.JSX.Element {
  const { t } = useTranslation();
  const list = React.useRef<HTMLDivElement | null>(null);
  const types = [...useFileLanguages()]
    .map(([key, language]) => ({ key, language, label: fileTypeOfKey(key)?.label ?? key }))
    .sort((a, b) => a.label.localeCompare(b.label));
  return (
    <SettingItem item="file-languages" label={t('fileLanguages.title')} blurb={t('fileLanguages.blurb')}>
      <div
        ref={list}
        // where the keyboard goes when the last row, and its button, are removed
        tabIndex={-1}
        role="list"
        aria-label={t('fileLanguages.title')}
        style={{ display: 'grid', gap: 4, outline: 'none' }}
      >
        {types.map(({ key, language, label }, i) => (
          <div
            key={key}
            role="listitem"
            data-file-language={key}
            style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 11.5 }}
          >
            <span
              title={label}
              style={{
                inlineSize: 140,
                fontFamily: 'var(--font-mono)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {label}
            </span>
            <select
              aria-label={t('fileLanguages.languageFor', { type: label })}
              value={language}
              onChange={(e) => setFileLanguage(key, e.currentTarget.value)}
              style={{ fontSize: 12, inlineSize: 180 }}
            >
              {LANGUAGE_CHOICES.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.name || t('document.status.plainText')}
                </option>
              ))}
            </select>
            <SettingsButton
              label={t('fileLanguages.removeFor', { type: label })}
              onClick={() => {
                const rows = list.current?.querySelectorAll<HTMLElement>('[data-file-language]');
                const next = rows?.[i + 1] ?? rows?.[i - 1];
                (next?.querySelector('button') ?? list.current)?.focus();
                setFileLanguage(key, null);
              }}
            >
              {t('fileLanguages.remove')}
            </SettingsButton>
          </div>
        ))}
        {types.length === 0 ? (
          <span role="listitem" style={{ fontSize: 11, color: 'var(--muted)' }}>
            {t('fileLanguages.empty')}
          </span>
        ) : null}
      </div>
    </SettingItem>
  );
}
