// One answer, read at most once per `ttlMs` and never twice at once: each read
// starts a process of Codex's (`codex-app-server.ts`). `undefined` is "nothing
// to tell", and how long THAT is kept is the caller's choice.
import { errorText } from '../../../shared/error-text';
import type { AppServerAnswer } from './codex-app-server';

export interface CodexReadDeps {
  /** the `codex` CLI, or null when it is not installed */
  cliPath?: () => string | null;
  ask?: (cliPath: string) => Promise<AppServerAnswer>;
  now?: () => number;
  ttlMs?: number;
  log?: (msg: string) => void;
}

export function cachedCodexRead<T>(opts: {
  /** what is read, for the log */
  what: string;
  cliPath: () => string | null;
  ask: (cliPath: string) => Promise<AppServerAnswer>;
  parse: (result: Record<string, unknown>) => T | undefined;
  now: () => number;
  ttlMs: number;
  /** how long an answer with nothing in it is kept */
  emptyTtlMs: number;
  log?: (msg: string) => void;
}): () => Promise<T | undefined> {
  let cached: { at: number; value: T | undefined } | undefined;
  let inFlight: Promise<T | undefined> | undefined;

  return () => {
    if (cached && opts.now() - cached.at < (cached.value === undefined ? opts.emptyTtlMs : opts.ttlMs)) {
      return Promise.resolve(cached.value);
    }
    if (inFlight) return inFlight;
    const read = (async () => {
      let value: T | undefined;
      try {
        const cli = opts.cliPath();
        if (cli) {
          const answer = await opts.ask(cli);
          if (answer.ok) value = opts.parse(answer.result);
          else opts.log?.(`${opts.what} not read: ${answer.reason}`);
        }
      } catch (err) {
        opts.log?.(`${opts.what} not read: ${errorText(err)}`);
        value = undefined;
      }
      cached = { at: opts.now(), value };
      return value;
    })();
    // Cleared AFTER the read settles, and only if it is still this read. A
    // read that never awaits (no CLI) runs to the end before `read` is even
    // assigned, so clearing from inside would leave a settled promise in the
    // slot for ever — and every later call, past the cache, would get it.
    inFlight = read;
    void read.finally(() => {
      if (inFlight === read) inFlight = undefined;
    });
    return read;
  };
}
