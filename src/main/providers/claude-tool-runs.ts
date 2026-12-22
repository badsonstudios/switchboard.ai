// Claude's tool calls as they are made and answered, as neutral `tool-run`
// events (E43 step 6c, issue 2108). Its one reader works out which file a
// session is writing right now (`sessions/stream-file-edits.ts`).
//
// READ OFF THE STREAM, NOT A `PreToolUse` HOOK. A call goes out in an
// `assistant` frame and its answer comes back in a `user` frame naming it, also
// when it was refused, failed or was interrupted (`is_error`), and also for a
// subagent's calls, whose frames carry `parent_tool_use_id`
// (`spike/probes/1268/captures/subagent.json`). A hook starts a process for each
// call, fires before the permission question, and never says a call was stopped.
//
// Its own translator, beside `workerFrames` and for its reason. Stateless.
import { toolCategory } from '../../shared/tool-taxonomy';
import type { EngineEvent } from '../sessions/engine-events';

function text(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/** The file a call to a WRITING tool names, or undefined for any other call. */
function writtenBy(name: string, input: unknown): string | undefined {
  if (toolCategory(name) !== 'edit') return undefined;
  const said = (input && typeof input === 'object' ? input : {}) as { file_path?: unknown; notebook_path?: unknown };
  return text(said.file_path) || text(said.notebook_path) || undefined;
}

/** One Claude frame in, the calls it makes or answers out (usually none). */
export function toolRuns(m: Record<string, unknown>): EngineEvent[] {
  if (m.type !== 'assistant' && m.type !== 'user') return [];
  const content = (m.message as { content?: unknown } | null | undefined)?.content;
  if (!Array.isArray(content)) return [];
  const worker = text(m.parent_tool_use_id);
  const out: EngineEvent[] = [];
  for (const c of content as unknown[]) {
    const b = (c ?? {}) as Record<string, unknown>;
    if (m.type === 'assistant' && b.type === 'tool_use' && text(b.id)) {
      const writes = writtenBy(text(b.name), b.input);
      out.push({
        type: 'tool-run',
        op: 'called',
        callId: text(b.id),
        ...(worker ? { worker } : {}),
        ...(writes ? { writes } : {}),
      });
    } else if (m.type === 'user' && b.type === 'tool_result' && text(b.tool_use_id)) {
      out.push({ type: 'tool-run', op: 'returned', callId: text(b.tool_use_id) });
    }
  }
  return out;
}
