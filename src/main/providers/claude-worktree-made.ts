// A session making a worktree, read off its own tool calls (issue 1884).
//
// Two calls make one, and the stream carries both:
//
// - a shell tool (`Bash`, `PowerShell`: any tool whose input has a string
//   `command`) running `git worktree add <path>`. The path is read out of the
//   command (`worktreeAddPaths`); the CALL is remembered and the event goes
//   out only when its result comes back without `is_error` and without git's
//   `fatal:`, so a command that failed (the folder was already there) claims
//   nothing, even piped through `tail`. One sent to the background is not
//   read: its result comes before git has done anything;
// - switchboard's own `start_session` with a `branch`, whose answer begins
//   with `START_BUILDING_WORDS`: switchboard is building a worktree for it.
//   An answer that starts the session in a worktree that already exists made
//   nothing, and says so in other words.
//
// `worktreeMoves`' shape, for its reason: a tool RESULT names its call only by
// id. Unlike it, a subagent's calls are read too: a worker runs inside the
// session, and the worktree it makes is the session's doing.
import { clipCodeUnits } from '../../shared/clip-text';
import { START_BUILDING_WORDS } from '../../shared/start-building';
import { START_BRANCH_ARG } from '../../shared/started-sessions';
import { CLAIM_FIELD_MAX, worktreeAddPaths } from '../../shared/worktree-maker';
import type { EngineEvent, EngineTranslator, TranslatorHooks } from '../sessions/engine-events';

/** How many make calls may wait for their results at once. A turn makes a few. */
const MAX_PENDING = 32;

type Pending = { kind: 'git'; paths: string[] } | { kind: 'start'; branch: string };

/** switchboard's tool, by the name the CLI gives an MCP tool (`mcp__<server>__start_session`). */
const isStartSession = (name: string): boolean => name === 'start_session' || name.endsWith('__start_session');

/** A tool result's text: a string, or the text parts of a content list. */
function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((c) => {
      const b = (c ?? {}) as Record<string, unknown>;
      return b.type === 'text' && typeof b.text === 'string' ? b.text : '';
    })
    .join('\n');
}

export function worktreeMakes(skipped?: TranslatorHooks['onSkipped']): EngineTranslator {
  const pending = new Map<string, Pending>();
  return (m) => {
    const message = (m.message ?? {}) as Record<string, unknown>;
    const content = Array.isArray(message.content) ? (message.content as unknown[]) : [];
    if (m.type === 'assistant') {
      for (const c of content) {
        const b = (c ?? {}) as Record<string, unknown>;
        if (b.type !== 'tool_use' || typeof b.id !== 'string' || typeof b.name !== 'string') continue;
        const input = (b.input && typeof b.input === 'object' ? b.input : {}) as Record<string, unknown>;
        let made: Pending | null = null;
        if (typeof input.command === 'string') {
          // a command sent to the background answers at once, before git has
          // done anything: its result says nothing about the worktree
          if (input.run_in_background === true) continue;
          const paths = worktreeAddPaths(input.command);
          if (paths.length > 0) made = { kind: 'git', paths };
        } else if (isStartSession(b.name)) {
          const branch = input[START_BRANCH_ARG];
          if (typeof branch === 'string' && branch.trim() !== '') {
            made = { kind: 'start', branch: clipCodeUnits(branch.trim(), CLAIM_FIELD_MAX) };
          }
        }
        if (!made) continue;
        pending.set(b.id, made);
        // bounded: a call whose result never came must not be held for ever
        if (pending.size > MAX_PENDING) pending.delete(pending.keys().next().value as string);
      }
      return [];
    }
    if (m.type !== 'user' || pending.size === 0) return [];
    const out: EngineEvent[] = [];
    for (const c of content) {
      const b = (c ?? {}) as Record<string, unknown>;
      if (b.type !== 'tool_result' || typeof b.tool_use_id !== 'string') continue;
      const made = pending.get(b.tool_use_id);
      if (!made) continue;
      pending.delete(b.tool_use_id);
      if (b.is_error === true) {
        skipped?.('worktree make failed; nobody is named as its maker', { kind: made.kind });
        continue;
      }
      if (made.kind === 'git') {
        // `is_error` is the whole line's exit code: `git worktree add … | tail`
        // succeeds when git did not. git says `fatal:` when it refused.
        if (/^\s*fatal:/m.test(resultText(b.content))) {
          skipped?.('git refused the worktree add; nobody is named as its maker', { kind: made.kind });
          continue;
        }
        for (const path of made.paths) out.push({ type: 'worktree-made', path });
      } else if (resultText(b.content).trimStart().startsWith(START_BUILDING_WORDS)) {
        out.push({ type: 'worktree-made', branch: made.branch });
      }
    }
    return out;
  };
}
