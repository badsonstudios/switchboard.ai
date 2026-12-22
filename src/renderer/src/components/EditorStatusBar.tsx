// The row under an editor's text (E43 step 2, §5.37): where the cursor is, how
// the file is indented, its encoding, its line endings, and its language.
//
// Every item an editor's status bar has is in this file. An item with nothing
// true to say is not drawn: there is no cursor over a rendered document.
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { FileEditRefusal, FileEncodingSource, FileTextEncoding, FileWriter } from '../../../shared/ipc/fs';
import {
  OFFERED_TEXT_ENCODINGS,
  TEXT_ENCODING_NAMES,
  type OfferedTextEncoding,
} from '../../../shared/text-encodings';
import type { EditorStatusItem } from '../extensibility/contributions';
import type { FileLanguage } from '../lib/language-memory';
import type { LineEndings } from '../lib/line-endings';
import { LanguageItem } from './LanguagePicker';
import { writersText } from '../lib/save-problem';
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
  lineEndings: LineEndings | 'CR' | null;
  readOnly: boolean;
  /** why a file cannot be edited, when files in this build can be (E43 step 5) */
  readOnlyReason?: FileEditRefusal;
  /** undefined for a file that is not text */
  language?: FileLanguage;
  /** the sessions writing this file at this moment (step 6c) */
  editingNow?: readonly FileWriter[];
  /** set while the file can be edited: how it is written can then be changed */
  edit?: EditorFormat;
  /** what the view on screen says about the file: a picture's size, say */
  items?: readonly EditorStatusItem[];
}

/** How an edited file will be written, and the ways to change that. */
export interface EditorFormat {
  readonly bom: boolean;
  /** unsaved text cannot be read again in another encoding: it is not on disk */
  readonly dirty: boolean;
  readonly onLineEndings: (to: 'LF' | 'CRLF') => void;
  readonly onSaveAs: (encoding: FileTextEncoding, bom: boolean) => void;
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

/** An item that opens a menu above the bar. `about` changing shuts it. */
function StatusMenu(props: {
  testId: string;
  title: string;
  label: string;
  menuTitle: string;
  about: string;
  data?: Record<`data-${string}`, string>;
  /** `done` shuts the menu and puts the keyboard back on the button */
  items: (done: () => void) => RailGroupMenuItem[];
  children: React.ReactNode;
}): React.JSX.Element {
  const { t } = useTranslation();
  const button = React.useRef<HTMLButtonElement | null>(null);
  const [menuAt, setMenuAt] = React.useState<{ x: number; y: number } | null>(null);
  React.useEffect(() => {
    setMenuAt(null);
  }, [props.about]);
  return (
    <>
      <button
        ref={button}
        type="button"
        className="doc-status-item doc-status-btn"
        data-testid={props.testId}
        {...props.data}
        title={props.title}
        aria-label={props.label}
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
        {props.children} {t('document.encoding.caret')}
      </button>
      {menuAt ? (
        <RailGroupMenu
          x={menuAt.x}
          y={menuAt.y}
          label={props.menuTitle}
          items={props.items(() => {
            setMenuAt(null);
            button.current?.focus();
          })}
          onClose={(restoreFocus) => {
            setMenuAt(null);
            if (restoreFocus) button.current?.focus();
          }}
          testId={`${props.testId}-menu`}
        />
      ) : null}
    </>
  );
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
  edit?: EditorFormat;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { encoding, source, edit } = props;
  const name =
    edit?.bom && encoding === 'utf-8' ? t('document.encoding.utf8WithBom') : TEXT_ENCODING_NAMES[encoding];
  if (!source && !edit) {
    return (
      <span className="doc-status-item" data-testid="doc-encoding" title={t('document.status.encodingTitle')}>
        {name}
      </span>
    );
  }
  // reading the bytes again, as something else
  const readAs = (done: () => void): RailGroupMenuItem[] =>
    source
      ? OFFERED_TEXT_ENCODINGS.map((e, i) => ({
          id: e,
          label: TEXT_ENCODING_NAMES[e],
          hint: t(`document.encoding.region.${e}`),
          can: !edit?.dirty,
          checked: e === encoding,
          // UTF-8 on its own above the legacy code pages
          divider: i === 1,
          run: () => {
            done();
            if (e !== encoding) props.onPick(e);
          },
        }))
      : [];
  // writing the text differently, from the next save on
  const saveAs = (done: () => void): RailGroupMenuItem[] =>
    edit
      ? [false, true].map((bom) => ({
          id: bom ? 'save-utf-8-bom' : 'save-utf-8',
          label: t(bom ? 'document.encoding.saveAsUtf8Bom' : 'document.encoding.saveAsUtf8'),
          can: true,
          checked: encoding === 'utf-8' && edit.bom === bom,
          run: () => {
            done();
            edit.onSaveAs('utf-8', bom);
          },
        }))
      : [];
  return (
    <StatusMenu
      testId="doc-encoding"
      title={source ? t(encodingTitleKey(source, encoding), { name }) : t('document.status.encodingTitle')}
      label={t('document.encoding.menuLabel', { name })}
      menuTitle={t('document.encoding.menuTitle')}
      // The file rewritten as UTF-8 takes the choice away; the menu was about a
      // reading that is gone, and must not reopen by itself if the choice returns.
      about={source ?? ''}
      data={{ 'data-encoding': encoding, ...(source ? { 'data-encoding-source': source } : {}) }}
      items={(done) => {
        const save = saveAs(done);
        const read = readAs(done);
        if (save.length === 0) return read;
        // the two groups mean different things, so each says what it does
        return read.length === 0
          ? save
          : [
              ...save,
              ...read.map((item, i) => (i === 0 ? { ...item, heading: t('document.encoding.readAgainAs') } : item)),
            ];
      }}
    >
      {name}
    </StatusMenu>
  );
}

/** The line endings: a word, or while editing a menu that changes them all. */
function LineEndingsItem(props: { value: LineEndings | 'CR'; edit?: EditorFormat }): React.JSX.Element {
  const { t } = useTranslation();
  const { value, edit } = props;
  const word = value === 'mixed' ? t('document.status.mixedLineEndings') : value;
  if (!edit) {
    return (
      <span className="doc-status-item" data-testid="doc-line-endings" title={t('document.status.lineEndingsTitle')}>
        {word}
      </span>
    );
  }
  return (
    <StatusMenu
      testId="doc-line-endings"
      title={t('document.status.lineEndingsTitle')}
      label={t('document.status.lineEndingsMenuLabel', { name: word })}
      menuTitle={t('document.status.lineEndingsTitle')}
      about=""
      items={(done) =>
        (['LF', 'CRLF'] as const).map((e) => ({
          id: e,
          label: e,
          hint: t(`document.status.lineEndingsHint.${e}`),
          can: true,
          checked: e === value,
          run: () => {
            done();
            edit.onLineEndings(e);
          },
        }))
      }
    >
      {word}
    </StatusMenu>
  );
}

/** "ledger-core is editing this file" (step 6c, issue 2108). */
function SessionEditingItem(props: { by: readonly FileWriter[] }): React.JSX.Element {
  const { t } = useTranslation();
  const text = t('document.editing.now', { name: writersText(t, props.by), count: props.by.length });
  return (
    <span
      className="doc-status-item doc-status-editing"
      data-testid="doc-session-editing"
      title={`${text}. ${t('document.editing.title')}`}
    >
      <span aria-hidden="true">{t('document.editing.nowIcon')}</span> {text}
    </span>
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
        <EncodingItem
          encoding={props.encoding}
          source={props.encodingSource}
          onPick={props.onPickEncoding}
          edit={props.edit}
        />
      ) : null}
      {lineEndings ? <LineEndingsItem value={lineEndings} edit={props.edit} /> : null}
      {props.items?.map((item) => (
        <span key={item.id} className="doc-status-item" data-testid={`doc-status-${item.id}`}>
          {item.text}
        </span>
      ))}
      <span className="doc-status-gap" />
      {props.editingNow?.length ? (
        <SessionEditingItem by={props.editingNow} />
      ) : props.readOnly && props.language !== undefined ? (
        <span
          className="doc-status-item doc-status-readonly"
          data-testid="doc-read-only"
          title={t(
            props.readOnlyReason
              ? `document.status.readOnlyWhy.${props.readOnlyReason}`
              : 'document.status.readOnlyTitle'
          )}
        >
          {t('document.status.readOnly')}
        </span>
      ) : null}
      {props.language !== undefined ? <LanguageItem language={props.language} /> : null}
    </div>
  );
}
