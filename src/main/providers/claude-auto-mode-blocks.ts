// The steps Claude Code's auto mode refused in a turn, said at the turn's end
// (issue 2015). Read, not run: no `claude` turn was spent
// (`spike/findings/2015-auto-mode-blocked.md`).
//
// TWO FRAMES, AND WHY BOTH. Read off the 2.1.332 binary's code (the PATH CLI
// 2.1.352 is compiled to bytecode, and its strings say the same):
//
//   {type:"system", subtype:"permission_denied", tool_name, tool_use_id,
//    agent_id?, decision_reason_type?, decision_reason_code?,
//    decision_reason?, message, uuid, session_id}
//
// is sent the moment a call is denied without a prompt. Its `decision_reason_type`
// is `"classifier"` when auto mode's check refused it; the same frame also
// covers a deny rule (`"rule"`) and other modes, which are not this issue.
// The CLI calls it "best-effort advisory ... result.permission_denials is the
// authoritative record", and that record,
//
//   result.permission_denials: [{tool_name, tool_use_id, tool_input}]
//
// carries no reason and no type. So a step is listed when BOTH say so: the
// frame says auto mode refused it and why, the turn's `result` confirms it and
// says what the call would have done. A frame the result does not list (the
// race the CLI warns of) or a listing no frame explained is left out: never a
// guessed reason, never a step another rule refused.
//
// WHAT IT EMITS. At the `result`, one `cli-notice` of kind `auto-mode-blocked`
// with the steps, after the turn's end. The turn still ends `done`; the notice
// then maps to a `blocked-steps` status event (`sessions/stream-status.ts`),
// which moves the finished card to "needs you" (`sessions/state-machine.ts`).
// No denial, nothing: the turn ends exactly as it always did.
//
// THE CHOICE TO ALLOW IT IS NOT HERE. 2.1.347 added a prompt to allow a step
// auto mode blocked; 2.1.352's `can_use_tool` schema describes a field "Set
// when Claude doesn't wait for the answer, as for a call that auto mode blocked
// in a turn that has ended", so the CLI hands that choice to a host as an
// ordinary `can_use_tool`, which the approval bar already answers. Its field
// name and any gate cannot be read from the bytecode; see the findings note.
import { clipCodeUnits } from '../../shared/clip-text';
import {
  BLOCKED_REASON_MAX,
  BLOCKED_TARGET_MAX,
  BLOCKED_TOOL_MAX,
  type BlockedStep,
} from '../../shared/cli-notice';
import type { EngineEvent, EngineTranslator, TranslatorHooks } from '../sessions/engine-events';

/** How many refusals one turn's translator remembers before the result names them. */
const PENDING_MAX = 64;

/** auto mode's check, in the CLI's own word for it */
const AUTO_MODE = 'classifier';

/** One line of untrusted text: whitespace runs collapsed, trimmed, bounded. */
function oneLine(v: unknown, max: number): string {
  return typeof v === 'string' ? clipCodeUnits(v.replace(/\s+/g, ' ').trim(), max) : '';
}

/**
 * What a refused call would have acted on, read off its input by the keys the
 * CLI's own tools use: a shell command, a file, an address. Anything else says
 * nothing rather than guessing which field matters.
 */
export function blockedTarget(input: unknown): string | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const i = input as Record<string, unknown>;
  for (const key of ['command', 'file_path', 'notebook_path', 'path', 'url']) {
    const v = oneLine(i[key], BLOCKED_TARGET_MAX);
    if (v) return v;
  }
  return undefined;
}

/** One Claude frame in; at a `result` with auto-mode refusals, the notice out. */
export function autoModeBlocks(skipped?: TranslatorHooks['onSkipped']): EngineTranslator {
  /** tool_use_id -> the frame's reason; bounded, oldest out first */
  const pending = new Map<string, { tool: string; reason: string }>();
  return (m) => {
    if (m.type === 'system' && m.subtype === 'permission_denied') {
      if (m.decision_reason_type !== AUTO_MODE) return [];
      const id = typeof m.tool_use_id === 'string' ? m.tool_use_id : '';
      if (!id) {
        skipped?.('auto mode refusal ignored: no tool_use_id', { got: typeof m.tool_use_id });
        return [];
      }
      pending.set(id, { tool: oneLine(m.tool_name, BLOCKED_TOOL_MAX), reason: oneLine(m.decision_reason, BLOCKED_REASON_MAX) });
      if (pending.size > PENDING_MAX) pending.delete(pending.keys().next().value as string);
      return [];
    }
    if (m.type !== 'result') return [];
    if (pending.size === 0) return [];
    const denials = m.permission_denials;
    const steps: BlockedStep[] = [];
    if (Array.isArray(denials)) {
      for (const d of denials) {
        if (!d || typeof d !== 'object') continue;
        const e = d as Record<string, unknown>;
        const seen = typeof e.tool_use_id === 'string' ? pending.get(e.tool_use_id) : undefined;
        if (!seen) continue;
        const tool = oneLine(e.tool_name, BLOCKED_TOOL_MAX) || seen.tool;
        if (!tool) continue;
        const target = blockedTarget(e.tool_input);
        steps.push({ tool, ...(target ? { target } : {}), ...(seen.reason ? { reason: seen.reason } : {}) });
      }
    } else {
      skipped?.('auto mode refusals not shown: result has no permission_denials list', { got: typeof denials });
    }
    // a turn's refusals are that turn's: the next one starts clean
    pending.clear();
    if (steps.length === 0) return [];
    const notice: EngineEvent = { type: 'cli-notice', notice: { kind: 'auto-mode-blocked', text: '', steps } };
    return [notice];
  };
}
