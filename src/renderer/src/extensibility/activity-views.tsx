// The activity bar's views as CONTRIBUTIONS (E43 step 1, DESIGN §5.37, §5.23).
//
// A view is an id, an icon, a label and what fills the left column. Browser (issue
// 2083) adds one here, and is absent until then: a greyed icon says "coming", and
// that epic is not decided.
import { manifestFor, type ActivityViewContribution } from './contributions';
import type { RendererRegistry } from './registry-instance';
import { safely } from './boundary';
import { ExplorerIcon, SearchIcon, SessionsIcon } from '../components/activity-icons';
import { ExplorerView } from '../components/ExplorerView';
import { SearchView } from '../components/SearchView';
import { EXPLORER_VIEW, SEARCH_VIEW, SESSIONS_VIEW } from '../lib/activity-bar';

const manifest = (id: string, displayName: string) =>
  manifestFor(id, displayName, 'activity-view.render');

/** The views, in the order the bar draws them. */
export function listActivityViews(registry: RendererRegistry): ActivityViewContribution[] {
  return [...registry.list('activity-view')].sort((a, b) => a.order - b.order);
}

/** Can this view be opened? A throw counts as "no". */
export function viewEnabled(v: ActivityViewContribution): boolean {
  return safely(v.manifest.id, 'enabled()', () => v.enabled?.() ?? true, false);
}

export const activityViews: ActivityViewContribution[] = [
  {
    manifest: manifest('activity-sessions', 'Sessions'),
    id: SESSIONS_VIEW,
    titleKey: 'activity.sessions',
    order: 10,
    commandId: 'view.rail',
    icon: () => <SessionsIcon />,
    // the rail has been a column of its own, edge and all, since before the bar
    ownsColumn: true,
    render: (ctx) => ctx.sessionsList,
  },
  {
    manifest: manifest('activity-explorer', 'Explorer'),
    id: EXPLORER_VIEW,
    titleKey: 'activity.explorer',
    order: 20,
    commandId: 'view.explorer',
    icon: () => <ExplorerIcon />,
    render: (ctx) => <ExplorerView sessions={ctx.sessions} focusedCardId={ctx.focusedCardId} />,
  },
  {
    manifest: manifest('activity-search', 'Search'),
    id: SEARCH_VIEW,
    titleKey: 'activity.search',
    order: 30,
    commandId: 'view.search',
    icon: () => <SearchIcon />,
    render: (ctx) => <SearchView sessions={ctx.sessions} focusedCardId={ctx.focusedCardId} />,
  },
];
