// The line a skill's author pastes into the skill, so that a worker session
// running it moves its item on the board (issue 2146). It sits under the stage
// templates and names the stages of whichever one is picked.
//
// The words of the line are `stageSnippet`'s, which the manual quotes too. They
// are for the AI, so they stay in English and keep the tool's full name.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { stageSnippet, stagesToReport, type StageTemplate } from '../../../../../shared/pm';
import { SettingPart, SettingsButton } from '../controls';
import { pmNoteStyle, pmProblemStyle } from './PmItem';

const pick: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, minInlineSize: 0 };
const select: React.CSSProperties = { fontSize: 12, minInlineSize: 0, maxInlineSize: '100%' };

export function StageSnippet(props: { templates: readonly StageTemplate[] }): React.JSX.Element | null {
  const { t } = useTranslation();
  const [templateId, setTemplateId] = React.useState('');
  /** '' = one line for every stage */
  const [at, setAt] = React.useState('');
  /** the text the last press of Copy was about, and how that went */
  const [copy, setCopy] = React.useState<{ text: string; ok: boolean } | null>(null);
  const titleId = React.useId();
  // one that was deleted, or renamed, falls back to what is there
  const template = props.templates.find((x) => x.id === templateId) ?? props.templates[0];
  if (!template) return null;
  const stages = stagesToReport(template.stages);
  const stage = stages.find((s) => s === at);
  const text = stageSnippet(template.stages, stage);
  const leftOut = template.stages.filter((s) => !stages.includes(s));
  const said = copy?.text === text ? copy : null;

  const onCopy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      setCopy({ text, ok: true });
    } catch {
      setCopy({ text, ok: false });
    }
  };
  return (
    <SettingPart
      part="pm-snippet"
      label={t('pmSettings.snippet.title')}
      about={t('pmSettings.snippet.blurb')}
      role="group"
      aria-labelledby={titleId}
      data-pm-snippet
      style={{ display: 'grid', gap: 6 }}
    >
      <span id={titleId} data-select="none" style={{ fontSize: 11.5, fontWeight: 600 }}>
        {t('pmSettings.snippet.title')}
      </span>
      <span style={pmNoteStyle}>{t('pmSettings.snippet.blurb')}</span>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 18px' }}>
        <label style={pick}>
          <span>{t('pmSettings.snippet.template')}</span>
          <select data-pm-snippet-template value={template.id} onChange={(e) => setTemplateId(e.currentTarget.value)} style={select}>
            {props.templates.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
        <label style={pick}>
          <span>{t('pmSettings.snippet.where')}</span>
          <select data-pm-snippet-at value={stage ?? ''} onChange={(e) => setAt(e.currentTarget.value)} style={select}>
            <option value="">{t('pmSettings.snippet.once')}</option>
            {stages.map((s) => (
              <option key={s} value={s}>
                {t('pmSettings.snippet.at', { stage: s })}
              </option>
            ))}
          </select>
        </label>
      </div>
      <code
        data-pm-snippet-text
        style={{
          fontFamily: 'var(--font-mono)',
          fontSize: 11,
          lineHeight: 1.5,
          padding: '6px 8px',
          borderRadius: 6,
          background: 'var(--panel2)',
          border: '1px solid var(--border)',
          overflowWrap: 'anywhere',
          userSelect: 'text',
        }}
      >
        {text}
      </code>
      {leftOut.length > 0 && (
        <span data-pm-snippet-left-out style={pmNoteStyle}>
          {t('pmSettings.snippet.leftOut', { stages: leftOut.join(', ') })}
        </span>
      )}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <SettingsButton label={t('pmSettings.snippet.copyLabel')} onClick={() => void onCopy()}>
          {t('pmSettings.snippet.copy')}
        </SettingsButton>
        <span
          role="status"
          data-pm-snippet-said={said ? (said.ok ? 'copied' : 'failed') : undefined}
          style={said?.ok === false ? pmProblemStyle : pmNoteStyle}
        >
          {said ? t(said.ok ? 'pmSettings.snippet.copied' : 'pmSettings.snippet.copyFailed') : ''}
        </span>
      </div>
    </SettingPart>
  );
}
