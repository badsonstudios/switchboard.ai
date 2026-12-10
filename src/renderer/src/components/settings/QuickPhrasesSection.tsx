// Settings ▸ Sessions ▸ Quick phrases (#1712): the list the phrases button
// under the prompt box sends from. Add, edit, delete, move up and down, and
// put the suggested six back.
//
// WRITES THROUGH like every other setting here, with one difference worth
// knowing: an edited row is stored when you leave it (Enter, Tab, a click
// elsewhere, or the window closing), not on every keystroke. Storing as you
// type would trim the space you just typed, and passing through the words of
// another row would drop one of the two as a repeat.
//
// "Edit phrases…" in the button's menu opens the window scrolled to this item
// (`data-settings-item="quick-phrases"`, see `SettingsDialog`'s `item`).
import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  DEFAULT_QUICK_PHRASES,
  MAX_PHRASES,
  MAX_PHRASE_CHARS,
  QUICK_PHRASES_ITEM,
  addPhrase,
  carryRowIds,
  cleanPhrase,
  getQuickPhrases,
  movePhrase,
  removePhrase,
  replacePhrase,
  restoreDefaultQuickPhrases,
  setQuickPhrases,
  useQuickPhrases,
} from '../../lib/quick-phrases';
import { SettingItem, SettingsButton } from './controls';


const smallButton: React.CSSProperties = {
  background: 'var(--chip)',
  color: 'var(--text)',
  border: '1px solid var(--border)',
  borderRadius: 'var(--radius-chip)',
  padding: '2px 7px',
  fontFamily: 'var(--font-ui)',
  fontSize: 11,
  cursor: 'pointer',
};

/**
 * An arrow at the end of the list, which has nowhere to go. Greyed by its ink,
 * not by fading the box: a fade is a contrast cut (`opacity-dims.test.ts`).
 */
const deadButton: React.CSSProperties = {
  ...smallButton,
  color: 'var(--muted)',
  cursor: 'default',
};

const field: React.CSSProperties = {
  flex: '1 1 auto',
  minInlineSize: 0,
  background: 'var(--panel2)',
  color: 'var(--text)',
  border: '1px solid var(--control-edge)',
  borderRadius: 6,
  padding: '3px 7px',
  fontFamily: 'var(--font-ui)',
  fontSize: 11.5,
};

export function QuickPhrasesSection(): React.JSX.Element {
  const { t } = useTranslation();
  const phrases = useQuickPhrases();
  const [adding, setAdding] = React.useState('');
  const fresh = cleanPhrase(adding);
  const canAdd = fresh !== '' && !phrases.includes(fresh) && phrases.length < MAX_PHRASES;
  const isDefault =
    phrases.length === DEFAULT_QUICK_PHRASES.length &&
    phrases.every((p, i) => p === DEFAULT_QUICK_PHRASES[i]);
  const add = (): void => {
    if (!canAdd) return;
    focusNext.current = { kind: 'new' };
    setQuickPhrases(addPhrase(getQuickPhrases(), adding));
    setAdding('');
  };
  // EACH ROW KEEPS ITS OWN KEY through a move, a delete above it or an edit
  // (`carryRowIds`). Keyed by position, the delete button you pressed could
  // belong to the NEXT phrase by the time the click landed: pressing it takes
  // the focus out of a row you had just emptied, that blur deletes the row,
  // and the click then arrived on the same button, now the next row's.
  // Worked out during render, from the list alone, so a second render of the
  // same list (StrictMode) gives the same keys.
  const rowIds = React.useRef<{ list: readonly string[]; ids: number[]; next: number }>({
    list: [],
    ids: [],
    next: 0,
  });
  if (rowIds.current.list !== phrases) {
    const carried = carryRowIds(rowIds.current.list, rowIds.current.ids, phrases, rowIds.current.next);
    rowIds.current = { list: phrases, ...carried };
  }
  const ids = rowIds.current.ids;
  // WHERE THE KEYBOARD GOES after a button here changes the list. Each of
  // them can take away the very control that was pressed (a deleted row's
  // button, Add and Restore greying themselves), and focus left on nothing
  // falls out of the window, where Escape no longer closes it.
  //  - a move: the phrase that moved, so pressing again moves it again;
  //  - a delete: the delete button of the row that took its place;
  //  - Add: the box, for the next one; Restore defaults: the first phrase.
  const listEl = React.useRef<HTMLDivElement | null>(null);
  const newBoxEl = React.useRef<HTMLInputElement | null>(null);
  type FocusNext =
    | { kind: 'move'; id: number; which: 'up' | 'down' }
    | { kind: 'delete'; index: number }
    | { kind: 'first' }
    | { kind: 'new' };
  const focusNext = React.useRef<FocusNext | null>(null);
  React.useLayoutEffect(() => {
    const want = focusNext.current;
    if (!want) return;
    focusNext.current = null;
    const rows = Array.from(listEl.current?.querySelectorAll<HTMLElement>('[data-quick-phrase-key]') ?? []);
    if (want.kind === 'move') {
      const row = listEl.current?.querySelector(`[data-quick-phrase-key="${want.id}"]`);
      const first = row?.querySelector<HTMLButtonElement>(`[data-quick-phrase-${want.which}]`);
      const other = row?.querySelector<HTMLButtonElement>(
        `[data-quick-phrase-${want.which === 'up' ? 'down' : 'up'}]`
      );
      // at an end now, its arrow is greyed: the other one is where to be
      (first && !first.disabled ? first : other)?.focus();
      return;
    }
    if (want.kind === 'delete' && rows.length > 0) {
      rows[Math.min(want.index, rows.length - 1)].querySelector<HTMLElement>('[data-quick-phrase-delete]')?.focus();
      return;
    }
    if (want.kind === 'first' && rows.length > 0) {
      rows[0].querySelector<HTMLElement>('[data-quick-phrase-input]')?.focus();
      return;
    }
    newBoxEl.current?.focus();
  });
  const move = (index: number, by: -1 | 1): void => {
    const id = ids[index];
    if (id === undefined) return;
    focusNext.current = { kind: 'move', id, which: by < 0 ? 'up' : 'down' };
    setQuickPhrases(movePhrase(getQuickPhrases(), index, by));
  };
  const remove = (index: number): void => {
    focusNext.current = { kind: 'delete', index };
    setQuickPhrases(removePhrase(getQuickPhrases(), index));
  };
  const restore = (): void => {
    focusNext.current = { kind: 'first' };
    restoreDefaultQuickPhrases();
  };
  return (
    <SettingItem
      item={QUICK_PHRASES_ITEM}
      label={t('quickPhrases.setting')}
      blurb={t('quickPhrases.settingBlurb')}
    >
      {phrases.length === 0 && (
        <span data-quick-phrases-empty style={{ fontSize: 11, color: 'var(--muted)' }}>
          {t('quickPhrases.emptyList')}
        </span>
      )}
      <div ref={listEl} data-quick-phrases-list role="list" style={{ display: 'grid', gap: 4 }}>
        {phrases.map((p, i) => (
          <PhraseRow
            key={ids[i]}
            rowKey={ids[i]}
            index={i}
            value={p}
            count={phrases.length}
            onMove={move}
            onRemove={remove}
          />
        ))}
      </div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <input
          ref={newBoxEl}
          data-quick-phrases-new
          type="text"
          value={adding}
          maxLength={MAX_PHRASE_CHARS}
          placeholder={t('quickPhrases.addPlaceholder')}
          aria-label={t('quickPhrases.addLabel')}
          onChange={(e) => setAdding(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
          style={field}
        />
        <SettingsButton onClick={add} disabled={!canAdd}>
          {t('quickPhrases.add')}
        </SettingsButton>
      </div>
      <div>
        <SettingsButton onClick={restore} disabled={isDefault}>
          {t('quickPhrases.restore')}
        </SettingsButton>
      </div>
    </SettingItem>
  );
}

/** One phrase: its words, editable, and the three things you can do to it. */
function PhraseRow(props: {
  rowKey: number;
  index: number;
  value: string;
  count: number;
  onMove: (index: number, by: -1 | 1) => void;
  onRemove: (index: number) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { rowKey, index, value, count, onMove, onRemove } = props;
  const [text, setText] = React.useState(value);
  // a change from OUTSIDE this row (a move, a delete above it, Restore
  // defaults, or this row's own commit coming back cleaned) is what it shows
  React.useEffect(() => {
    setText(value);
  }, [value]);

  // what to store if the row is left without an Enter or a blur, which is
  // the window closing: React fires no blur on an unmount
  const latest = React.useRef({ text, value, index });
  latest.current = { text, value, index };
  const commit = React.useCallback((): void => {
    const now = latest.current;
    if (cleanPhrase(now.text) === now.value) {
      // nothing to store, but show it as it is kept: a row that only gained
      // spaces must not keep showing them
      if (now.text !== now.value) setText(now.value);
      return;
    }
    setQuickPhrases(replacePhrase(getQuickPhrases(), now.index, now.text));
    // STORED, so not stored again. An emptied row is deleted by that line and
    // unmounts without another render; its unmount must not commit the same
    // edit a second time, onto whichever phrase is at this index now.
    latest.current = { ...now, value: cleanPhrase(now.text) };
  }, []);
  React.useEffect(() => {
    return commit;
  }, [commit]);

  const label = t('quickPhrases.rowLabel', { n: index + 1 });
  return (
    <div role="listitem" data-quick-phrase-row={index} data-quick-phrase-key={rowKey} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
      <input
        data-quick-phrase-input
        type="text"
        value={text}
        maxLength={MAX_PHRASE_CHARS}
        aria-label={label}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          }
        }}
        style={field}
      />
      <button
        type="button"
        data-quick-phrase-up
        disabled={index === 0}
        aria-label={t('quickPhrases.moveUp', { phrase: value })}
        title={t('quickPhrases.moveUp', { phrase: value })}
        onClick={() => onMove(index, -1)}
        style={index === 0 ? deadButton : smallButton}
      >
        {t('quickPhrases.upIcon')}
      </button>
      <button
        type="button"
        data-quick-phrase-down
        disabled={index === count - 1}
        aria-label={t('quickPhrases.moveDown', { phrase: value })}
        title={t('quickPhrases.moveDown', { phrase: value })}
        onClick={() => onMove(index, 1)}
        style={index === count - 1 ? deadButton : smallButton}
      >
        {t('quickPhrases.downIcon')}
      </button>
      <button
        type="button"
        data-quick-phrase-delete
        aria-label={t('quickPhrases.delete', { phrase: value })}
        title={t('quickPhrases.delete', { phrase: value })}
        onClick={() => onRemove(index)}
        style={smallButton}
      >
        {t('quickPhrases.deleteIcon')}
      </button>
    </div>
  );
}
