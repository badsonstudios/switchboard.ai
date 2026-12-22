// "This file isn't shown here": the name, the size and two ways out (§5.30).
//
// The body of the `editor-file-card` view, for a binary and for the types whose
// text is not worth reading.
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { EditorViewContext } from '../extensibility/contributions';
import { baseName, extensionOf } from '../lib/document-kind';
import { formatBytes } from '../lib/format-bytes';

export function FileCard(props: { ctx: EditorViewContext }): React.JSX.Element {
  const { t } = useTranslation();
  const { ctx } = props;
  const name = baseName(ctx.path);
  const extension = extensionOf(ctx.path);
  const size = formatBytes(ctx.size);
  return (
    <div className="doc-card" data-testid="doc-card">
      <div className="doc-card-title">{t('document.card.title')}</div>
      <div className="doc-card-body">
        {extension
          ? t('document.card.body', { name, type: extension.toUpperCase(), size })
          : t('document.card.bodyUnknown', { name, size })}
      </div>
      <div className="doc-card-actions">
        <button type="button" className="doc-btn" onClick={ctx.openExternally}>
          {t('document.openExternally')}
        </button>
        <button type="button" className="doc-btn" onClick={ctx.revealInFolder}>
          {t('document.revealInFolder')}
        </button>
      </div>
    </div>
  );
}
