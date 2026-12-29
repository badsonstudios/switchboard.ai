// How a project stands, on its row in the Sessions list (issue 2256): "1 needs
// you · 3 working", "calm", "idle". With several PMs it is all of them added up
// (issue 2353): `useProjectStands` is the one that counts; this only says it. It
// says the same folded and open, so folding a project hides nothing that calls
// the user, in whichever look. Folded it says one thing more: that a PM out of
// sight has replied, which is no "needs you" and in no count.
//
// It reads its own slice, so an item that moves redraws these words and not the
// list around them.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { countedJobs, countsOf } from '../../../shared/pm-board';
import { CallDot, CallsPeek, CallWord } from './CallCounts';
import { shownStatusOf, useProjectStands } from '../lib/pm-records';
import { standsWords, summaryWords } from '../lib/pm-view';
import { sessionStore } from '../store/session-store';
import '../theme/pm-board.css';
import '../theme/project-row.css';

const subscribe = (cb: () => void): (() => void) => sessionStore.subscribe(cb);

export function ProjectSummary(props: { projectId: string; name: string; id: string; folded: boolean }): React.JSX.Element {
  const { t } = useTranslation();
  const { stands: s, called, pms, waiting } = useProjectStands(props.projectId);
  const replied = React.useSyncExternalStore(subscribe, () => (props.folded ? pms.filter((p) => shownStatusOf(p.cardId) === 'done').length : 0));
  const words = [
    ...standsWords(t, s),
    ...(replied > 0 ? [{ key: 'replied', tone: 'done', text: t('projects.stands.replied', { n: replied }) }] : []),
  ];
  // in full, by the stages, and what the jobs are; each PM by its name when there are several
  const titles = new Map(pms.length > 1 ? sessionStore.getState().sessions.map((x) => [x.id, x.title]) : []);
  const hint = pms
    .map(({ cardId, record }) => {
      const jobs = countedJobs(record);
      if (jobs.length === 0) return '';
      const counts = summaryWords(t, countsOf(jobs, waiting)).map((w) => w.text).join(t('pmBoard.row.join'));
      const name = titles.get(cardId);
      return [...(name ? [name] : []), counts, ...jobs.map((j) => j.text)].join('\n');
    })
    .filter((x) => x !== '')
    .join('\n\n');
  return (
    <>
      <span id={props.id} data-project-summary={s.word ?? 'counts'} title={hint || undefined}>
        {words.map((w, i) => (
          <React.Fragment key={w.key}>
            {i > 0 && <CallDot />}
            <CallWord
              word={w.key}
              text={w.text}
              called={called}
              data-tone={w.tone}
              data-project-need={w.key === 'needs' ? s.needs : undefined}
              data-project-working={w.key === 'working' ? s.working : undefined}
            />
          </React.Fragment>
        ))}
      </span>
      <CallsPeek called={called} of={props.name} />
    </>
  );
}
