// The one line a diff shows instead of a file it did not load (#1655).
//
// ⚠️ **IT SAYS THE FILE CHANGED AND HOW BIG IT IS, AND NEVER PRETENDS THERE IS
// NOTHING TO SEE (P9).** Main answers `skipped` for a side over
// `MAX_DIFF_FILE_BYTES` or one that is not text, and both texts are then empty —
// an empty Monaco diff would read as "no changes", the confident wrong answer.
// #1744 added a working file that exists but could not be read (locked,
// permission denied) and a path that is not a file: those say so, with no size,
// where they used to be drawn as a deletion.
//
// Its own component, and not inline in `MonacoDiff`, so it is testable without
// the editor: jsdom cannot build a Monaco diff, and the notice is the part of
// this item a reader actually sees.
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { DiffSkip } from '../../../shared/file-versions';
import { formatBytes } from '../lib/format-bytes';

/** The sentence, by reason and by side. */
function sentence(skip: DiffSkip, t: TFunction): string {
  // #1744: a file that exists and could not be read, and a path that is not a
  // file at all. No size: there is none to give, and a guessed one would be a lie.
  if (!('bytes' in skip)) {
    return t(skip.reason === 'unreadable' ? 'diff.skippedUnreadable' : 'diff.skippedNotAFile');
  }
  const size = formatBytes(skip.bytes);
  if (skip.reason === 'binary') return t('diff.skippedBinary', { size });
  return t(skip.side === 'original' ? 'diff.skippedTooLargeEarlier' : 'diff.skippedTooLarge', { size });
}

/**
 * Is there a file on disk that Open externally could hand to the shell?
 *
 * Only the disk side (a commit's earlier version is not on disk), and only for a
 * file that was too large or binary. #1744: not for one that could not be read
 * or is not a file. A denied file is denied to the app the shell would pick too,
 * a locked one is already open in the program holding it, and a pipe or a
 * device is not something to hand to the shell at all.
 */
export function skipHasFileToOpen(skip: DiffSkip): boolean {
  return skip.side === 'modified' && (skip.reason === 'too-large' || skip.reason === 'binary');
}

/**
 * Is reading it again worth a button (issue 1780)?
 *
 * Only for a file that could not be read: a lock or a permission goes away on
 * its own. Too large, binary and not-a-file would answer the same again.
 */
export function skipCanRetry(skip: DiffSkip): boolean {
  return skip.reason === 'unreadable';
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
  /**
   * Read the file again, or absent for no button (issue 1780).
   *
   * Only for "could not be read": a lock or a permission is the one reason
   * here that goes away on its own, and nothing watches the folder to notice
   * when it does. The Changes list can be clicked again for this; the
   * all-changes panel and a file's own diff panel have no row to click, so
   * without this their notice stayed until the panel was reopened. A file too
   * large, binary or not a file at all would answer the same again, so those
   * get no button — a control that does nothing is worse than no control.
   */
  onRetry?: () => void;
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
        {sentence(props.skip, t)}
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
      {props.onRetry && (
        <button
          type="button"
          className="diff-btn"
          data-testid="diff-skip-retry"
          title={t('diff.skippedRetryHint', { file: props.file })}
          onClick={props.onRetry}
        >
          {t('diff.skippedRetry')}
        </button>
      )}
    </div>
  );
}
