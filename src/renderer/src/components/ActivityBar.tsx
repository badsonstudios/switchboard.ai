// The activity bar (E43 step 1, DESIGN §5.37): the thin strip at the window's
// far left that switches the left column. It draws whatever is registered at
// the `activity-view` point and knows no view by name, so Search and Browser
// arrive as contributions and this file is not edited.
//
// PLAIN TOGGLE BUTTONS IN A NAMED GROUP, like the title bar's left / top
// switch: more than one can be lit (the sessions strip across the top and the
// Explorer down the left), and none can. Not a `<nav>`: the sessions rail is
// that landmark. Each is its own tab stop, and a greyed one is `aria-disabled`
// rather than `disabled`, so it can still be reached and say why (§5.32).
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { ActivityViewContribution } from '../extensibility/contributions';
import { ContributionBoundary } from '../extensibility/boundary';
import { viewEnabled } from '../extensibility/activity-views';
import type { ActivityViewId } from '../lib/activity-bar';

export const ACTIVITY_BAR_WIDTH = 44;

export function ActivityBar(props: {
  views: readonly ActivityViewContribution[];
  isShown: (id: ActivityViewId) => boolean;
  onToggle: (id: ActivityViewId) => void;
  /** a command's chord, spelled for this platform, or '' */
  bindingFor: (commandId: string) => string;
}): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <div
      role="group"
      aria-label={t('activity.label')}
      data-testid="activity-bar"
      data-select="none"
      style={{
        inlineSize: ACTIVITY_BAR_WIDTH,
        boxSizing: 'border-box',
        flexShrink: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        paddingBlock: 6,
        minBlockSize: 0,
        overflow: 'hidden auto',
        background: 'var(--panel)',
        borderInlineEnd: '1px solid var(--border)',
      }}
    >
      {props.views.map((v) => {
        const on = viewEnabled(v);
        const lit = on && props.isShown(v.id);
        const name = t(v.titleKey);
        const chord = on && v.commandId ? props.bindingFor(v.commandId) : '';
        const title = !on
          ? t(v.disabledTitleKey ?? 'activity.notYet', { name })
          : chord
            ? t('activity.withBinding', { name, binding: chord })
            : name;
        return (
          <button
            key={v.id}
            type="button"
            className="activity-btn"
            data-activity-view={v.id}
            aria-label={name}
            aria-pressed={lit}
            aria-disabled={!on || undefined}
            title={title}
            onClick={() => {
              if (on) props.onToggle(v.id); // aria-disabled is a claim; this is the fact
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              blockSize: 38,
              padding: 0,
              border: 'none',
              borderInlineStart: `2px solid ${lit ? 'var(--status-working)' : 'transparent'}`,
              // balances the edge above, so the icon sits in the middle
              borderInlineEnd: '2px solid transparent',
              background: 'transparent',
              color: !on ? 'var(--faint)' : lit ? 'var(--text)' : 'var(--muted)',
              cursor: on ? 'pointer' : 'default',
            }}
          >
            <ContributionBoundary id={v.manifest.id}>{v.icon()}</ContributionBoundary>
          </button>
        );
      })}
    </div>
  );
}
