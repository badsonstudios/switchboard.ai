// How full a session's context window is (#715).
//
// ── THE CONTRACT, MEASURED AGAINST THE CLI ON PATH (2.1.288, 2026-10-09) ─────
//
// `spike/probes/715/` holds the probe; `spike/findings/715-context-usage.md`
// the captures. The same answer came back from 2.1.226.
//
//  * `get_context_usage` answers on a COLD session (no turn taken), during a
//    turn, after it, and on a resumed session before any prompt (where it
//    already counts the old conversation).
//  * The answer is large (~17 top-level keys: every memory file's path, every
//    MCP tool, a ready-made grid). The four numbers this file reads are
//    scalars at the top: `percentage` (a whole number, the CLI's own
//    `totalTokens / maxTokens`), `totalTokens`, `maxTokens`, and
//    `autoCompactThreshold` with `isAutoCompactEnabled`.
//  * `maxTokens` follows the model: 1,000,000 on Opus here, 200,000 after
//    `set_model haiku`, and `percentage` moves with it (4 → 18) with no turn.
//  * A cold session is NOT at zero: the system prompt, tools, skills and
//    memory files are already in the window (4% of a million here).
//
// HOST, DON'T REIMPLEMENT: the percentage shown is the CLI's own. Nothing here
// counts tokens or knows a model's window size.
//
// THE NUMBERS AND THE INSTRUCTION-FILE LIST CROSS IPC, NOTHING ELSE (#1739).
// The full answer is fifty times the size; `readContextUsage` picks the four
// numbers and a trimmed copy of `memoryFiles` and drops the rest (tools,
// agents, skills, the grid) in main. Until #1739 the file list stayed in main
// too; Dan decided (2026-12-14) "the context meter lists the instruction files
// the session loaded; a click opens one".
//
// `memoryFiles`, READ OFF THE PATH BINARY (2.1.337, 2026-12-14, no turn run):
// the answer's zod schema is `memoryFiles: array({ path: string, type: string,
// tokens: int })`. The `type` words the CLI writes are `User`, `Project`,
// `Local`, `Managed` and `AutoMem`; the schema says only "string". The CLI
// sends an EMPTY list on purpose in some modes. The paths are untrusted
// display data: bounded here, and the renderer prints them as text.
//
// CLAUDE'S HALF (E40 item 04, #1287): the verb and the reader of its answer.
// The neutral shape the renderer draws, `ContextUsage`, stays in
// `shared/context-usage.ts`; reaching this is `SessionControls.contextUsage`.
import {
  MAX_INSTRUCTION_FILES,
  MAX_INSTRUCTION_PATH,
  MAX_INSTRUCTION_TYPE,
  type ContextUsage,
  type InstructionFile,
} from '../../shared/context-usage';
import { controlRequest, StreamControlRequest } from './claude-protocol';

/** `get_context_usage` — what is in the session's context window. */
export function getContextUsageRequest(requestId: string): StreamControlRequest {
  return controlRequest(requestId, { subtype: 'get_context_usage' });
}

const count = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;

/**
 * The numbers out of a `get_context_usage` answer, or `null` when it does not
 * carry a usable fill.
 *
 * `null` is "this CLI did not say" and the surface shows NOTHING, never 0%: a
 * confident zero on a full window is the one wrong answer this exists to
 * avoid. The CLI's own `percentage` is used when it is there; it is worked out
 * from the two token counts only when it is missing and both are present.
 */
export function readContextUsage(response: Record<string, unknown>): ContextUsage | null {
  const totalTokens = count(response.totalTokens);
  const maxTokens = count(response.maxTokens);
  let percentage = count(response.percentage);
  if (percentage === null && totalTokens !== null && maxTokens !== null && maxTokens > 0) {
    percentage = (totalTokens / maxTokens) * 100;
  }
  if (percentage === null) return null;
  const threshold = count(response.autoCompactThreshold);
  const usage: ContextUsage = {
    percentage: Math.max(0, Math.min(100, Math.round(percentage))),
    totalTokens,
    maxTokens,
    autoCompactAt: response.isAutoCompactEnabled === true && threshold ? threshold : null,
  };
  const files = readInstructionFiles(response.memoryFiles);
  if (files) {
    usage.instructionFiles = files.files;
    if (files.more > 0) usage.instructionFilesMore = files.more;
  }
  return usage;
}

/** a C0 or C1 control character anywhere in it: no real path carries one */
function hasControl(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x20 || (c >= 0x7f && c <= 0x9f)) return true;
  }
  return false;
}

/**
 * The CLI's `memoryFiles`, trimmed to what the meter shows, or `null` when
 * there is no list to show (missing, not an array, empty, or no row usable).
 *
 * FAIL OPEN, ROW BY ROW: a row with no usable path is dropped and the rest
 * still show; an odd `type` or `tokens` is blanked, not fatal. Only the first
 * `MAX_INSTRUCTION_FILES` usable rows cross; the rest are counted in `more`.
 */
export function readInstructionFiles(raw: unknown): { files: InstructionFile[]; more: number } | null {
  if (!Array.isArray(raw)) return null;
  const files: InstructionFile[] = [];
  let more = 0;
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue;
    const { path, type, tokens } = row as Record<string, unknown>;
    if (typeof path !== 'string' || path.length === 0 || path.length > MAX_INSTRUCTION_PATH) continue;
    if (hasControl(path)) continue;
    if (files.length >= MAX_INSTRUCTION_FILES) {
      more++;
      continue;
    }
    files.push({
      path,
      type:
        typeof type === 'string' && type.length <= MAX_INSTRUCTION_TYPE && !hasControl(type) ? type : '',
      tokens: typeof tokens === 'number' && Number.isFinite(tokens) && tokens >= 0 ? Math.round(tokens) : null,
    });
  }
  return files.length > 0 ? { files, more } : null;
}
