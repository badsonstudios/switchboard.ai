// The phrases button's menu (#1712): pick a saved phrase and it is sent.
//
// THE SAME MENU AS ITS NEIGHBOURS in the composer's row (`AutonomyMenu`,
// `ModelQuickMenu`): a click-away layer, a `position: fixed` box placed by
// `placeMenu` against the button's box, a `role="menu"`, the
// `.model-menu-item` row look, arrows / Home / End to move, Enter to pick,
// Escape and Tab to close. Its rows do one thing each, and nothing about them
// is asynchronous from here: the composer sends and the menu has already shut.
//
// THE ROWS: the saved phrases in the user's order, then a line, then "Edit
// phrases…". An empty list leaves only "Edit phrases…". Room is left between
// the phrases and that last row for another group of rows (issue 1722 is
// about one), which would go in as its own `role="group"`.
//
// A POPOUT IS A SECOND DOCUMENT. Nothing here is portalled: the menu renders in
// the composer's own subtree, so a popped-out card's menu is in the popout's
// document, and every measurement and focus read goes through the box's
// `ownerDocument` rather than the global `document`/`window`.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { MENU_EDGE_MARGIN, placeMenu, type MenuPlacement } from '../lib/menu-placement';
import { directionOf } from '../lib/writing-direction';

export interface QuickPhrasesMenuProps {
  /** the id the button's `aria-controls` points at */
  id?: string;
  /** the button's box, physical client coordinates (`getBoundingClientRect()`) */
  anchor: { x: number; y: number; width: number; height: number };
  /** the saved phrases, in the user's order */
  phrases: readonly string[];
  /** send this phrase; the composer owns how, and shuts the menu */
  onPick: (phrase: string) => void;
  /** open Settings on the list; the composer shuts the menu */
  onEdit: () => void;
  /** close, and give the button its focus back; the composer owns both */
  onClose: () => void;
}

export const QUICK_PHRASES_MENU_TESTID = 'quick-phrases-menu';

export function QuickPhrasesMenu(props: QuickPhrasesMenuProps): React.JSX.Element {
  const { t } = useTranslation();
  const { anchor, phrases, onPick, onEdit, onClose } = props;
  const menu = React.useRef<HTMLDivElement | null>(null);
  const [place, setPlace] = React.useState<MenuPlacement | null>(null);

  // WHERE IT GOES: AutonomyMenu's measurement. The button sits at the bottom of
  // the card, so this nearly always opens UPWARD from it; `placeMenu` keeps it
  // inside the window either way.
  React.useLayoutEffect(() => {
    const el = menu.current;
    if (!el) return;
    const direction = directionOf(el);
    const root = el.ownerDocument.documentElement;
    const size = { width: el.offsetWidth, height: el.offsetHeight };
    const x = direction === 'rtl' ? anchor.x + anchor.width : anchor.x;
    const below = anchor.y + anchor.height;
    const roomBelow = below + size.height <= root.clientHeight - MENU_EDGE_MARGIN;
    setPlace(
      placeMenu(
        { x, y: roomBelow ? below : anchor.y },
        size,
        { width: root.clientWidth, height: root.clientHeight },
        { direction }
      )
    );
  }, [anchor, phrases]);

  // The keyboard goes to the first row once the menu is placed. Once: a
  // re-measure must not yank it back while the user is arrowing.
  const focused = React.useRef(false);
  React.useLayoutEffect(() => {
    if (!place || focused.current) return;
    const box = menu.current;
    if (!box) return;
    focused.current = true;
    (box.querySelector<HTMLElement>('[role="menuitem"]') ?? box).focus();
  }, [place]);

  // A menu placed once against a window that then resizes is in the wrong
  // place; the popout's window is the one that resizes, hence `defaultView`.
  React.useEffect(() => {
    const view = menu.current?.ownerDocument.defaultView;
    if (!view) return;
    const go = (): void => onClose();
    view.addEventListener('resize', go);
    return () => view.removeEventListener('resize', go);
  }, [onClose]);

  const item: React.CSSProperties = {
    display: 'block',
    inlineSize: '100%',
    textAlign: 'start',
    padding: '5px 9px',
    border: 'none',
    borderRadius: 6,
    background: 'transparent',
    color: 'var(--text)',
    font: 'inherit',
    fontFamily: 'var(--font-ui)',
    cursor: 'pointer',
    // a long phrase is one line here, cut with an ellipsis; its hover has it whole
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  };

  return (
    <>
      <div
        data-quick-phrases-scrim
        onPointerDown={(e) => {
          e.preventDefault();
          onClose();
        }}
        style={{ position: 'fixed', inset: 0, zIndex: 49 }}
      />
      <div
        ref={menu}
        data-testid={QUICK_PHRASES_MENU_TESTID}
        tabIndex={-1}
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          // The menu owns its keys while open: the composer below would read
          // Escape and the arrows as its own.
          e.stopPropagation();
          if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
            return;
          }
          if (e.key === 'Tab') {
            onClose();
            return;
          }
          const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'));
          if (items.length === 0) return;
          const at = items.indexOf(e.currentTarget.ownerDocument.activeElement as HTMLElement);
          const wrap = (n: number): number => (n + items.length) % items.length;
          const next =
            e.key === 'ArrowDown'
              ? at < 0
                ? 0
                : wrap(at + 1)
              : e.key === 'ArrowUp'
                ? at < 0
                  ? items.length - 1
                  : wrap(at - 1)
                : e.key === 'Home'
                  ? 0
                  : e.key === 'End'
                    ? items.length - 1
                    : null;
          if (next === null) return;
          e.preventDefault();
          items[next].focus();
        }}
        style={{
          position: 'fixed',
          insetInlineStart: place ? place.insetInlineStart : 0,
          insetBlockStart: place ? place.insetBlockStart : 0,
          visibility: place ? undefined : 'hidden',
          maxBlockSize: place?.maxBlockSize,
          overflowY: 'auto',
          zIndex: 50,
          minInlineSize: 190,
          maxInlineSize: 340,
          background: 'var(--panel)',
          border: '1px solid var(--border)',
          borderRadius: 8,
          boxShadow: 'var(--tab-lift)',
          padding: 4,
          color: 'var(--text)',
          fontFamily: 'var(--font-ui)',
          fontSize: 11.5,
          outline: 'none',
        }}
      >
        <div id={props.id} role="menu" aria-label={t('quickPhrases.menuLabel')}>
          {phrases.length > 0 && (
            <>
              <div role="group" aria-label={t('quickPhrases.savedGroup')}>
                {phrases.map((p, i) => (
                  <button
                    key={`${i}:${p}`}
                    type="button"
                    role="menuitem"
                    data-quick-phrase={i}
                    className="model-menu-item"
                    // the whole phrase, and what a click does with it
                    title={t('quickPhrases.sendHint', { phrase: p })}
                    onClick={() => onPick(p)}
                    style={item}
                  >
                    {p}
                  </button>
                ))}
              </div>
              <div role="separator" style={{ borderBlockStart: '1px solid var(--border)', marginBlock: 4 }} />
            </>
          )}
          <button
            type="button"
            role="menuitem"
            data-testid="quick-phrases-edit"
            className="model-menu-item"
            title={t('quickPhrases.editHint')}
            onClick={() => onEdit()}
            style={item}
          >
            {t('quickPhrases.edit')}
          </button>
        </div>
      </div>
    </>
  );
}
