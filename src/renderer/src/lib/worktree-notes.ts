// Where a finished build's notes are said on the project's row (issue 2175).
//
// A build that skipped a step ("Not copied: .env is not in the main folder")
// stays as a `noted` job until somebody dismisses it (#1709). It used to be a
// card of its own, which read as a second worktree. Two places now, decided here
// and drawn by the row:
//
//   notes   behind the "notes" button on the project's row, the same warning
//           once, each with the worktrees it is about
//   cards   a job that still needs a line of its own: one being built, one that
//           failed, or a noted one whose worktree git does not list
import { pathKey, warningKey, type WorktreeJob, type WorktreeWarning } from '../../../shared/projects';

export interface WorktreeNote {
  key: string;
  warning: WorktreeWarning;
  /** the builds it came from, by their worktrees' names */
  from: Array<{ jobId: string; name: string }>;
}

export interface SortedNotes {
  notes: WorktreeNote[];
  cards: WorktreeJob[];
}

/** `nameOf`: what a worktree is called now, by its `pathKey`; its branch can have changed since it was made. */
export function sortNotes(jobs: readonly WorktreeJob[], nameOf: (key: string) => string | undefined): SortedNotes {
  const notes = new Map<string, WorktreeNote>();
  const cards: WorktreeJob[] = [];
  for (const j of jobs) {
    const name = j.phase === 'noted' ? nameOf(pathKey(j.key ?? j.path)) : undefined;
    if (name === undefined) {
      cards.push(j);
      continue;
    }
    for (const warning of j.warnings) {
      const key = warningKey(warning);
      const note = notes.get(key) ?? { key, warning, from: [] };
      // a copy list naming a file twice is still one worktree
      if (!note.from.some((f) => f.jobId === j.id)) note.from.push({ jobId: j.id, name });
      notes.set(key, note);
    }
  }
  return { notes: [...notes.values()], cards };
}

/** What dismissing these notes asks of main: each build, and which of its warnings. */
export function dismissals(notes: readonly WorktreeNote[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const n of notes) for (const f of n.from) out.set(f.jobId, [...(out.get(f.jobId) ?? []), n.key]);
  return out;
}
