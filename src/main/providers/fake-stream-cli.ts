// A stand-in for `claude` that speaks stream-json (P2-E18-04) — the plumbing.
//
// THE PRECONDITION for testing stream mode. `providers/fake.ts` gives the e2e
// suite a real PTY hosting the OS shell — hermetic, no login, no network — and
// all 98 e2e tests plus the entire CI-safe property rest on it. Stream mode had
// no equivalent, so nothing about it could be tested without a subscription.
//
// All behaviour lives in `fake-stream-protocol.ts`, where it is unit-tested
// without spawning. This file is stdin/stdout wiring and nothing else, and is
// proven end-to-end by `npm run check:fake-stream`.
//
// Compiled as a standalone main-process entry (out/main/fake-stream-cli.js) and
// run under `electron --run-as-node`, exactly like the four done-when checks.
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { FakeMcpScript, FakeScriptedTurn, FakeStreamProtocol } from './fake-stream-protocol';
import { claimFakeSessionId } from './fake-stream-ids';
import { HookEntry, hookSpawnFor } from './fake-stream-hook';
import { asDisplayString } from '../../shared/display-string';
import { slugForCwd } from '../transcripts/paths';
import { claudeProjectsRoot } from './claude';
import { FakeTrust, fakeFolderStart, folderWords } from './fake-claude-folder';

const trust = new FakeTrust(path.dirname(claudeProjectsRoot()));
// a CLI from before the question and the flag: it ends on either
if (process.env.SWITCHBOARD_FAKE_CLAUDE_OLD && ['--trust-only', '--ignore-persisted-trust'].some((a) => process.argv.includes(a))) {
  process.stderr.write('error: unknown option\n');
  process.exit(1);
}
if (process.argv.includes('workspace-trust')) {
  process.stdout.write(`${trust.answer(process.cwd())}\n`);
  process.exit(0);
}
let folder = fakeFolderStart(process.cwd(), process.argv, trust.trusts(process.cwd()));

/**
 * Run one hook the way the real CLI runs it (#313).
 *
 * The settings file we were spawned with is the SAME file the real CLI reads —
 * `HookListener.buildHookSettings` wrote it, and its entry runs
 * `node <forwarder> <port> <tokenPath>` (as a shell string, or as `command` +
 * `args` in exec form; `fake-stream-hook.ts`). So running that with the hook
 * JSON on stdin is not a simulation of the hook channel: it IS the hook
 * channel, port, token, forwarder and all. Anything less would be a fake of a
 * fake, and the one thing #313 turns on is what the listener does with a real
 * POST from a real stream session.
 *
 * Synchronous, so the protocol can promise that a `!notify` has been delivered
 * and INGESTED before the next stream message goes out (the listener ends the
 * response before `ingest`, but in the same tick, so the forwarder cannot exit
 * first). Fail-open throughout: a fake that cannot fire a hook is still a
 * usable fake for everything else, and it must not take the session down.
 */
function fireHook(payload: Record<string, unknown>): void {
  const event = asDisplayString(payload.hook_event_name);
  try {
    const i = process.argv.indexOf('--settings');
    if (i < 0 || !process.argv[i + 1]) return;
    const settings = JSON.parse(fs.readFileSync(process.argv[i + 1], 'utf8')) as {
      hooks?: Record<string, Array<{ hooks?: HookEntry[] }>>;
    };
    // BOTH hook forms (issue 1681): exec form on a desktop whose PATH `claude`
    // is new enough, the shell string everywhere else. `fake-stream-hook.ts`.
    const spawn = hookSpawnFor(settings.hooks?.[event]?.[0]?.hooks?.[0], process.env);
    if (!spawn) return;
    spawnSync(spawn.file, spawn.args, {
      shell: spawn.shell,
      env: spawn.env,
      input: JSON.stringify(payload),
      timeout: 10_000,
    });
  } catch {
    /* fail open — see the docblock */
  }
}

// `--resume <id>` arrives exactly as the real adapter sends it (#404); the
// protocol turns it into the observable RESUMED-FROM marker
const resumeIdx = process.argv.indexOf('--resume');
const resumedFrom = resumeIdx >= 0 ? process.argv[resumeIdx + 1] : undefined;

/**
 * THIS spawn's conversation id (#603) — needed HERE for the transcript's name.
 *
 * The protocol is HANDED this value rather than deriving one of its own, so
 * there is exactly one answer and the transcript's name cannot disagree with
 * the `session_id` on the wire. A resumed session keeps the id it was resumed
 * with (`FakeStreamProtocol.sessionId` states that rule and this line obeys it);
 * a fresh session claims the next counter, so two cards in one run — or in one
 * folder — are two conversations, the way the real CLI would have it. Before
 * #603 there was one constant for all of them.
 *
 * `||` rather than `??` so an EMPTY `--resume` argument falls through to the
 * counter instead of naming the transcript `.jsonl`. `fake-stream.ts` will not
 * emit one, which is exactly why it is cheap to not depend on that.
 *
 * The counter lives beside the transcripts it names, in the same `.claude`
 * directory under the same (isolated, in e2e) home, so it is scoped and
 * discarded exactly as they are. Not inside `projects/`: that directory is
 * enumerated as a set of folder slugs and a counter file has no business there.
 */
const idsDir = path.join(path.dirname(claudeProjectsRoot()), '.fake-stream-ids');
const sessionId = resumedFrom || claimFakeSessionId(idsDir);

/**
 * Where a conversation's lines go: this folder's directory, or, for one that
 * was resumed from another folder, the file it is already in. The real CLI
 * appends to the ORIGINAL file (`spike/findings/1638-transcripts-after-removal.md`);
 * a second file with the same id is a state it never makes (issue 2190).
 */
function transcriptDirFor(id: string): string {
  const root = claudeProjectsRoot();
  const own = path.join(root, slugForCwd(process.cwd()));
  if (id !== resumedFrom || fs.existsSync(path.join(own, `${id}.jsonl`))) return own;
  const filed = fs.existsSync(root)
    ? fs.readdirSync(root).find((d) => fs.existsSync(path.join(root, d, `${id}.jsonl`)))
    : undefined;
  return filed ? path.join(root, filed) : own;
}

const proto = new FakeStreamProtocol(
  {
    cwd: () => process.cwd(),
    // Scripted turns (#1082): `SWITCHBOARD_FAKE_SCRIPT` names a JSON file of
    // `{ "<prompt>": FakeScriptedTurn }`. Read per prompt and fail-open — a
    // missing or malformed file is simply no script, and the verbs still work.
    script: (prompt) => {
      const file = process.env.SWITCHBOARD_FAKE_SCRIPT;
      if (!file) return undefined;
      try {
        const all = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, FakeScriptedTurn>;
        return Object.prototype.hasOwnProperty.call(all, prompt) ? all[prompt] : undefined;
      } catch {
        return undefined;
      }
    },
    // Scripted MCP answers (#1420): `SWITCHBOARD_FAKE_MCP` names a JSON
    // `FakeMcpScript`. Opt-in and fail-open like the script above — no file, or
    // a bad one, is no MCP script, and the verbs stay unsupported as before.
    mcp: () => {
      const file = process.env.SWITCHBOARD_FAKE_MCP;
      if (!file) return undefined;
      try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as FakeMcpScript;
        return Array.isArray(parsed?.status) ? parsed : undefined;
      } catch {
        return undefined;
      }
    },
    writeFile: (p, content) => {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, content);
    },
    exists: (p) => fs.existsSync(p),
    // a project's command files, as the real CLI finds them (issue 2145)
    commands: () => {
      try {
        return fs
          .readdirSync(path.join(process.cwd(), '.claude', 'commands'))
          .flatMap((f) => (f.endsWith('.md') ? [f.slice(0, -3)] : []));
      } catch {
        return [];
      }
    },
    systemPrompt: () => {
      const i = process.argv.indexOf('--append-system-prompt-file');
      return i < 0 ? '' : fs.readFileSync(process.argv[i + 1], 'utf8');
    },
    folder: () => folderWords(folder),
    acceptFolder: (directory) => {
      const saved = trust.accept(directory);
      if (!folder.used) folder = fakeFolderStart(process.cwd(), process.argv, true);
      return saved;
    },
    stderr: (line) => process.stderr.write(line + '\n'),
    exit: (code) => process.exit(code),
    resolve: (cwd, target) => (path.isAbsolute(target) ? target : path.join(cwd, target)),
    // The real CLI writes a JSONL transcript in stream mode too (S-10), which
    // is why the transcript stack survives the migration. Reproduce it, or the
    // Session view has nothing to render and the Feed can never be tested
    // against this fake.
    appendTranscript: (line) => {
      try {
        // THE LINE'S OWN id, not the spawn's (#752). A `/clear` rotates the
        // conversation mid-session, and keying this on the spawn id would
        // append the fresh conversation into the discarded one's file — the
        // orphan #484 exists to prevent, manufactured by our own fake.
        //
        // INFERRED, not measured, and the distinction matters because
        // `fake-stream-protocol.ts`'s own `/clear` docblock is careful that the
        // real CLI's JSONL behaviour for that command was never captured. What
        // IS measured is the invariant the inference rests on: one conversation
        // is one file, keyed by its id (`sessions/lineage.ts`, over a
        // 6,747-transcript corpus), and the app finds a conversation by
        // `<id>.jsonl`. A new conversation therefore belongs in a new file.
        const file = asDisplayString(line.sessionId) || sessionId;
        const dir = transcriptDirFor(file);
        fs.mkdirSync(dir, { recursive: true });
        fs.appendFileSync(path.join(dir, `${file}.jsonl`), JSON.stringify(line) + '\n');
      } catch {
        // fail open: a fake that cannot write its transcript is still a usable
        // fake for everything else
      }
    },
    fireHook,
    // One more id from the SAME cross-process counter, for a `/clear` (#752).
    // Deriving one inside the protocol could collide with the id another spawn
    // is about to claim, which is #603's bug at one remove.
    nextSessionId: () => claimFakeSessionId(idsDir),
    // Output that keeps coming after a request was raised (#1258). Unref'd:
    // stdin is what keeps this process alive, not a fixture's timer.
    later: (ms, fn) => {
      setTimeout(fn, ms).unref();
    },
  },
  (m) => process.stdout.write(JSON.stringify(m) + '\n'),
  { resumedFrom, sessionId }
);

// Same framing as the real CLI, and the same reason for a decoder rather than a
// split-per-chunk: a message can arrive in pieces.
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => {
  buf += chunk;
  let i: number;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    try {
      proto.handle(JSON.parse(line) as Record<string, unknown>);
    } catch {
      // the real CLI does not crash on our garbage either
    }
  }
});

// Stay alive between turns — the real CLI in duplex mode is a conversation, not
// a batch invocation (S-10 probe A).
process.stdin.resume();
