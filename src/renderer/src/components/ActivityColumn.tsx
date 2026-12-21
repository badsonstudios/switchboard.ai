// The left column around any activity view but the sessions list, which has
// been its own column since before the bar existed (E43 step 1). A view renders
// its content; the width, the edge and the landmark are here, once.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { useColumnWidth } from '../lib/use-column-width';
import { ColumnResizeEdge } from './ColumnResizeEdge';
import { ContributionBoundary } from '../extensibility/boundary';
import type { ActivityViewContext, ActivityViewContribution } from '../extensibility/contributions';

interface ViewProps {
  view: ActivityViewContribution;
  context: ActivityViewContext;
}

/** `render` is called in here, not in the host, so the boundary catches it too */
function ViewBody(props: ViewProps): React.JSX.Element {
  return <>{props.view.render(props.context)}</>;
}

/** One view, in a column unless it brings its own. */
export function ActivityViewHost(props: ViewProps): React.JSX.Element {
  const { t } = useTranslation();
  const { view } = props;
  const body = (
    <ContributionBoundary id={view.manifest.id}>
      <ViewBody {...props} />
    </ContributionBoundary>
  );
  if (view.ownsColumn) return body;
  return (
    <ActivityColumn viewId={view.id} label={t(view.titleKey)}>
      {body}
    </ActivityColumn>
  );
}

function ActivityColumn(props: {
  viewId: string;
  label: string;
  children: React.ReactNode;
}): React.JSX.Element {
  const { t } = useTranslation();
  const ref = React.useRef<HTMLElement | null>(null);
  const column = useColumnWidth(ref);
  return (
    <section
      ref={ref}
      aria-label={props.label}
      data-activity-column={props.viewId}
      style={{
        position: 'relative',
        inlineSize: column.width,
        boxSizing: 'border-box',
        flexShrink: 0,
        display: 'flex',
        flexDirection: 'column',
        minBlockSize: 0,
        background: 'var(--rail-canvas)',
        borderInlineEnd: '1px solid var(--border)',
      }}
    >
      {props.children}
      <ColumnResizeEdge column={column} title={t('activity.resize')} />
    </section>
  );
}
