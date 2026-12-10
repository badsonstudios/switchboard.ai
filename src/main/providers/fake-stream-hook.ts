// How the stream fake runs one hook entry out of its `--settings` file (#313,
// #1681). Split out of `fake-stream-cli.ts` because that file is an entry point
// that wires stdin at import, so nothing in it can be unit-tested.
//
// THE FAKE MUST RUN BOTH FORMS THE LISTENER WRITES, the way the real CLI does.
// `HookListener.buildHookSettings` writes one of two shapes, and which one
// depends on the `claude` on PATH, not on the provider being spawned (#1612):
//
//  - SHELL form, `command` only: a command LINE, `"<node>" "<forwarder>" <port>
//    "<tokenPath>"`, or the run-as-node fallback with its env prefix. Every CLI
//    understands it, and it is what a machine with no `claude` installed gets
//    (every CI runner).
//  - EXEC form, `command` + `args`: `command` is the bare node executable and
//    `args` its arguments, spawned directly with no shell. Used only when the
//    PATH CLI is `EXEC_FORM_MIN_CLI` or later (any dev desktop).
//
// Issue 1681 was the fake knowing only the first. On a desktop with a current
// `claude` installed, it ran `command` alone through a shell: a bare `node`,
// which read the hook payload on stdin as a SCRIPT, threw a syntax error, and
// posted nothing. Every `!notify` was silently lost there and nowhere else, so
// `stream-permissions.spec.ts`'s hook test failed on every desktop run and
// passed on every CI run. `hook-listener.ts`'s `EXEC_FORM_MIN_CLI` docblock
// describes exactly that failure for an old CLI; the fake was that old CLI.

/** One hook entry as `buildHookSettings` writes it. */
export interface HookEntry {
  command?: unknown;
  args?: unknown;
}

/** What to hand `spawnSync` for one hook entry. */
export interface HookSpawn {
  file: string;
  args: string[];
  shell: boolean;
  env: NodeJS.ProcessEnv;
}

/**
 * The spawn for one hook entry, or null when the entry has nothing to run.
 *
 * Exec form when `args` is an array of strings: `command` is the executable,
 * run directly. Anything else is the shell form. A malformed `args` (not an
 * array, or holding a non-string) is treated as absent rather than coerced:
 * the shell form is the one every CLI understands, which is the listener's own
 * fail-open choice for a CLI it cannot vouch for.
 */
export function hookSpawnFor(entry: HookEntry | undefined, baseEnv: NodeJS.ProcessEnv): HookSpawn | null {
  const command = entry?.command;
  if (typeof command !== 'string' || !command) return null;
  const args = entry?.args;
  if (Array.isArray(args) && args.every((a): a is string => typeof a === 'string')) {
    return { file: command, args, shell: false, env: { ...baseEnv } };
  }
  // `VAR=value prog …` prefixes are lifted into the environment rather than
  // handed to the shell. The REAL CLI runs shell-form hooks under a POSIX shell
  // even on Windows (the S-02 finding `HookListener.start` writes down), and
  // that is what lets it emit `ELECTRON_RUN_AS_NODE=1 "<app>"` as its fallback
  // when node is not on PATH. `spawnSync(shell: true)` gets cmd.exe there,
  // which would read that as a program called `ELECTRON_RUN_AS_NODE=1`.
  // Splitting it off is the difference between the fallback working and the
  // fake going silently deaf on a machine without node.
  const env = { ...baseEnv };
  let line = command;
  for (let m = /^(\w+)=(\S*)\s+/.exec(line); m; m = /^(\w+)=(\S*)\s+/.exec(line)) {
    env[m[1]] = m[2];
    line = line.slice(m[0].length);
  }
  // `shell: true` because what remains is still a command LINE: quoted absolute
  // paths and positional arguments, exactly as the CLI runs it.
  return { file: line, args: [], shell: true, env };
}
