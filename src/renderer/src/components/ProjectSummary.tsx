// How a project stands, on its row in the Sessions list (issue 2256): "1 needs
// you · 3 working", "calm", "idle". With several PMs it is all of them added up
// (issue 2353): `useProjectStands` is the one that counts; this only says it. It
// says the same folded and open, so folding a project hides no session that needs
// the user, in whichever look.
//
// It reads its own slice, so an item that moves redraws these words and not the
// list around them.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { countedJobs, countsOf, needingOf } from '../../../shared/pm-board';
import { useProjectStands } from '../lib/pm-records';
import { summaryWords } from '../lib/pm-view';
import { sessionStore } from '../store/session-store';
import '../theme/pm-board.css';
import '../theme/project-row.css';

export function ProjectSummary(props: { projectId: string; id: string }): React.JSX.Element {
  const { t } = useTranslation();
  const { stands: s, pms, waiting } = useProjectStands(props.projectId);
  const words: Array<{ key: string; tone?: string; text: string }> = [
    ...(s.needs > 0 ? [{ key: 'needs', tone: 'needs', text: t('projects.stands.needs', { n: s.needs }) }] : []),
    ...(s.paused ? [{ key: 'paused', text: t('projects.stands.paused') }] : []),
    ...(s.pausedPms > 0 ? [{ key: 'pausedPms', text: t('projects.stands.pausedPms', { n: s.pausedPms }) }] : []),
    ...(s.working > 0 ? [{ key: 'working', tone: 'working', text: t('projects.stands.working', { n: s.working }) }] : []),
    ...(s.word ? [{ key: s.word, ...(s.word === 'working' ? { tone: 'working' } : {}), text: t(`projects.stands.${s.word === 'working' ? 'busy' : s.word}`) }] : []),
  ];
  // in full, by the stages, and what the jobs are; each PM by its name when there are several
  const titles = new Map(pms.length > 1 ? sessionStore.getState().sessions.map((x) => [x.id, x.title]) : []);
  const hint = pms
    .map(({ cardId, record, needy }) => {
      const jobs = countedJobs(record);
      if (jobs.length === 0) return '';
      const counts = summaryWords(t, countsOf(jobs, needingOf(waiting, needy))).map((w) => w.text).join(t('pmBoard.row.join'));
      const name = titles.get(cardId);
      return [...(name ? [name] : []), counts, ...jobs.map((j) => j.text)].join('\n');
    })
    .filter((x) => x !== '')
    .join('\n\n');
  return (
    <span id={props.id} data-project-summary={s.word ?? 'counts'} title={hint || undefined}>
      {words.map((w, i) => (
        <React.Fragment key={w.key}>
          {i > 0 && <span className="pm-dot">{t('pmBoard.row.join')}</span>}
          <span
            data-tone={w.tone}
            data-project-need={w.key === 'needs' ? s.needs : undefined}
            data-project-working={w.key === 'working' ? s.working : undefined}
          >
            {w.text}
          </span>
        </React.Fragment>
      ))}
    </span>
  );
}
