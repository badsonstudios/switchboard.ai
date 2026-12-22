// "This file isn't shown here": the name, the size and the ways out (§5.30).
//
// The body of the `editor-file-card` view, for a binary and for the types whose
// text is not worth reading; and what a picture or a PDF shows when it cannot be
// drawn, with the reason.
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { EditorViewContext } from '../extensibility/contributions';
import { baseName, extensionOf } from '../lib/document-kind';
import { formatBytes } from '../lib/format-bytes';

export function FileCard(props: { ctx: EditorViewContext; reason?: string }): React.JSX.Element {
  const { t } = useTranslation();
  const { ctx, reason } = props;
  const name = baseName(ctx.path);
  const extension = extensionOf(ctx.path);
  const about = { name, type: extension.toUpperCase(), size: formatBytes(ctx.size) };
  const body = (): string => {
    if (reason) return t('document.card.what', about);
    // no "open it in its app": for a program, its app is itself
    if (!ctx.openExternally) return t('document.card.runs', about);
    return t(extension ? 'document.card.body' : 'document.card.bodyUnknown', about);
  };
  return (
    <div className="doc-card" data-testid="doc-card">
      <div className="doc-card-title">{t('document.card.title')}</div>
      {reason ? (
        <div className="doc-card-body doc-card-reason" data-testid="doc-card-reason">
          {reason}
        </div>
      ) : null}
      <div className="doc-card-body">{body()}</div>
      <div className="doc-card-actions">
        {ctx.openExternally ? (
          <button type="button" className="doc-btn" onClick={ctx.openExternally}>
            {t('document.openExternally')}
          </button>
        ) : null}
        <button type="button" className="doc-btn" onClick={ctx.revealInFolder}>
          {t('document.revealInFolder')}
        </button>
      </div>
    </div>
  );
}
