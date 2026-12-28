// What the upgrade has to ask the disk (issue 2260): which repository a PM's
// folder is in. Only reads, never throws, and says "nobody knows" where it cannot
// be read.
import { allJobs } from '../../shared/pm';
import { projectFor } from '../pm/phone-name';
import type { PersistedSession, WorkspaceState } from '../workspace/store';
import { repoAt, type RepoLook } from './git-dirs';

/** PM card -> the repository its folder is in. A card whose project is known without asking is not in it. */
export type Repos = ReadonlyMap<string, RepoLook>;

export interface FactsDeps {
  repoAt?(folder: string): Promise<RepoLook>;
}

export async function askTheDisk(
  state: Pick<WorkspaceState, 'projects' | 'pmRecords'>,
  pms: readonly Pick<PersistedSession, 'id' | 'identity'>[],
  deps: FactsDeps
): Promise<Repos> {
  const looked = new Map<string, Promise<RepoLook>>();
  const repos = new Map<string, RepoLook>();
  await Promise.all(
    pms.map(async ({ id, identity: { folder } }) => {
      const record = state.pmRecords.find((r) => r.cardId === id);
      if (projectFor(state.projects, folder, allJobs(record).at(-1)?.project)) return;
      if (!looked.has(folder)) looked.set(folder, (deps.repoAt ?? repoAt)(folder));
      repos.set(id, await looked.get(folder)!.catch((): RepoLook => ({ kind: 'unknown' })));
    })
  );
  return repos;
}
