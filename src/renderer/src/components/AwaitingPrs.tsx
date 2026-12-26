// The Awaiting PRs block under Needs you, at the top of the Sessions list (issue
// 2250, DESIGN 5.40 part E): the pull requests that wait on the user. Which ones,
// and how the app knows, is in `lib/awaiting-prs`.
//
// A block of its own, because a pull request has no countdown and is not urgent
// in the same way: it is drawn calmer, and gives its room to Needs you first
// (`needs-you.css`). A line opens the pull request, as its worktree's label does.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { useAwaitingPrs, type KnownPrs } from '../lib/awaiting-prs';
import { LineWho } from './NeedsYou';
import '../theme/needs-you.css';

export function AwaitingPrs(props: {
  known: KnownPrs | undefined;
  /** the label's own way to open one; without it there is nothing to click, and no block */
  onOpen: ((url: string) => void) | undefined;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const lines = useAwaitingPrs(props.known);
  const { onOpen } = props;
  if (!onOpen || lines.length === 0) return null;
  return (
    <section className="apr" data-awaiting-prs={lines.length} aria-label={t('awaitingPrs.title')}>
      <h2 className="ny-head">{t('awaitingPrs.heading', { count: lines.length })}</h2>
      <ul className="ny-list">
        {lines.map((l) => {
          const says = t(l.draft ? 'awaitingPrs.lineDraft' : 'awaitingPrs.line', {
            project: l.project.name,
            name: l.name,
            number: l.number,
          });
          return (
            <li key={l.url}>
              <button
                type="button"
                className="apr-line"
                data-awaiting-pr={l.number}
                title={says}
                aria-label={says}
                onClick={() => onOpen(l.url)}
              >
                <LineWho project={l.project} name={l.name} />
                <span className="apr-number" data-awaiting-pr-number>
                  {t(l.draft ? 'awaitingPrs.draft' : 'awaitingPrs.number', { number: l.number })}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
