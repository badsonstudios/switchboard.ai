// A number on the PM sessions page. Stored when you leave it (Enter, Tab, a
// click elsewhere, Settings closing), not on every key: "12" passes through
// "1". Main keeps a number inside its limits, so when it stored another one
// than was typed, this says which and why.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { SettingPart } from '../controls';
import { pmProblemStyle } from './PmItem';

/** A number that is a setting of its own beside another in one `PmItem`. */
export function PmNumberPart(props: React.ComponentProps<typeof PmNumber> & { part: string }): React.JSX.Element {
  const { part, ...number } = props;
  return (
    <SettingPart part={part} label={props.label} style={{ display: 'grid', gap: 6 }}>
      <PmNumber {...number} />
    </SettingPart>
  );
}

export function PmNumber(props: {
  /** the `data-settings-field` hook */
  field: string;
  label: string;
  before?: string;
  after?: string;
  value: number | undefined;
  min: number;
  max: number;
  disabled?: boolean;
  /** store it; answers the number held afterwards */
  onStore: (n: number) => Promise<number | undefined>;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { value, min, max, onStore } = props;
  const [text, setText] = React.useState('');
  /** what main set it to instead of the number typed; about THAT number only */
  const [limitedTo, setLimitedTo] = React.useState<number | null>(null);
  /** typed since the last store: an answer that comes in now must not replace it */
  const typing = React.useRef(false);
  React.useEffect(() => {
    if (value !== undefined && !typing.current) setText(String(value));
  }, [value]);

  const latest = React.useRef({ text, value, onStore });
  latest.current = { text, value, onStore };
  const commit = React.useCallback((): void => {
    const now = latest.current;
    if (!typing.current || now.value === undefined) return;
    typing.current = false;
    const typed = now.text.trim() === '' ? Number.NaN : Number(now.text);
    void now.onStore(typed).then((held) => {
      if (typing.current) return;
      // the same number held as before sends no new `value`, so say it here
      setText(String(held ?? latest.current.value));
      setLimitedTo(held !== undefined && Number.isFinite(typed) && held !== Math.round(typed) ? held : null);
    });
  }, []);
  // Settings closing fires no blur
  React.useEffect(() => {
    return commit;
  }, [commit]);

  return (
    <>
      <span style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, fontSize: 11.5 }}>
        {props.before && <span>{props.before}</span>}
        <input
          data-settings-field={props.field}
          type="number"
          aria-label={props.label}
          min={min}
          max={max}
          value={text}
          disabled={value === undefined || props.disabled}
          onChange={(e) => {
            setText(e.target.value);
            setLimitedTo(null);
            typing.current = true;
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              commit();
            }
          }}
          style={{
            inlineSize: 64,
            background: 'var(--panel2)',
            color: 'var(--text)',
            border: '1px solid var(--control-edge)',
            borderRadius: 6,
            padding: '3px 7px',
            fontFamily: 'var(--font-ui)',
            fontSize: 11.5,
          }}
        />
        <span style={{ color: 'var(--muted)' }}>{props.after ?? t('pmSettings.range', { min, max })}</span>
      </span>
      {limitedTo !== null && limitedTo === value && (
        <span role="alert" data-pm-limited={props.field} style={pmProblemStyle}>
          {t('pmSettings.limited', { min, max, now: limitedTo })}
        </span>
      )}
    </>
  );
}
