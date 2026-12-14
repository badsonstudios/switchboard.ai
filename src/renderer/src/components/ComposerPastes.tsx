// The folded pastes in the prompt box, as chips under it (issue 1661).
//
// The box itself is a plain textarea, so a folded paste is a TOKEN in it
// (`[Pasted text #1 · 240 lines]`): ordinary text, which is why the box sizes
// and scales exactly as before. A token in a textarea cannot be clicked, so
// each paste also gets a chip here, in the strip the attachment chips use,
// with the two things a person wants to do with it:
//
//   - Expand: the full text goes back into the box, in the token's place, to
//     read or edit. One click from the full text, as the issue asks.
//   - Remove: the token goes, and with it the paste.
//
// The chip's tooltip is the paste's first line, so which paste is which is
// visible without expanding it.
//
// Same rule as `ComposerAttachments`: the row is only there when there are
// chips, so a box with no folded paste is exactly the box that shipped before.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { pasteLines, type FoldedPaste } from '../lib/paste-fold';

/** how much of a paste's first line the tooltip shows */
const PREVIEW_CHARS = 120;

function preview(text: string): string {
  const first = text.split('\n').find((l) => l.trim() !== '') ?? '';
  return first.length > PREVIEW_CHARS ? `${first.slice(0, PREVIEW_CHARS)}…` : first;
}

const smallButton: React.CSSProperties = {
  background: 'transparent',
  border: 'none',
  color: 'var(--muted)',
  cursor: 'pointer',
  fontSize: 10,
  lineHeight: 1,
  padding: '2px 3px',
  flexShrink: 0,
  fontFamily: 'var(--font-ui)',
};

export function ComposerPastes({
  pastes,
  onExpand,
  onRemove,
}: {
  /** the pastes whose token is in the box, in the order they appear */
  pastes: readonly FoldedPaste[];
  onExpand: (paste: FoldedPaste) => void;
  onRemove: (paste: FoldedPaste) => void;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  if (pastes.length === 0) return null;
  return (
    <div
      role="group"
      aria-label={t('pasteFold.stripLabel')}
      data-composer-pastes=""
      style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}
    >
      {pastes.map((p) => {
        const label = t('pasteFold.chip', { n: p.id, lines: pasteLines(p.text) });
        return (
          <span
            key={p.id}
            data-composer-paste={String(p.id)}
            // a control, like the buttons in it: not text to select
            data-select="none"
            title={preview(p.text)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              maxInlineSize: 260,
              padding: '2px 4px 2px 6px',
              border: '1px solid var(--border)',
              borderRadius: 'var(--radius-chip)',
              background: 'var(--panel)',
            }}
          >
            <span
              style={{
                fontSize: 10,
                color: 'var(--muted)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                minInlineSize: 0,
              }}
            >
              {label}
            </span>
            <button
              type="button"
              data-paste-expand=""
              onClick={() => onExpand(p)}
              aria-label={t('pasteFold.expandName', { label })}
              title={t('pasteFold.expandHint')}
              style={{ ...smallButton, textDecoration: 'underline' }}
            >
              {t('pasteFold.expand')}
            </button>
            <button
              type="button"
              data-paste-remove=""
              onClick={() => onRemove(p)}
              aria-label={t('pasteFold.remove', { label })}
              title={t('pasteFold.remove', { label })}
              style={{ ...smallButton, fontSize: 11 }}
            >
              {t('feedView.attach.removeIcon')}
            </button>
          </span>
        );
      })}
    </div>
  );
}
