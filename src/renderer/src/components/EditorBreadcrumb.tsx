// The row above an editor's text: session > folder > folder > file > symbol
// (E43 step 2, §5.37).
import React from 'react';
import { useTranslation } from 'react-i18next';
import { baseName } from '../lib/document-kind';
import { breadcrumbFolders } from '../lib/editor-breadcrumb';

/** The session a file was opened FROM, for §5.24's lineage convention. */
export interface DocumentAttribution {
  /** what that session calls itself, or called itself when it closed */
  name: string;
  /** its identity accent, or undefined while the store has not answered */
  accent?: string;
  /** the session is gone; the file outlived it (§5.30) */
  closed?: boolean;
  /** where it works: the folders the breadcrumb is relative to */
  folders?: readonly string[];
}

export function EditorBreadcrumb(props: {
  path: string;
  session?: DocumentAttribution;
  /** the declaration the cursor is in, where the language has one */
  symbol?: string;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { path, session, symbol } = props;
  const sep = t('document.icon.forward');
  const folders = React.useMemo(() => breadcrumbFolders(path, session?.folders), [path, session?.folders]);
  const label = session
    ? t(session.closed ? 'document.openedFromClosedLabel' : 'document.openedFromLabel', { name: session.name })
    : '';
  return (
    <div className="doc-crumbs" role="group" aria-label={t('document.breadcrumb')} data-testid="doc-crumbs">
      {session ? (
        // A CHIP, not a title bar: a file is session-ATTRIBUTED and not
        // session-owned (§5.30). `role="note"` because the chip has to carry its
        // own accessible name: "↳ api-work" read aloud is a rune and a word.
        <span
          className="doc-attribution"
          data-testid="doc-attribution"
          data-session-closed={session.closed ? 'true' : undefined}
          role="note"
          aria-label={label}
          title={label}
        >
          <span aria-hidden="true">{t('document.icon.lineage')}</span>
          <span className="doc-attribution-name">{session.name}</span>
          {session.closed ? <span className="doc-attribution-closed">{t('document.sessionClosed')}</span> : null}
        </span>
      ) : null}
      {folders.length > 0 ? (
        // gives way first, from its START: the nearest folder is the useful end
        <span className="doc-dir" title={path} data-testid="doc-dir">
          <bdi dir="ltr">{folders.map((f) => `${f} ${sep} `).join('')}</bdi>
        </span>
      ) : null}
      <span className="doc-name" title={path} data-testid="doc-name">
        {baseName(path)}
      </span>
      {symbol ? (
        // one box with its separator, so a long name that squeezes it out takes both
        <span className="doc-crumb-tail">
          <span aria-hidden="true">{sep} </span>
          <span title={t('document.currentSymbol', { name: symbol })} data-testid="doc-symbol">
            {symbol}
          </span>
        </span>
      ) : null}
    </div>
  );
}
