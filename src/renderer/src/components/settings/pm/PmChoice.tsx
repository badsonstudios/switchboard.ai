// A radio group on the PM sessions page: a short list of choices, each with a
// sentence of its own where its name does not say enough.
import React from 'react';
import { useWanted } from '../../../lib/use-wanted';

export function PmChoice<T extends string>(props: {
  /** the `data-pm-choice` hook; each option carries `data-pm-option` */
  field: string;
  label: string;
  options: ReadonlyArray<{ value: T; name: string; note?: string }>;
  value: T | undefined;
  /** store it; resolves once main has answered */
  onPick: (value: T) => Promise<unknown>;
}): React.JSX.Element {
  // an id prefix, for the reason TaskLabelSizeSection gives (#654)
  const fieldId = React.useId();
  const [shown, pick] = useWanted(props.value);
  return (
    <div data-pm-choice={props.field} role="radiogroup" aria-label={props.label} style={{ display: 'grid', gap: 8 }}>
      {props.options.map((o) => (
        <label
          key={o.value}
          htmlFor={`${fieldId}-${o.value}`}
          style={{
            display: 'grid',
            gridTemplateColumns: 'auto 1fr',
            gap: '2px 8px',
            alignItems: 'start',
            cursor: props.value === undefined ? 'default' : 'pointer',
          }}
        >
          <input
            id={`${fieldId}-${o.value}`}
            data-pm-option={o.value}
            type="radio"
            name={fieldId}
            checked={shown === o.value}
            disabled={props.value === undefined}
            onChange={() => pick(o.value, props.onPick(o.value))}
            style={{ marginBlockStart: 2 }}
          />
          <span style={{ fontSize: 11.5 }}>{o.name}</span>
          {o.note && (
            <>
              <span />
              <span style={{ fontSize: 11, color: 'var(--muted)' }}>{o.note}</span>
            </>
          )}
        </label>
      ))}
    </div>
  );
}
