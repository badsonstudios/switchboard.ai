// Is a start command there? (issue 2145)
//
// ASKED OF THE SESSION THAT WILL RUN IT, not read from the command files: which
// commands exist depends on its folder, the user's own ones, the plugins and
// the skills, and the CLI has already worked that out.
import type { ControlVerdict } from '../../shared/control';

/** `null`: the session would not say, which is not the same as "no". */
export async function hasCommand(
  sessions: { listCommands?(liveId: string): Promise<ControlVerdict> },
  liveId: string,
  name: string
): Promise<boolean | null> {
  try {
    const v = await sessions.listCommands?.(liveId);
    const names: unknown = v?.ok ? (v.response as { commands?: unknown } | undefined)?.commands : undefined;
    // no names at all is an answer nobody could have meant: every install has some
    return Array.isArray(names) && names.length > 0 ? names.includes(name) : null;
  } catch {
    return null;
  }
}
