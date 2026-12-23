// Where a finished build's notes are said on the project card (issue 2175).
//
// A build that skipped a step ("Not copied: .env is not in the main folder")
// stays as a `noted` job until somebody dismisses it (#1709). It used to be a
// card of its own, which read as a second copy of a worktree already drawn
// above it. Three places now, decided here and drawn by the card:
//
//   shared  the same warning on two or more of the project's worktrees: said
//           once, on the project's header
//   own     the rest, in ONE place per worktree (`NotePlace`, the card's
//           answer): its box, or the row of a worker session in it when it has
//           no box, or what those rows are folded into
//   cards   a job that still needs a card: one being built, one that failed,
//           or a noted one whose worktree is not drawn (hidden, for one)
import { pathKey, warningKey, type WorktreeJob, type WorktreeWarning } from '../../../shared/projects';

export interface WorktreeNote {
  key: string;
  warning: WorktreeWarning;
  /** the builds it came from, by their worktrees' names: one for `own`, more for `shared` */
  from: Array<{ jobId: string; name: string }>;
  /** say which worktrees it is about: the place it stands in does not */
  named: boolean;
}

export interface NotePlace {
  /** what the button is found by; one place can hold several worktrees' notes */
  at: string;
  /** it is not the worktree's own box or row, so the note has to name it */
  away?: boolean;
}

/** What the card knows about a worktree, by its `pathKey`. */
export interface NotesCard {
  /** where its notes go; undefined when it is not drawn */
  placeOf: (key: string) => NotePlace | undefined;
  /** what it is called now: its branch can have changed since it was made */
  nameOf: (key: string) => string | undefined;
}

export interface SortedNotes {
  shared: WorktreeNote[];
  /** by `NotePlace.at` */
  own: ReadonlyMap<string, WorktreeNote[]>;
  cards: WorktreeJob[];
}

/** The worktree a job is about, as the project's list spells it. */
const keyOf = (j: WorktreeJob): string => pathKey(j.key ?? j.path);

export function sortNotes(jobs: readonly WorktreeJob[], card: NotesCard): SortedNotes {
  const all = new Map<string, WorktreeNote>();
  for (const j of jobs) {
    if (j.phase !== 'noted') continue;
    for (const warning of j.warnings) {
      const key = warningKey(warning);
      const note = all.get(key) ?? { key, warning, from: [], named: false };
      // a copy list naming a file twice is still one worktree
      if (!note.from.some((f) => f.jobId === j.id)) {
        note.from.push({ jobId: j.id, name: card.nameOf(keyOf(j)) ?? j.branch });
      }
      note.named = note.from.length > 1;
      all.set(key, note);
    }
  }
  const own = new Map<string, WorktreeNote[]>();
  const cards: WorktreeJob[] = [];
  for (const j of jobs) {
    if (j.phase !== 'noted') {
      cards.push(j);
      continue;
    }
    const mine = [...all.values()].filter((n) => n.from.length === 1 && n.from[0].jobId === j.id);
    if (mine.length === 0) continue;
    const place = card.placeOf(keyOf(j));
    if (place) {
      own.set(place.at, [...(own.get(place.at) ?? []), ...mine.map((n) => ({ ...n, named: !!place.away }))]);
    } else cards.push({ ...j, warnings: mine.map((n) => n.warning) });
  }
  return { shared: [...all.values()].filter((n) => n.from.length > 1), own, cards };
}

/** What dismissing these notes asks of main: each build, and which of its warnings. */
export function dismissals(notes: readonly WorktreeNote[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const n of notes) for (const f of n.from) out.set(f.jobId, [...(out.get(f.jobId) ?? []), n.key]);
  return out;
}
