// The row under an editor's text (E43 step 2, §5.37): where the cursor is, how
// the file is indented, its encoding, its line endings, and its language.
//
// Every item an editor's status bar has is in this file. An item with nothing
// true to say is not drawn: there is no cursor over a rendered document.
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { FileEncodingSource, FileTextEncoding } from '../../../shared/ipc/fs';
import {
  OFFERED_TEXT_ENCODINGS,
  TEXT_ENCODING_NAMES,
  type OfferedTextEncoding,
} from '../../../shared/text-encodings';
import type { LineEndings } from '../lib/line-endings';
import { RailGroupMenu, type RailGroupMenuItem } from './RailGroupMenu';

/** What the code editor reports about itself as the reader moves in it. */
export interface EditorCursor {
  readonly line: number;
  readonly column: number;
  readonly insertSpaces: boolean;
  readonly tabSize: number;
}

export interface EditorStatusBarProps {
  /** null while no code editor is on screen */
  cursor: EditorCursor | null;
  onGoToLine: () => void;
  /** undefined for a file that is not text */
  encoding?: FileTextEncoding;
  /** set when the encoding is one reading of the bytes among several (issue 2022) */
  encodingSource?: FileEncodingSource;
  onPickEncoding: (next: OfferedTextEncoding) => void;
  lineEndings: LineEndings | null;
  readOnly: boolean;
  /** '' for plain text; undefined for a file that is not text */
  language?: string;
}

/**
 * The encoding's tooltip. Three cases, because "this file isn't UTF-8, so we
 * guessed UTF-8" reads as a contradiction: a file that is MOSTLY UTF-8 with a
 * few stray bytes says so instead.
 */
function encodingTitleKey(source: FileEncodingSource, encoding: FileTextEncoding): string {
  if (source === 'chosen') return 'document.encoding.chosenTitle';
  return encoding === 'utf-8' ? 'document.encoding.mostlyUtf8Title' : 'document.encoding.detectedTitle';
}

/**
 * The encoding (issue 2022). A file that is valid UTF-8, or says what it is with
 * a BOM, has one reading and gets a plain word; any other is a guess, so it is a
 * button offering the rest.
 */
function EncodingItem(props: {
  encoding: FileTextEncoding;
  source?: FileEncodingSource;
  onPick: (next: OfferedTextEncoding) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { encoding, source } = props;
  const name = TEXT_ENCODING_NAMES[encoding];
  const button = React.useRef<HTMLButtonElement | null>(null);
  const [menuAt, setMenuAt] = React.useState<{ x: number; y: number } | null>(null);
  // The file rewritten as UTF-8 takes the choice away; the menu was about a
  // reading that is gone, and must not reopen by itself if the choice returns.
  React.useEffect(() => {
    setMenuAt(null);
  }, [source]);
  if (!source) {
    return (
      <span className="doc-status-item" data-testid="doc-encoding" title={t('document.status.encodingTitle')}>
        {name}
      </span>
    );
  }
  const items: RailGroupMenuItem[] = OFFERED_TEXT_ENCODINGS.map((e, i) => ({
    id: e,
    label: TEXT_ENCODING_NAMES[e],
    hint: t(`document.encoding.region.${e}`),
    can: true,
    checked: e === encoding,
    // UTF-8 on its own above the legacy code pages
    divider: i === 1,
    run: () => {
      setMenuAt(null);
      button.current?.focus();
      if (e !== encoding) props.onPick(e);
    },
  }));
  return (
    <>
      <button
        ref={button}
        type="button"
        className="doc-status-item doc-status-btn"
        data-testid="doc-encoding"
        data-encoding={encoding}
        data-encoding-source={source}
        title={t(encodingTitleKey(source, encoding), { name })}
        aria-label={t('document.encoding.menuLabel', { name })}
        aria-haspopup="menu"
        aria-expanded={menuAt !== null}
        // the menu closes on any pointerdown in its window; without this the
        // press that opened it would be the press that shut it
        onPointerDown={(e) => {
          if (menuAt) e.stopPropagation();
        }}
        onClick={(e) => {
          if (menuAt) {
            setMenuAt(null);
            return;
          }
          const r = e.currentTarget.getBoundingClientRect();
          setMenuAt({ x: r.left, y: r.top });
        }}
      >
        {name} {t('document.encoding.caret')}
      </button>
      {menuAt ? (
        <RailGroupMenu
          x={menuAt.x}
          y={menuAt.y}
          label={t('document.encoding.menuTitle')}
          items={items}
          onClose={(restoreFocus) => {
            setMenuAt(null);
            if (restoreFocus) button.current?.focus();
          }}
          testId="doc-encoding-menu"
        />
      ) : null}
    </>
  );
}

export function EditorStatusBar(props: EditorStatusBarProps): React.JSX.Element {
  const { t } = useTranslation();
  const { cursor, lineEndings } = props;
  return (
    <div className="doc-status" role="group" aria-label={t('document.status.label')} data-testid="doc-status">
      {cursor ? (
        <>
          <button
            type="button"
            className="doc-status-item doc-status-btn doc-status-position"
            data-testid="doc-position"
            title={t('document.status.goToLine')}
            onClick={props.onGoToLine}
          >
            {t('document.status.position', { line: cursor.line, column: cursor.column })}
          </button>
          <span
            className="doc-status-item doc-status-indent"
            data-testid="doc-indent"
            title={t('document.status.indentTitle')}
          >
            {t(cursor.insertSpaces ? 'document.status.spaces' : 'document.status.tabs', { count: cursor.tabSize })}
          </span>
        </>
      ) : null}
      {props.encoding ? (
        <EncodingItem encoding={props.encoding} source={props.encodingSource} onPick={props.onPickEncoding} />
      ) : null}
      {lineEndings ? (
        <span
          className="doc-status-item"
          data-testid="doc-line-endings"
          title={t('document.status.lineEndingsTitle')}
        >
          {lineEndings === 'mixed' ? t('document.status.mixedLineEndings') : lineEndings}
        </span>
      ) : null}
      <span className="doc-status-gap" />
      {props.readOnly && props.language !== undefined ? (
        <span
          className="doc-status-item doc-status-readonly"
          data-testid="doc-read-only"
          title={t('document.status.readOnlyTitle')}
        >
          {t('document.status.readOnly')}
        </span>
      ) : null}
      {props.language !== undefined ? (
        <span
          className="doc-status-item doc-status-language"
          data-testid="doc-language"
          title={t('document.status.languageTitle')}
        >
          {props.language || t('document.status.plainText')}
        </span>
      ) : null}
    </div>
  );
}
