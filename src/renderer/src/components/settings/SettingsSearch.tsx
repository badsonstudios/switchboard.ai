// The search box at the top of Settings, and what it found (issue 2191).
//
// IT IS WRAPPED ROUND THE TABS AND THE TAB'S CONTENT, and both come in as
// elements the window made. So a letter typed here draws this again and not
// every setting in the window.
//
// THE RESULTS LIE OVER THE CONTENT. What is under them keeps its size and its
// place, out of sight and out of reach (`visibility` and `inert`, not
// `hidden`): a section keeps what was typed in it, and clearing the box shows
// the tab scrolled to where it was with nothing to put back.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { findSettings, type PlacedSetting, type SettingsIndex } from '../../lib/settings-index';
import { swallowUntilReleased } from '../../lib/held-key';
import { srOnly } from '../sr-only';

const NOTHING: readonly PlacedSetting[] = [];
const nothing = (): readonly PlacedSetting[] => NOTHING;

export interface SettingsSearchHandle {
  /** Empties the box; false when it was empty already. */
  clear(): boolean;
  /** The keyboard to the box, with what is in it selected. */
  focus(): void;
}

export function SettingsSearch(props: {
  ref: React.Ref<SettingsSearchHandle>;
  index: SettingsIndex;
  title: string;
  tabs: React.ReactNode;
  /** the tab showing */
  children: React.ReactNode;
  onGo: (setting: PlacedSetting) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { index } = props;
  const [query, setQuery] = React.useState('');
  /** the result the arrows are on; null is the first one */
  const [active, setActive] = React.useState<string | null>(null);
  const box = React.useRef<HTMLInputElement | null>(null);
  const row = React.useRef<HTMLDivElement | null>(null);
  const id = React.useId();
  const searching = query.trim() !== '';
  const settings = React.useSyncExternalStore(index.subscribe, searching ? index.list : nothing);
  const hits = React.useMemo(
    () =>
      findSettings(query, settings, {
        words: (name) => t(`settingsSearch.words.${name}`, { defaultValue: '' }),
        first: (name) => t(`settingsSearch.first.${name}`, { defaultValue: '' }),
        tab: (section) => t(`settings.section.${section}`),
      }),
    [query, settings, t]
  );
  const at = Math.max(0, hits.findIndex((h) => h.name === active));

  const clear = (): void => {
    setQuery('');
    setActive(null);
  };
  React.useImperativeHandle(props.ref, () => ({
    clear: () => {
      if (query === '') return false;
      clear();
      return true;
    },
    focus: () => {
      box.current?.focus();
      box.current?.select();
    },
  }));
  React.useLayoutEffect(() => {
    row.current?.scrollIntoView({ block: 'nearest' });
  }, [active, query]);

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (hits.length === 0 || e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown') setActive(hits[(at + 1) % hits.length].name);
    else if (e.key === 'ArrowUp') setActive(hits[(at - 1 + hits.length) % hits.length].name);
    else if (e.key === 'Enter') {
      // the keyboard is about to be on a control that Enter presses
      swallowUntilReleased('Enter', e.currentTarget.ownerDocument.defaultView!);
      props.onGo(hits[at]);
    } else return;
    e.preventDefault();
  };
  const placeOf = (s: PlacedSetting): string => {
    const tab = t(`settings.section.${s.section}`);
    return s.whole ? t('settingsSearch.place', { tab, setting: s.whole.title }) : tab;
  };

  return (
    <>
      <div style={{ flexShrink: 0, borderBlockEnd: '1px solid var(--border)', background: 'var(--panel2)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 16px 4px' }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>{props.title}</span>
          <div role="search" className="settings-search">
            <input
              ref={box}
              className="search-box"
              data-settings-search
              type="text"
              role="combobox"
              aria-label={t('settingsSearch.label')}
              aria-keyshortcuts="Control+F Meta+F"
              aria-autocomplete="list"
              aria-expanded={searching}
              aria-controls={`${id}found`}
              aria-activedescendant={hits[at] ? `${id}-${hits[at].name}` : undefined}
              placeholder={t('settingsSearch.label')}
              spellCheck={false}
              autoComplete="off"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(null); // a new question starts at its best answer
              }}
              onKeyDown={onKeyDown}
            />
            {query !== '' && (
              <button
                type="button"
                data-settings-search-clear
                className="settings-search-clear"
                aria-label={t('settingsSearch.clear')}
                title={t('settingsSearch.clear')}
                onClick={() => {
                  // the button is about to go: the keyboard first
                  box.current?.focus();
                  clear();
                }}
              >
                {t('settingsSearch.clearIcon')}
              </button>
            )}
          </div>
          {/* always there, so that a change of its words is read out */}
          <span role="status" data-settings-found style={srOnly}>
            {searching ? t('settingsSearch.found', { count: hits.length }) : ''}
          </span>
        </div>
        {props.tabs}
      </div>
      <div style={{ flex: '1 1 auto', minBlockSize: 0, position: 'relative', display: 'flex', flexDirection: 'column' }}>
        <div
          inert={searching}
          style={{ flex: '1 1 auto', minBlockSize: 0, display: 'flex', flexDirection: 'column', visibility: searching ? 'hidden' : undefined }}
        >
          {props.children}
        </div>
        {/* not a stop for Tab, which a box that scrolls is unless it says so:
            the arrows in the search box scroll it */}
        <div className="settings-found" tabIndex={-1} hidden={!searching}>
          {searching && hits.length === 0 && (
            <p data-settings-none className="settings-found-none">
              {t('settingsSearch.none', { query: query.trim() })}
            </p>
          )}
          <div id={`${id}found`} role="listbox" aria-label={t('settingsSearch.results')}>
            {hits.map((h, i) => (
              <div
                key={h.name}
                ref={i === at ? row : undefined}
                id={`${id}-${h.name}`}
                role="option"
                aria-selected={i === at}
                aria-labelledby={`${id}-${h.name}-t ${id}-${h.name}-p`}
                aria-describedby={`${id}-${h.name}-a`}
                data-settings-result={h.name}
                className="settings-found-row"
                // the keyboard stays in the box
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => setActive(h.name)}
                onClick={() => props.onGo(h)}
              >
                <span id={`${id}-${h.name}-t`} className="settings-found-title">{h.title}</span>
                <span id={`${id}-${h.name}-p`} className="settings-found-place">{placeOf(h)}</span>
                <span id={`${id}-${h.name}-a`} className="settings-found-about">{h.about}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
