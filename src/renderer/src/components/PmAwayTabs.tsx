// The card of a project's PM while its session is not running (issue 2255): the
// board belongs to the project, so it stays one click away. Two tabs only,
// because the others show a session that is not there: what the card says about
// its session (the first message, Resume, why it did not start), and the board.
//
// A card whose session ran and ended has its own full strip still, and needs
// none of this (`SessionGrid`).
import React from 'react';
import { useTranslation } from 'react-i18next';
import { DEFAULT_PANEL_ID, type PmAway } from '../extensibility/contributions';
import { PmBoard } from './PmBoard';

export const BOARD_PANEL_ID = 'pm-board';

export function PmAwayTabs(props: {
  cardId: string;
  title: string;
  /** the card's view, as it is saved: anything but the board is the session */
  view: string;
  onView: (view: string) => void;
  /** the card's own strip's keys and look: this is the same strip with less in it */
  onKeys: (e: React.KeyboardEvent<HTMLDivElement>) => void;
  tabStyle: (selected: boolean) => React.CSSProperties;
  visible: boolean;
  colorScheme?: 'light' | 'dark';
  away: PmAway;
  /** what the card says of its session */
  children: React.ReactNode;
}): React.JSX.Element {
  const { t } = useTranslation();
  const ids = React.useId();
  const onBoard = props.view === BOARD_PANEL_ID;
  const tabs = [
    { id: DEFAULT_PANEL_ID, label: t('grid.viewSession'), on: !onBoard },
    { id: BOARD_PANEL_ID, label: t('pmBoard.tab'), on: onBoard },
  ];
  return (
    <>
      <div className="pm-away-tabs">
        <div role="tablist" data-testid="view-tabs" aria-label={t('grid.viewTabs')} onKeyDown={props.onKeys}>
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`${ids}-${tab.id}`}
              data-vtab={tab.id}
              aria-selected={tab.on}
              aria-controls={tab.on || tab.id === DEFAULT_PANEL_ID ? `${ids}-${tab.id}-panel` : undefined}
              tabIndex={tab.on ? 0 : -1}
              style={props.tabStyle(tab.on)}
              onClick={() => props.onView(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>
      {/* it stays while the board is up: a first message can be on its way out of it */}
      <div
        className="pm-away-view"
        role="tabpanel"
        id={`${ids}-${DEFAULT_PANEL_ID}-panel`}
        aria-labelledby={`${ids}-${DEFAULT_PANEL_ID}`}
        hidden={onBoard}
      >
        {props.children}
      </div>
      {onBoard && (
        <div className="pm-away-view" role="tabpanel" id={`${ids}-${BOARD_PANEL_ID}-panel`} aria-labelledby={`${ids}-${BOARD_PANEL_ID}`}>
          <PmBoard cardId={props.cardId} title={props.title} visible={props.visible} colorScheme={props.colorScheme} away={props.away} />
        </div>
      )}
    </>
  );
}
