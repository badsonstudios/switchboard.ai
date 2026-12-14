// The instruction files a session loaded, from the context meter (#1739).
//
// Dan, 2026-12-14: "build it. The context meter lists the instruction files
// the session loaded; a click opens one."
//
// THE LIST IS THE CLI'S OWN. It comes out of the same `get_context_usage`
// answer the meter's figure does (main/providers/claude-context-usage.ts), so
// nothing here works out which CLAUDE.md files apply, follows an import, or
// knows where auto-memory lives. A file missing from this list is a file the
// CLI did not load, which is the question the list exists to answer.
//
// THE PATHS ARE UNTRUSTED DISPLAY DATA. Main bounds them (count, length, no
// control characters); here they are printed as React text, never markup, and
// handed to `openDocument`, whose read is checked in main like every other.
//
// A popover hung off the meter: `placeMenuAtBox` keeps it inside the window at
// the CI runners' small sizes, Escape and a click away close it, and a window
// resize closes it (a fixed box placed once is in the wrong place after one).
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { InstructionFile } from '../../../shared/context-usage';
import { openDocument } from '../lib/document-open';
import { placeMenuAtBox, type AnchorBox, type MenuPlacement } from '../lib/menu-placement';
import { directionOf } from '../lib/writing-direction';

/** the scope words the CLI was measured to write (2.1.337); anything else is shown as written */
const KNOWN_SCOPES = new Set(['User', 'Project', 'Local', 'Managed', 'AutoMem']);

/** the last name in a path, either separator */
export function fileName(p: string): string {
  const parts = p.split(/[\\/]+/).filter((s) => s.length > 0);
  return parts.length > 0 ? parts[parts.length - 1] : p;
}

export function ContextFilesPopover(props: {
  /** the meter's box, from `getBoundingClientRect()` */
  anchor: AnchorBox;
  files: readonly InstructionFile[];
  /** how many more the CLI listed than crossed */
  more: number;
  /** a count, the way the meter says one (its kept number format) */
  number: (n: number) => string;
  /** the element id the meter's `aria-controls` names */
  id: string;
  /** close it; `returnFocus` puts the keyboard back on the meter */
  onClose: (returnFocus: boolean) => void;
}): React.JSX.Element {
  const { anchor, files, more, number, id, onClose } = props;
  const { t } = useTranslation();
  const box = React.useRef<HTMLDivElement | null>(null);
  const [place, setPlace] = React.useState<MenuPlacement | null>(null);
  const [failed, setFailed] = React.useState(false);

  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // the popover's OWN document: in a popout the global `window` is the main one
    const root = el.ownerDocument.documentElement;
    setPlace(
      placeMenuAtBox(
        anchor,
        { width: el.offsetWidth, height: el.offsetHeight },
        { width: root.clientWidth, height: root.clientHeight },
        { direction: directionOf(el) }
      )
    );
  }, [anchor, files, more, failed]);

  // the keyboard goes to the first row once it is placed, so Escape reaches it
  const focused = React.useRef(false);
  React.useLayoutEffect(() => {
    if (!place || focused.current) return;
    const el = box.current;
    if (!el) return;
    focused.current = true;
    (el.querySelector<HTMLElement>('[data-testid="context-file"]') ?? el).focus();
  }, [place]);

  React.useEffect(() => {
    const view = box.current?.ownerDocument.defaultView;
    if (!view) return;
    const go = (): void => onClose(false);
    view.addEventListener('resize', go);
    return () => view.removeEventListener('resize', go);
  }, [onClose]);

  const open = (file: InstructionFile): void => {
    if (openDocument(file.path)) {
      // the viewer has the user's attention now; the meter does not take it back
      onClose(false);
      return;
    }
    // nowhere to open it right now (the grid is not ready): say so, stay open
    setFailed(true);
  };

  const scope = (type: string): string =>
    KNOWN_SCOPES.has(type) ? t(`contextMeter.files.scope.${type}`) : type;

  return (
    <>
      <div
        data-context-files-scrim
        onPointerDown={(e) => {
          e.preventDefault();
          onClose(true);
        }}
        style={{ position: 'fixed', inset: 0, zIndex: 49 }}
      />
      <div
        ref={box}
        id={id}
        // A POPOVER, NOT A MODAL: nothing behind it is blocked, so it claims no
        // dialog role (that is the modal stack's, lib/modal-layer). A labelled
        // group the meter points at with `aria-controls`.
        role="group"
        aria-label={t('contextMeter.files.title')}
        data-testid="context-files"
        tabIndex={-1}
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          // the composer under it must not see Escape as "clear the draft"
          e.stopPropagation();
          if (e.key === 'Escape') {
            e.preventDefault();
            onClose(true);
            return;
          }
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
          const rows = Array.from(
            e.currentTarget.querySelectorAll<HTMLElement>('[data-testid="context-file"]')
          );
          if (rows.length === 0) return;
          const at = rows.indexOf(e.currentTarget.ownerDocument.activeElement as HTMLElement);
          const step = e.key === 'ArrowDown' ? 1 : -1;
          const next = at < 0 ? (step > 0 ? 0 : rows.length - 1) : (at + step + rows.length) % rows.length;
          e.preventDefault();
          rows[next].focus();
        }}
        style={{
          position: 'fixed',
          insetInlineStart: place ? place.insetInlineStart : 0,
          insetBlockStart: place ? place.insetBlockStart : 0,
          visibility: place ? undefined : 'hidden',
          maxBlockSize: place?.maxBlockSize,
          overflowY: 'auto',
          zIndex: 50,
          minInlineSize: 220,
          maxInlineSize: 'min(440px, calc(100vw - 8px))',
          boxSizing: 'border-box',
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
        <p style={{ margin: 0, padding: '5px 9px 3px', fontSize: 11, fontWeight: 600, color: 'var(--muted)' }}>
          {t('contextMeter.files.title')}
        </p>
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {files.map((file, i) => (
            <li key={`${i}:${file.path}`}>
              <button
                type="button"
                data-testid="context-file"
                data-scope={file.type}
                className="context-file-row"
                title={t('contextMeter.files.open', { path: file.path })}
                onClick={() => open(file)}
                style={{
                  display: 'block',
                  inlineSize: '100%',
                  textAlign: 'start',
                  padding: '4px 9px',
                  border: 'none',
                  borderRadius: 6,
                  color: 'var(--text)',
                  font: 'inherit',
                  cursor: 'pointer',
                }}
              >
                <span style={{ display: 'flex', alignItems: 'baseline', gap: 8, minInlineSize: 0 }}>
                  {file.type && (
                    <span
                      data-testid="context-file-scope"
                      style={{ flex: 'none', fontSize: 10, color: 'var(--muted)', minInlineSize: 48 }}
                    >
                      {scope(file.type)}
                    </span>
                  )}
                  <span
                    data-testid="context-file-name"
                    style={{ flex: '1 1 auto', minInlineSize: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  >
                    {fileName(file.path)}
                  </span>
                  {file.tokens !== null && (
                    <span data-testid="context-file-tokens" style={{ flex: 'none', fontSize: 10, color: 'var(--muted)' }}>
                      {t('contextMeter.files.tokens', { tokens: number(file.tokens) })}
                    </span>
                  )}
                </span>
                <span
                  data-testid="context-file-path"
                  // a path reads left to right in every language; a long one is
                  // cut with an ellipsis, and the row's tooltip has it whole
                  dir="ltr"
                  style={{
                    display: 'block',
                    fontSize: 10,
                    color: 'var(--muted)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {file.path}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {more > 0 && (
          <p data-testid="context-files-more" style={{ margin: 0, padding: '3px 9px', fontSize: 10, color: 'var(--muted)' }}>
            {t('contextMeter.files.more', { count: more })}
          </p>
        )}
        {failed && (
          <p role="status" style={{ margin: 0, padding: '3px 9px', fontSize: 10, color: 'var(--status-crashed-ink)' }}>
            {t('contextMeter.files.cannotOpen')}
          </p>
        )}
      </div>
    </>
  );
}
