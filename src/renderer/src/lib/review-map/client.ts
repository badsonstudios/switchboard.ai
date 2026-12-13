// Building a Review map for a folder (issue 1116): read the change through the
// SAME two channels the Changes tab reads — `git.status` and `git.fileVersions`,
// so the map and the tab cannot disagree about what changed — then hand the
// texts to the worker.
//
// ⚠️ **FAIL-OPEN, AND IT IS THE §5.36 LITMUS.** Every way this can go wrong
// comes back as an answer the pane can SAY (`unavailable`, with a reason it can
// put into words), and nothing here touches the Changes tab. A file that cannot
// be read is drawn without functions rather than failing the map.
//
// ⚠️ **AND IT STOPS WHEN NOBODY IS WAITING (found in review).** Leaving the tab
// or pressing Draw again used to drop the answer but not the work: up to 150
// file reads and a worker holding every file's text ran on for as long as 30 s,
// and switching tabs a few times stacked them up. The pane's `AbortSignal` now
// stops handing out reads and terminates the worker.
import { answered } from '../../../../shared/ipc/refusal';
import { errorText } from '../../../../shared/error-text';
import type { GitStatusDto } from '../git-status';
import type { ComputeStats, FileInput } from './compute';
import { kindFromStatus, type MapNode } from './model';
import ReviewMapWorker from './review-map.worker?worker';

/** Files mapped at most. A spike sized for ~20; past this the rest are counted, not drawn. */
export const MAX_MAP_FILES = 150;
/**
 * How long the worker may take before the map gives up and says so. Above the
 * worker's own deadline (`compute.ts`), which answers with what it has first.
 */
const WORKER_TIMEOUT_MS = 30_000;
/** fileVersions reads in flight at once */
const READ_CONCURRENCY = 6;

/** Why there is no map, as a word the pane can translate. */
export type MapFailure = 'not-repo' | 'git' | 'timeout' | 'worker';

export type MapAnswer =
  | { kind: 'map'; map: MapNode; stats: ComputeStats & { readMs: number; totalMs: number }; omitted: number }
  | { kind: 'clean' }
  | { kind: 'unavailable'; why: MapFailure; detail?: string };

interface WorkerReply {
  ok: boolean;
  map?: MapNode;
  stats?: ComputeStats;
  error?: string;
}

const ABORTED: WorkerReply = { ok: false, error: 'aborted' };

/** Run the worker once; it is terminated on every way out, including an abort. */
function runWorker(files: FileInput[], signal?: AbortSignal): Promise<WorkerReply> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(ABORTED);
      return;
    }
    let worker: Worker;
    try {
      worker = new ReviewMapWorker();
    } catch (e) {
      resolve({ ok: false, error: errorText(e) });
      return;
    }
    const finish = (reply: WorkerReply): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      worker.terminate();
      resolve(reply);
    };
    const onAbort = (): void => finish(ABORTED);
    const timer = setTimeout(() => finish({ ok: false, error: 'timeout' }), WORKER_TIMEOUT_MS);
    signal?.addEventListener('abort', onAbort);
    worker.onmessage = (e: MessageEvent<WorkerReply>) => finish(e.data);
    worker.onerror = (e) => finish({ ok: false, error: e.message || 'worker error' });
    worker.postMessage({ files });
  });
}

async function readAll(
  folder: string,
  files: { path: string; kind: FileInput['kind'] }[],
  signal?: AbortSignal
): Promise<FileInput[]> {
  const out: FileInput[] = [];
  let next = 0;
  const one = async (): Promise<void> => {
    // an abort stops new reads; the few already in flight finish and are dropped
    while (next < files.length && !signal?.aborted) {
      const i = next++;
      const f = files[i];
      try {
        const v = answered(await window.switchboard.git.fileVersions(folder, f.path));
        out[i] =
          !v || v.skipped
            ? { ...f, original: '', modified: '', unread: true }
            : { ...f, original: v.original, modified: v.modified };
      } catch {
        out[i] = { ...f, original: '', modified: '', unread: true };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, files.length) }, one));
  return out;
}

/**
 * Build the map of `folder`'s uncommitted change. Never throws. After an abort
 * the answer is meaningless and the caller is expected to have stopped
 * listening; it is still an answer, so nothing awaits for ever.
 */
export async function buildMapFor(folder: string, signal?: AbortSignal): Promise<MapAnswer> {
  const t0 = performance.now();
  let status: GitStatusDto | undefined;
  try {
    status = answered(await window.switchboard.git.status(folder, false)) as GitStatusDto | undefined;
  } catch (e) {
    return { kind: 'unavailable', why: 'git', detail: errorText(e) };
  }
  if (!status) return { kind: 'unavailable', why: 'git' };
  if (status.unreadable) return { kind: 'unavailable', why: 'git', detail: status.unreadable };
  if (!status.isRepo) return { kind: 'unavailable', why: 'not-repo' };
  // status runs with --untracked-files=all, so every entry is a file
  const changed = status.files
    .map((f) => ({ path: f.path, kind: kindFromStatus(f) }))
    .sort((a, b) => a.path.localeCompare(b.path));
  if (changed.length === 0) return { kind: 'clean' };
  const mapped = changed.slice(0, MAX_MAP_FILES);
  const inputs = await readAll(folder, mapped, signal);
  const readMs = performance.now() - t0;
  const reply = await runWorker(inputs, signal);
  if (!reply.ok || !reply.map || !reply.stats) {
    return reply.error === 'timeout'
      ? { kind: 'unavailable', why: 'timeout' }
      : { kind: 'unavailable', why: 'worker', detail: reply.error };
  }
  return {
    kind: 'map',
    map: reply.map,
    stats: { ...reply.stats, readMs, totalMs: performance.now() - t0 },
    omitted: changed.length - mapped.length,
  };
}
