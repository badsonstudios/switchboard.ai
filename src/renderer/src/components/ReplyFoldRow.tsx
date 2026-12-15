// Folding a whole reply under its prompt (issue 1609). The rules are
// `lib/reply-folds.ts`; the state and the wiring `lib/use-reply-folds.tsx`.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { FeedExpander } from '../extensibility/feed-blocks';
import { GutterMark } from './ToolIcon';
import '../theme/reply-fold.css';

/** what marks the row, for a test or a stylesheet to find it by */
export const REPLY_FOLD_ATTR = 'data-reply-fold';

const CHIP: React.CSSProperties = {
  background: 'var(--chip)',
  border: '1px solid var(--border)',
  borderRadius: 'var(--radius-chip)',
  color: 'var(--text)',
  fontFamily: 'var(--font-ui)',
  fontSize: 9.5,
  padding: '1px 8px',
  cursor: 'pointer',
  whiteSpace: 'nowrap',
};

/**
 * The fold control under one of your prompts, and the folded reply's row.
 *
 * ONE ELEMENT FOR BOTH, deliberately: folding swaps what the buttons say, not
 * which buttons they are, so the keyboard stays on the control it pressed.
 *
 *  - Shown reply: no height at all, and a bar of two chips that appears over
 *    the prompt's lower edge on hover (`reply-fold.css`): **Fold reply** and
 *    **Fold all earlier replies**.
 *  - Folded reply: one row, "Reply · 14 steps, 3 files changed", with how many
 *    calls failed in red, and **Unfold all** on hover.
 *
 * A sibling AFTER the prompt's block, never inside it: the prompt's own
 * rendering is not this component's business, and a find jump or the keyboard
 * walk resolves a block by its element, which this is not (no
 * `data-feed-block`, no seq).
 *
 * Both buttons are stops on the conversation's arrow-key walk and take no Tab
 * stop, as every control in the conversation does (`lib/feed-keys.ts`). The
 * toggle is a real expander: `aria-expanded` says whether the reply is shown.
 *
 * Memoised on primitives, for #716's reason: a streamed chunk re-renders the
 * list, and a row that has not changed must cost nothing.
 */
export const ReplyFoldRow = React.memo(function ReplyFoldRow(props: {
  /** the prompt's seq */
  head: number;
  folded: boolean;
  /** false for the latest reply, which never folds */
  canFold: boolean;
  steps: number;
  files: number;
  failed: number;
  /** how many blocks the reply holds */
  size: number;
  /** is there an earlier reply to fold? */
  canFoldAll: boolean;
  onToggle: (head: number) => void;
  onFoldAll: () => void;
  onUnfoldAll: () => void;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const { folded } = props;
  if (!props.canFold && !props.canFoldAll) return null;
  const counts = [
    props.steps > 0
      ? t('feedView.replyFold.steps', { count: props.steps })
      : t('feedView.replyFold.messages', { count: props.size }),
    props.files > 0 ? t('feedView.replyFold.files', { count: props.files }) : '',
  ]
    .filter(Boolean)
    .join(t('feedView.fold.join'));
  return (
    <div
      className="reply-fold"
      {...{ [REPLY_FOLD_ATTR]: String(props.head) }}
      data-reply-fold-folded={folded ? '' : undefined}
    >
      {/* the gutter every row reserves; a folded reply is a row */}
      {folded && <GutterMark icon={null} dot={false} />}
      <div className="reply-fold-bar">
        {props.canFold && (
          <FeedExpander
            open={!folded}
            onToggle={() => props.onToggle(props.head)}
            title={folded ? t('feedView.replyFold.unfoldHint') : t('feedView.replyFold.foldHint')}
            style={
              folded
                ? {
                    display: 'flex',
                    gap: 6,
                    alignItems: 'baseline',
                    flex: 1,
                    minInlineSize: 0,
                    padding: '3px 8px',
                    border: '1px dashed var(--border)',
                    borderRadius: 'var(--radius-chip)',
                    fontFamily: 'var(--font-mono)',
                    fontSize: 10.5,
                    color: 'var(--muted)',
                    cursor: 'pointer',
                  }
                : CHIP
            }
          >
            {folded ? (
              <>
                <span style={{ fontSize: 8 }}>{t('feedView.fold.caretClosed')}</span>
                <span style={{ color: 'var(--prompt-cap)', fontWeight: 600, flexShrink: 0 }}>
                  {t('feedView.replyFold.title')}
                </span>
                <span
                  data-reply-fold-count
                  style={{ minInlineSize: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                >
                  {counts}
                </span>
                {/* NOTHING IS HIDDEN FOR GOOD: a failure inside is on the row */}
                {props.failed > 0 && (
                  <span data-reply-fold-failed style={{ color: 'var(--status-crashed-ink)', fontWeight: 700, flexShrink: 0 }}>
                    {t('feedView.replyFold.failed', { count: props.failed })}
                  </span>
                )}
              </>
            ) : (
              t('feedView.replyFold.fold')
            )}
          </FeedExpander>
        )}
        {(folded || props.canFoldAll) && (
          <button
            type="button"
            data-reply-fold-all={folded ? 'unfold' : 'fold'}
            tabIndex={-1}
            title={folded ? undefined : t('feedView.replyFold.foldAllHint')}
            onClick={folded ? props.onUnfoldAll : props.onFoldAll}
            style={CHIP}
          >
            {folded ? t('feedView.replyFold.unfoldAll') : t('feedView.replyFold.foldAll')}
          </button>
        )}
      </div>
    </div>
  );
});
