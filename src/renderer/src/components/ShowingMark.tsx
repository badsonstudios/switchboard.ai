// The one quiet marker that says whose sessions are ON SCREEN (issue 2252,
// DESIGN §5.40 part I): each project has a workspace of its own, and only one
// of them is showing.
//
// It stands on the showing project's heading, and not on the rows under it, which
// are plainly that project's: its PMs, their work, and the user's own sessions in
// it (issue 2354). And on every plain session of the showing workspace, which is
// listed by itself. A session under another one has it only when the one above it
// is in a workspace that is not showing.
//
// With no projects there is one workspace and nothing to tell apart: no marker.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { sessionStore } from '../store/session-store';

const subscribe = (cb: () => void): (() => void) => sessionStore.subscribe(cb);

export interface ShowingOf {
  /** the project (or projects) this stands for */
  projects?: readonly string[];
  /** the sessions it stands for, where they are listed outside their project */
  cards?: readonly string[];
}

export function isShowing({ projects = [], cards = [] }: ShowingOf): boolean {
  const s = sessionStore.getState();
  if (s.projects.length === 0) return false;
  return (
    projects.includes(s.showing) ||
    cards.some((id) => {
      if (sessionStore.workspaceOf(id) !== s.showing) return false;
      const above = sessionStore.getRailOrder().parentOf.get(id);
      if (above !== undefined) return sessionStore.workspaceOf(above) !== s.showing;
      return !s.projects.some((p) => p.id === s.showing);
    })
  );
}

export function ShowingMark(props: ShowingOf): React.JSX.Element | null {
  const { t } = useTranslation();
  const showing = React.useSyncExternalStore(subscribe, () => isShowing(props));
  if (!showing) return null;
  const label = t('rail.showing');
  return (
    <span role="img" aria-label={label} title={label} data-showing-mark style={{ display: 'inline-flex', flexShrink: 0 }}>
      <svg aria-hidden width="11" height="10" viewBox="0 0 11 10" fill="none" stroke="var(--muted)" strokeWidth="1.2">
        <path d="M1 1h9v6H1zM3.5 9.2h4M3 3h2.2v2H3z" />
      </svg>
    </span>
  );
}
