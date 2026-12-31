// The models Codex offers, with the effort levels of each (issue 2344), for a PM
// that starts a worker session on it by name. A session tells the levels of the
// model it is on only (`configOptions`), and there may be no Codex session at
// all; `model/list` of `codex app-server` tells all of them, with no session, no
// turn and no tokens (asked once: `spike/findings/2344-codex-models.md`).
//
// Its `id` is the value the ACP adapter takes for `model`, and its
// `reasoningEffort` the one for `reasoning_effort` (adapter 2.18.0, read).
import type { StartOffer } from '../../../shared/models';
import { askAppServer } from './codex-app-server';
import { cachedCodexRead, type CodexReadDeps } from './cached-read';
import { codexInstalled } from './codex-detect';

/** Several starts in one breath read it once. */
export const MODELS_TTL_MS = 60_000;

/** The offers in a `model/list` result; undefined when none can be read. One Codex hides from its own list is left out. */
export function parseCodexModels(result: Record<string, unknown>): StartOffer[] | undefined {
  if (!Array.isArray(result.data)) return undefined;
  const out: StartOffer[] = [];
  for (const entry of result.data as unknown[]) {
    if (!entry || typeof entry !== 'object') continue;
    const m = entry as Record<string, unknown>;
    if (typeof m.id !== 'string' || !m.id || m.hidden === true) continue;
    const levels = Array.isArray(m.supportedReasoningEfforts) ? (m.supportedReasoningEfforts as unknown[]) : [];
    const efforts = levels
      .map((l) => (l && typeof l === 'object' ? (l as Record<string, unknown>).reasoningEffort : undefined))
      .filter((l): l is string => typeof l === 'string' && l !== '');
    out.push({ value: m.id, efforts });
  }
  return out.length > 0 ? out : undefined;
}

/** Never rejects; `undefined` = Codex could not be asked now. That is not kept: the user may just have signed in. */
export function createCodexModelsReader(deps: CodexReadDeps = {}): () => Promise<StartOffer[] | undefined> {
  return cachedCodexRead({
    what: 'codex models',
    cliPath: deps.cliPath ?? (() => codexInstalled()),
    ask: deps.ask ?? ((cli) => askAppServer(cli, 'model/list', {})),
    parse: parseCodexModels,
    now: deps.now ?? Date.now,
    ttlMs: deps.ttlMs ?? MODELS_TTL_MS,
    emptyTtlMs: 0,
    ...(deps.log ? { log: deps.log } : {}),
  });
}
