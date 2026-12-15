// What is inside a submodule, as the Changes tab draws it (issue 1615).
//
// The superproject's `git status` reports a changed submodule as ONE row — a
// gitlink, carrying a `submodule` field — and nothing from inside it. Expanding
// that row asks main for the submodule's own changes (`git:submodule`), which
// `GitService.submoduleChanges` reads through the same #776 guard as the
// superproject. This module is the renderer's half: the wire shape, the one
// decision about what the expanded row SAYS, and the path arithmetic that turns
// a file inside the submodule into the superproject path a diff asks for.
//
// PURE — no React, no bridge — for the reason every `lib/` module in this area
// is: the rules are testable as rules rather than through a mounted sidebar.
import type { GitFileDto, GitFileStatsDto, GitStatusDto } from './git-status';

/** `git:submodule`'s answer as it crosses the wire. A BRAND, not a validation. */
export type GitSubmoduleDto =
  | ({ state: 'files'; files: GitFileDto[]; stats?: Record<string, GitFileStatsDto> } & SubmodulePointerDto)
  | ({ state: 'uninitialised' } & SubmodulePointerDto)
  | { state: 'unreadable'; reason: string };

export interface SubmodulePointerDto {
  /** present only when the submodule's commit differs from what HEAD records */
  pointer?: { from: string | null; to: string };
}

/** What the expanded row draws, as one decision. */
export type SubmodulePaneState =
  | { kind: 'loading' }
  | { kind: 'unreadable'; reason: string }
  | { kind: 'uninitialised'; pointer?: { from: string | null; to: string } }
  | { kind: 'files'; status: GitStatusDto; pointer?: { from: string | null; to: string } };

/**
 * Turn an answer (or its absence) into what to draw.
 *
 * ⚠️ **AN ANSWER THAT DOES NOT HAVE THE SHAPE IS "COULD NOT READ", NEVER
 * "NOTHING CHANGED".** The channel is `Promise<unknown>` (#650) and a refusal or
 * a renderer/main mismatch must not draw as a clean submodule — that is the
 * confident wrong answer this whole area keeps being corrected for.
 */
export function submodulePaneState(answer: unknown, fallbackReason: string): SubmodulePaneState {
  if (answer === undefined) return { kind: 'loading' };
  if (answer === null || typeof answer !== 'object') return { kind: 'unreadable', reason: fallbackReason };
  const a = answer as Partial<GitSubmoduleDto>;
  if (a.state === 'unreadable') {
    const reason = (a as { reason?: unknown }).reason;
    return { kind: 'unreadable', reason: typeof reason === 'string' && reason !== '' ? reason : fallbackReason };
  }
  const pointer = pointerOf(a as SubmodulePointerDto);
  if (a.state === 'uninitialised') return pointer ? { kind: 'uninitialised', pointer } : { kind: 'uninitialised' };
  if (a.state === 'files' && Array.isArray((a as { files?: unknown }).files)) {
    const files = (a as { files: GitFileDto[] }).files;
    const stats = (a as { stats?: Record<string, GitFileStatsDto> }).stats;
    const status: GitStatusDto = { isRepo: true, files, ...(stats ? { stats } : {}) };
    return pointer ? { kind: 'files', status, pointer } : { kind: 'files', status };
  }
  return { kind: 'unreadable', reason: fallbackReason };
}

function pointerOf(a: SubmodulePointerDto): { from: string | null; to: string } | undefined {
  const p = a.pointer;
  if (!p || typeof p.to !== 'string' || (p.from !== null && typeof p.from !== 'string')) return undefined;
  return { from: p.from, to: p.to };
}

/**
 * Does this row open to what is inside it?
 *
 * A submodule, and one INSIDE the session's folder. A session rooted in a
 * subdirectory sees the rest of the repository's changes as `../…` paths (git's
 * `status.relativePaths`), and main reads only below the folder it was given —
 * so such a row stays a plain row rather than opening to "not a submodule",
 * which would be a confident wrong answer (found in review).
 */
export function isExpandableSubmodule(file: GitFileDto): boolean {
  return file.submodule !== undefined && !file.path.startsWith('../');
}

/** A commit id as a row can hold it: git's own seven-character short form. */
export function shortSha(sha: string): string {
  return sha.slice(0, 7);
}

/** The superproject path of a file inside a submodule — what a diff asks main for. */
export function inSubmodule(subPath: string, file: string): string {
  return `${subPath}/${file}`;
}

/**
 * Is this path a file INSIDE one of the changed submodules this status lists?
 *
 * The Changes tab forgets a remembered selection whose path is no longer in the
 * changed list (#562). A file inside a submodule is never in that list — the
 * superproject lists only the submodule's own row — so without this a refresh
 * would drop the file the reader had open.
 */
export function insideChangedSubmodule(path: string, status: GitStatusDto | null | undefined): boolean {
  return (status?.files ?? []).some((f) => f.submodule !== undefined && path.startsWith(`${f.path}/`));
}
