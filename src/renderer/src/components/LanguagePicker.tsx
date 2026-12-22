// The language in an editor's status bar, and the list it opens (issue 2096, §5.37).
//
// PICKING LEAVES THE LIST OPEN: the file is recoloured behind it, and the tick box
// under it, "Use Python for all .xyz files", is the next thing to ask. Picking the
// language that is already on closes it, so Enter twice does.
//
// The list is drawn where the button is, not in the main window's page, so it
// opens in a popped-out window too; everything here asks its own document.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { choiceOf, detectLanguage, isUnknownType, LANGUAGE_CHOICES, type LanguageChoice } from '../lib/editor-language';
import {
  fileTypeOf,
  pickLanguage,
  setFileLanguage,
  useFileLanguages,
  type FileLanguage,
  type FileType,
} from '../lib/language-memory';
import { findLanguages } from '../lib/language-search';
import { placeMenuAtBox, type AnchorBox, type MenuPlacement } from '../lib/menu-placement';
import { directionOf } from '../lib/writing-direction';
import { srOnly } from './sr-only';

/** As tall as it gets. A small window, a popped-out panel's above all, gives it
 *  this share instead: a pick is watched in the text, so some has to show. */
const HEIGHT = 340;
const SHARE = 0.6;
/** less than this is no list; a window with no room for it has it scroll whole */
const LEAST = 180;
const PAGE = 8;

export function LanguageItem(props: { language: FileLanguage }): React.JSX.Element {
  const { t } = useTranslation();
  const { language } = props;
  const button = React.useRef<HTMLButtonElement | null>(null);
  const [anchor, setAnchor] = React.useState<AnchorBox | null>(null);
  const name = language.name || t('document.status.plainText');
  const close = React.useCallback((restoreFocus: boolean): void => {
    setAnchor(null);
    if (restoreFocus) button.current?.focus();
  }, []);
  return (
    <>
      <button
        ref={button}
        type="button"
        className="doc-status-item doc-status-btn doc-status-language"
        data-testid="doc-language-button"
        data-unsure={language.unsure}
        title={t(language.unsure ? 'document.language.unsureTitle' : 'document.language.title')}
        aria-label={t(language.unsure ? 'document.language.unsureLabel' : 'document.language.buttonLabel', { name })}
        aria-expanded={anchor !== null}
        onClick={(e) => {
          // field by field: a DOMRect's are getters, and are lost when it is copied
          const { left, top, right, bottom } = e.currentTarget.getBoundingClientRect();
          setAnchor(anchor ? null : { left, top, right, bottom });
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && anchor) {
            e.stopPropagation();
            close(true);
          }
        }}
      >
        <span data-testid="doc-language">{language.unsure ? t('document.language.choose') : name}</span>
        <span aria-hidden>{t('document.encoding.caret')}</span>
      </button>
      {anchor ? <Picker anchor={anchor} button={button} language={language} onClose={close} /> : null}
    </>
  );
}

function Picker(props: {
  anchor: AnchorBox;
  button: React.RefObject<HTMLButtonElement | null>;
  language: FileLanguage;
  onClose: (restoreFocus: boolean) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { anchor, button, language, onClose } = props;
  const id = React.useId();
  const root = React.useRef<HTMLDivElement | null>(null);
  const input = React.useRef<HTMLInputElement | null>(null);
  const row = React.useRef<HTMLDivElement | null>(null);
  const [place, setPlace] = React.useState<(MenuPlacement & { height: number }) | null>(null);
  const [query, setQuery] = React.useState('');
  const [active, setActive] = React.useState<string | null>(null);

  const plainName = t('document.status.plainText');
  const nameOf = (c: LanguageChoice): string => c.name || plainName;
  const current = choiceOf(language);
  const hits = React.useMemo(() => findLanguages(query, plainName), [query, plainName]);
  // nothing typed: start where the file is
  const start = query === '' ? hits.indexOf(current) : 0;
  const at = active === null ? start : Math.max(0, hits.findIndex((c) => c.key === active));

  React.useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const page = el.ownerDocument.documentElement;
    const height = Math.min(HEIGHT, Math.max(LEAST, Math.round(page.clientHeight * SHARE)));
    const at = placeMenuAtBox(
      anchor,
      { width: el.offsetWidth, height },
      { width: page.clientWidth, height: page.clientHeight },
      { direction: directionOf(el) }
    );
    setPlace({ ...at, height: Math.min(height, at.maxBlockSize) });
  }, [anchor]);
  // it cannot take the keyboard before it is shown
  React.useLayoutEffect(() => {
    if (place) input.current?.focus();
  }, [place]);
  React.useLayoutEffect(() => {
    row.current?.scrollIntoView?.({ block: 'nearest' });
  }, [at, hits, place]);

  React.useEffect(() => {
    const win = root.current?.ownerDocument.defaultView ?? window;
    const away = (e: Event): void => {
      const to = e.target as Node | null;
      // the button shuts it itself
      if (root.current?.contains(to) || button.current?.contains(to)) return;
      onClose(false);
    };
    const resized = (): void => onClose(false);
    win.addEventListener('pointerdown', away, true);
    win.addEventListener('resize', resized);
    return () => {
      win.removeEventListener('pointerdown', away, true);
      win.removeEventListener('resize', resized);
    };
  }, [button, onClose]);

  const pick = (choice: LanguageChoice | undefined): void => {
    if (!choice) return;
    if (choice === current && !language.unsure) {
      onClose(true);
      return;
    }
    setActive(choice.key);
    pickLanguage(language.path, choice.key);
  };

  const onKeyDown = (e: React.KeyboardEvent): void => {
    // the list owns its keys while open, as the file finder does
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose(true);
      return;
    }
    if (e.target !== input.current || hits.length === 0) return;
    const last = hits.length - 1;
    const go = (to: number): void => setActive(hits[to].key);
    if (e.key === 'ArrowDown') go(at === last ? 0 : at + 1);
    else if (e.key === 'ArrowUp') go(at === 0 ? last : at - 1);
    else if (e.key === 'PageDown') go(Math.min(last, at + PAGE));
    else if (e.key === 'PageUp') go(Math.max(0, at - PAGE));
    else if (e.key === 'Enter' && !e.nativeEvent.isComposing) pick(hits[at]);
    else return;
    e.preventDefault();
  };

  const type = fileTypeOf(language.path);
  return (
    <div
      ref={root}
      // not a dialog: nothing behind it is blocked, and a click elsewhere closes it
      role="group"
      aria-label={t('document.language.label')}
      className="lang-picker"
      data-testid="language-picker"
      onKeyDown={onKeyDown}
      onMouseDown={(e) => {
        // A press on words, the tick box's among them, would hand the keyboard to
        // the panel behind, which closes the list before the click lands.
        if (!(e.target as Element).matches('input')) e.preventDefault();
      }}
      onBlur={(e) => {
        const to = e.relatedTarget as Node | null;
        // null is another window, or nowhere: not a place the reader went to
        if (to && !e.currentTarget.contains(to) && !button.current?.contains(to)) onClose(false);
      }}
      style={{
        insetInlineStart: place?.insetInlineStart ?? 0,
        insetBlockStart: place?.insetBlockStart ?? 0,
        blockSize: place?.height ?? HEIGHT,
        visibility: place ? undefined : 'hidden',
      }}
    >
      <input
        ref={input}
        className="lang-picker-search"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(null); // a new question starts at its best answer
        }}
        placeholder={t('document.language.search')}
        aria-label={t('document.language.search')}
        role="combobox"
        aria-expanded
        aria-autocomplete="list"
        aria-controls={`${id}rows`}
        aria-activedescendant={hits[at] ? `${id}row-${hits[at].key}` : undefined}
        spellCheck={false}
        data-testid="language-search"
      />
      <div id={`${id}rows`} role="listbox" aria-label={t('document.language.label')} className="lang-picker-rows">
        {hits.map((c, i) => (
          <div
            key={c.key}
            id={`${id}row-${c.key}`}
            role="option"
            aria-selected={i === at}
            // which row the keys are on is `aria-selected`; which one the file has is this
            aria-current={c === current ? 'true' : undefined}
            ref={i === at ? row : undefined}
            className="lang-picker-row"
            data-language={c.key}
            onMouseMove={() => setActive(c.key)}
            onClick={() => pick(c)}
          >
            <span aria-hidden className="lang-picker-mark">
              {c === current ? t('document.language.mark') : ''}
            </span>
            {nameOf(c)}
          </div>
        ))}
      </div>
      <div role="status" className={hits.length === 0 ? 'lang-picker-empty' : undefined} style={hits.length === 0 ? undefined : srOnly}>
        {hits.length === 0 ? t('document.language.none') : query ? t('document.language.found', { count: hits.length }) : ''}
      </div>
      {type ? (
        <ForAll type={type} path={language.path} current={current} nameOf={nameOf} giveBackFocus={() => input.current?.focus()} />
      ) : null}
    </div>
  );
}

/** The tick box: on exactly when this language is what is remembered for the type. */
function ForAll(props: {
  type: FileType;
  path: string;
  current: LanguageChoice;
  nameOf: (c: LanguageChoice) => string;
  giveBackFocus: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { type, current, nameOf, giveBackFocus } = props;
  const remembered = useFileLanguages().get(type.key);
  const words = { language: nameOf(current), type: type.label };
  // Without a choice, what do files of this type get from their name alone?
  const builtIn = choiceOf(detectLanguage(type.kind === 'extension' ? `x${type.label}` : type.label, ''));
  const needless = builtIn === current && !isUnknownType(props.path);
  const other = remembered === undefined ? undefined : LANGUAGE_CHOICES.find((c) => c.key === remembered);
  if (needless && remembered === undefined) {
    return <div className="lang-picker-all">{t(`document.language.already.${type.kind}`, words)}</div>;
  }
  return (
    <div className="lang-picker-all">
      <label>
        <input
          type="checkbox"
          data-testid="language-for-all"
          checked={remembered === current.key}
          onChange={(e) => {
            // the box is about to go, and would take the keyboard with it
            if (needless && !e.target.checked) giveBackFocus();
            setFileLanguage(type.key, e.target.checked ? current.key : null);
          }}
        />
        <span>{t(`document.language.forAll.${type.kind}`, words)}</span>
      </label>
      {other && other !== current ? (
        <div className="lang-picker-now">{t('document.language.now', { language: nameOf(other) })}</div>
      ) : null}
    </div>
  );
}
