// The one line a diff shows instead of a file it did not load (#1655).
//
// ⚠️ **IT SAYS THE FILE CHANGED AND HOW BIG IT IS, AND NEVER PRETENDS THERE IS
// NOTHING TO SEE (P9).** Main answers `skipped` for a side over
// `MAX_DIFF_FILE_BYTES` or one that is not text, and both texts are then empty —
// an empty Monaco diff would read as "no changes", the confident wrong answer.
//
// Its own component, and not inline in `MonacoDiff`, so it is testable without
// the editor: jsdom cannot build a Monaco diff, and the notice is the part of
// this item a reader actually sees.
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { DiffSkip } from '../../../shared/file-versions';
import { formatBytes } from '../lib/format-bytes';

/** The sentence, by reason and by side. */
function sentenceKey(skip: DiffSkip): string {
  if (skip.reason === 'binary') return 'diff.skippedBinary';
  return skip.side === 'original' ? 'diff.skippedTooLargeEarlier' : 'diff.skippedTooLarge';
}

export function DiffSkipNotice(props: {
  skip: DiffSkip;
  /** the file as git names it, for the button's label */
  file: string;
  /**
   * Open it outside switchboard, or absent for no button.
   *
   * ⚠️ ABSENT IS A DECISION, NOT A GAP: a commit's file is not the one on disk,
   * and a deleted file is not on disk at all, so a button there would do
   * nothing — a control that does nothing is worse than no control.
   */
  onOpen?: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <div
      className="diff-skip-notice"
      data-testid="diff-skip-notice"
      data-reason={props.skip.reason}
      role="status"
      style={{
        flex: 1,
        minInlineSize: 0,
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'baseline',
        alignContent: 'flex-start',
        gap: 8,
        padding: '6px 8px 7px 24px',
        color: 'var(--muted)',
        fontSize: 11,
      }}
    >
      <span className="diff-skip-text">
        {t(sentenceKey(props.skip), { size: formatBytes(props.skip.bytes) })}
      </span>
      {props.onOpen && (
        <button
          type="button"
          className="diff-btn"
          data-testid="diff-skip-open"
          title={t('diff.skippedOpenHint', { file: props.file })}
          onClick={props.onOpen}
        >
          {t('diff.skippedOpen')}
        </button>
      )}
    </div>
  );
}
