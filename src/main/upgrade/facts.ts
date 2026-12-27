// What the upgrade has to ask the disk (issue 2260): which repository a PM's
// folder is in, and when each PM was last used. Only reads, never throws, and
// says "nobody knows" where it cannot be read.
//
// "USED MOST RECENTLY", the rule for which of a project's PMs stays its PM, is
// the last thing said in its conversation, by the user or by the AI. Where that
// cannot be read, it is the newest moment written down in its jobs.
import fs from 'fs';
import { allJobs, type PmRecord } from '../../shared/pm';
import { projectFor } from '../pm/phone-name';
import type { WorkspaceState } from '../workspace/store';
import type { UpgradeFacts } from './change';
import { repoAt, type RepoLook } from './git-dirs';

export interface FactsDeps {
  /** the file of a card's conversation, or null */
  conversation(card: { providerId: string; folder: string; nativeId: string; workFolder?: string; filedUnder?: string }): string | null;
  repoAt?(folder: string): Promise<RepoLook>;
}

/** A conversation's end is looked for in this much of its file first, and then in more: one answer can be very long. */
const TAIL_BYTES = 1024 * 1024;
const MOST_BYTES = 64 * TAIL_BYTES;

interface Entry {
  type?: unknown;
  timestamp?: unknown;
  isSidechain?: unknown;
  operation?: unknown;
  content?: unknown;
}

/** Said by the user or the AI; also what the user typed while it was busy, which waits in the file as a queued prompt. */
const isSaid = (e: Entry): boolean =>
  ((e.type === 'user' || e.type === 'assistant') && e.isSidechain !== true) ||
  // a queued one that begins with a tag is the CLI's own
  (e.type === 'queue-operation' && e.operation === 'enqueue' && typeof e.content === 'string' && !e.content.startsWith('<'));

/** The time of the last thing said in a conversation file, or undefined. */
export async function lastSaidIn(file: string): Promise<string | undefined> {
  const fd = await fs.promises.open(file, 'r');
  try {
    const { size } = await fd.stat();
    for (let tail = TAIL_BYTES; ; tail *= 8) {
      const length = Math.min(size, tail);
      const buffer = Buffer.alloc(length);
      await fd.read(buffer, 0, length, size - length);
      const lines = buffer.toString('utf8').split('\n');
      for (let i = lines.length - 1; i >= 0; i--) {
        try {
          const e = JSON.parse(lines[i]) as Entry;
          if (isSaid(e) && isTime(e.timestamp)) {
            return new Date(e.timestamp).toISOString();
          }
        } catch {
          /* the line the tail begins in the middle of, or a last one that was cut off */
        }
      }
      if (length === size || tail >= MOST_BYTES) return undefined;
    }
  } finally {
    await fd.close();
  }
}

const isTime = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));

/** The newest moment written down in a PM's jobs, '' when there is none. */
export function lastInJobs(record: PmRecord | undefined): string {
  const times = allJobs(record).flatMap((j) => [
    j.startedAt,
    j.finishedAt,
    ...j.items.flatMap((i) => [...i.history.map((h) => h.at), ...i.sessions.map((s) => s.at), i.ending?.at]),
  ]);
  return times.reduce<string>((best, t) => (isTime(t) && new Date(t).toISOString() > best ? new Date(t).toISOString() : best), '');
}

export async function askTheDisk(state: Pick<WorkspaceState, 'sessions' | 'projects' | 'pmRecords'>, deps: FactsDeps): Promise<UpgradeFacts> {
  const repos = new Map<string, RepoLook>();
  const used = new Map<string, string>();
  const looked = new Map<string, Promise<RepoLook>>();
  await Promise.all(
    state.sessions
      .filter((s) => s.pm === true)
      .map(async (s) => {
        const { folder, providerId } = s.identity;
        const record = state.pmRecords.find((r) => r.cardId === s.id);
        if (!projectFor(state.projects, folder, allJobs(record).at(-1)?.project)) {
          if (!looked.has(folder)) looked.set(folder, (deps.repoAt ?? repoAt)(folder));
          repos.set(s.id, await looked.get(folder)!.catch((): RepoLook => ({ kind: 'unknown' })));
        }
        let said: string | undefined;
        for (const nativeId of [s.nativeSessionId, ...[...(s.nativeSessionLineage ?? [])].reverse()]) {
          if (!nativeId || said) continue;
          try {
            const file = deps.conversation({
              providerId,
              folder,
              nativeId,
              ...(s.workFolder ? { workFolder: s.workFolder } : {}),
              ...(s.filedUnder ? { filedUnder: s.filedUnder } : {}),
            });
            if (file) said = await lastSaidIn(file);
          } catch {
            /* nobody can say: its jobs do */
          }
        }
        used.set(s.id, said ?? lastInJobs(record));
      })
  );
  return { repos, used };
}
