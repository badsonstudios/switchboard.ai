// `createAcpProvider` — ANY agent that speaks the Agent Client Protocol, as a
// `ProviderAdapter` (E40 item 06, #1289; design record §4).
//
// One engine, many registrations: the fake ACP agent registers here today;
// Codex (#1290) and a user's "Something else" entry (#1291) register their
// own instances without touching `acp-session.ts`.
//
// THE PAIRING. ACP's events depend on what its controls asked — which
// JSON-RPC id is the prompt, which is `session/new` — so one session's
// translator and controls must share one `AcpSession`. The host hands all
// three entry points switchboard's session id: `buildSpawn` (as
// `options.sessionId`), `controls.createControls` (`session.id`) and
// `events.createTranslator` (`session.id`). `buildSpawn` creates the
// session, the other two find it, and `forget` (the session's end, from the
// teardown and the exit path) lets it go.
import type { AutonomyMode } from '../../../shared/sessions';
import type { StartOffer } from '../../../shared/models';
import type { PlanLimitWindow } from '../../../shared/usage-report';
import type { FolderSettingsAsk } from '../../../shared/folder-ai-settings';
import { BUS_SERVER_NAME } from '../../bus/bus-paths';
import { newPrivateServerName } from '../../bus/private-server-name';
import { errorText } from '../../../shared/error-text';
import type { AiLoginResult } from '../../../shared/ais';
import { aiReason, reasonOfError } from '../../../shared/ai-reason';
import type { DetectCapability, ProviderAdapter, SpawnOptions, SpawnRecipe } from '../../extensibility/contributions';
import { findOnPath } from '../../transport/find-on-path';
import type { EngineTranslator, TranslatorHooks } from '../../sessions/engine-events';
import type { ControlSession, SessionControls } from '../../sessions/engine-controls';
import { readMcpServers, stdioMcpServer } from './acp-protocol';
import { probeAcpAgent } from './acp-probe';
import { AcpSession, type AcpFirstRun, type Remembered } from './acp-session';

/** What the folder a session starts in means for that start. */
export interface AcpFolder {
  /** handed to `env`, for an agent that takes this in its environment */
  settings: unknown;
  /** words for the session, after the ones it is given anyway */
  brief?: string;
  /** `AcpStart.name` */
  name?: string;
  /** `SpawnRecipe.folderSettings` */
  ask?: FolderSettingsAsk;
}

/** Looks at the folder a session starts in, at each start of it. Neither may throw. */
export interface AcpFolderLook {
  /** what has to be read first, without holding up the app; `undefined`: nothing */
  before: (cwd: string) => Promise<AcpFolder> | undefined;
  /** what holds for a start that nobody looked for first */
  without: (cwd: string) => AcpFolder;
}

export interface AcpProviderOptions {
  /** the provider id cards persist (`identity.providerId`) */
  id: string;
  /** what the UI calls it — "Not available with <displayName>." */
  displayName: string;
  /** the program to run; a Windows `.cmd` is launched through `cmd.exe /c` */
  command: string | (() => string);
  args?: string[] | (() => string[]);
  /**
   * env deltas over the scrubbed process env (`transport/env.ts`). A function is
   * asked at each start; `ourServer` is the name our tool server is attached
   * under, and absent when none is; `folder` is `AcpFolder.settings`, and absent
   * where no session is opened; `started`: a PM started this session.
   */
  env?:
    | Record<string, string | undefined>
    | ((ourServer?: string, folder?: unknown, started?: boolean) => Record<string, string | undefined>);
  /** For an agent that takes settings from the folder it works in. */
  folder?: AcpFolderLook;
  /**
   * Our tool server gets a private name, new at each start (issue 2430). For an AI
   * whose `env` approves our tools in advance: it knows a server by its name only.
   */
  privateServerName?: boolean;
  /**
   * The host's autonomy modes in this agent's mode ids. ABSENT: the session
   * declares `modes` with no live `set`, and no mode is ever sent — a guess at
   * what an unknown agent's modes mean is not ours to make.
   */
  modeMap?: Partial<Record<AutonomyMode, string>>;
  /**
   * The same for a session a PM started, by what the agent's mode really lets
   * through (issue 2430). ABSENT: nobody has checked this agent, and a PM can
   * start a session on it in full-auto only.
   */
  startedModeMap?: Partial<Record<AutonomyMode, string>>;
  /**
   * Which of the agent's `authMethods` to run when `session/new` answers
   * "Authentication required" (-32000). ABSENT: none is run and the error is
   * shown. Codex lists `api-key` FIRST and the owner's account is a ChatGPT
   * login, which is why "the first one" is not a safe default.
   */
  authMethodId?: string;
  /** `manifest.version` */
  version?: string;
  /** reported to the agent as `clientInfo.version` */
  clientVersion?: string;
  /**
   * The `detect` capability (E40 item 08, #1291). ABSENT: a PATH scan for the
   * command (installed or not; version and login unknown, since asking would
   * mean starting the agent, and for an npx agent that is a download), and
   * "Log in" runs the agent's own `authenticate` standalone (`acp-probe.ts`).
   */
  detect?: DetectCapability;
  /**
   * The account's plan-limit windows, when this AI has a way to read them
   * outside ACP (Codex: `codex app-server`, #1290). Called at ready and after
   * every turn, so it should cache; its answer goes out as a token-free
   * `usage` event. Absent: no limits.
   */
  limits?: () => Promise<PlanLimitWindow[] | undefined>;
  /** The agent downloads itself on its first start: see `AcpFirstRun`. */
  firstRun?: AcpFirstRun;
  /**
   * The `instructionFiles` capability (#1295): the project instruction files
   * this agent reads by its own convention. ABSENT: not known — a custom ACP
   * agent declares nothing, and the switch briefing says so.
   */
  instructionFiles?: readonly string[];
  /** The `startOffers` capability (issue 2344). ABSENT: a running session is asked. */
  startOffers?: () => Promise<StartOffer[] | undefined>;
}

/** The default `detect` for an ACP agent: see `AcpProviderOptions.detect`. */
export function defaultAcpDetect(opts: {
  command: () => string;
  args: () => string[];
  env?: Record<string, string | undefined>;
  authMethodId?: string;
  clientVersion?: string;
}): DetectCapability {
  return {
    detect: () => {
      let found: string | null = null;
      try {
        found = findOnPath(opts.command());
      } catch {
        found = null;
      }
      return Promise.resolve(
        found
          ? {
              installed: true,
              login: 'unknown',
              detail: 'this AI does not report its version or sign-in until a session starts',
              detailCode: aiReason('reports-at-session-start'),
            }
          : { installed: false, login: 'unknown' }
      );
    },
    login: async (signal, methodId): Promise<AiLoginResult> => {
      let command: string;
      try {
        command = opts.command();
      } catch (err) {
        const code = reasonOfError(err);
        return {
          supported: true,
          ok: false,
          reason: err instanceof Error ? err.message : errorText(err),
          ...(code ? { reasonCode: code } : {}),
        };
      }
      const r = await probeAcpAgent({
        command,
        args: opts.args(),
        ...(opts.env ? { env: opts.env } : {}),
        ...(opts.clientVersion ? { clientVersion: opts.clientVersion } : {}),
        signal,
        authenticate: { ...((methodId ?? opts.authMethodId) ? { methodId: methodId ?? opts.authMethodId } : {}) },
      });
      if (r.ok) return { supported: true, ok: true };
      return {
        supported: true,
        ok: false,
        ...(r.error ? { reason: r.error } : {}),
        ...(r.errorCode ? { reasonCode: r.errorCode } : {}),
        ...(r.needsMethod && r.authMethods ? { methods: r.authMethods } : {}),
        ...(r.needsMethod && r.authMethods && r.authMethodNames ? { methodLabels: r.authMethodNames } : {}),
      };
    },
  };
}

/** what `lookBefore` answers, and `buildSpawn` is handed */
interface Looked {
  cwd: string;
  folder: AcpFolder;
}

/** Sessions built but never adopted (a spawn that failed after `buildSpawn`)
 *  are dropped past this many, oldest first, so a run of failed starts cannot
 *  grow the map without bound. */
const MAX_UNADOPTED = 32;

export function createAcpProvider(opts: AcpProviderOptions): ProviderAdapter & {
  /** test seam: the live engine for a session id */
  sessionFor(id: string): AcpSession | undefined;
} {
  const sessions = new Map<string, AcpSession>();
  const unadopted: string[] = [];
  /** model / effort per conversation, re-applied after a load (in memory) */
  const memory = new Map<string, Remembered>();
  const resolve = <T>(v: T | (() => T)): T => (typeof v === 'function' ? (v as () => T)() : v);

  const envFor = (ourServer?: string, folder?: unknown, started?: boolean): Record<string, string | undefined> => ({
    ...(typeof opts.env === 'function' ? opts.env(ourServer, folder, started) : opts.env),
  });

  const sessionConfig = {
    displayName: opts.displayName,
    clientVersion: opts.clientVersion ?? '0.0.0',
    ...(opts.modeMap ? { modeMap: opts.modeMap } : {}),
    ...(opts.startedModeMap ? { startedModeMap: opts.startedModeMap } : {}),
    ...(opts.authMethodId ? { authMethodId: opts.authMethodId } : {}),
    ...(opts.limits ? { limits: opts.limits } : {}),
    ...(opts.firstRun ? { firstRun: opts.firstRun } : {}),
  };

  const adopt = (id: string): void => {
    const i = unadopted.indexOf(id);
    if (i >= 0) unadopted.splice(i, 1);
  };

  const engineFor = (id: string): AcpSession => {
    let s = sessions.get(id);
    if (!s) {
      // No `buildSpawn` for this id (a test double, a host that changed
      // order, or an entry dropped past MAX_UNADOPTED): the folder is unknown,
      // so the engine REFUSES to open — it says so on screen and answers every
      // control — rather than pointing the agent at the app's own directory.
      s = new AcpSession(id, { cwd: '', mcpServers: [], lost: true }, sessionConfig, memory);
      sessions.set(id, s);
    }
    return s;
  };

  return {
    manifest: {
      id: opts.id,
      displayName: opts.displayName,
      version: opts.version ?? '0.0.0',
      capabilities: ['sessions.spawn', 'sessions.resume'],
    },

    capabilities: {
      ...(opts.instructionFiles ? { instructionFiles: opts.instructionFiles } : {}),
      ...(opts.startedModeMap ? { startedModes: opts.startedModeMap } : {}),
      ...(opts.startOffers ? { startOffers: opts.startOffers } : {}),
      ...(opts.limits ? { readsLimits: true as const } : {}),
      events: {
        createTranslator(hooks: TranslatorHooks, session?: { id: string }): EngineTranslator {
          if (!session) return () => [];
          const s = engineFor(session.id);
          s.setHooks(hooks);
          return (frame) => s.translate(frame);
        },
      },
      controls: {
        createControls(session: ControlSession): SessionControls {
          const s = engineFor(session.id);
          adopt(session.id);
          const controls = s.controls();
          s.attach(session);
          const forget = controls.forget;
          return {
            ...controls,
            forget: (exited) => {
              forget?.(exited);
              sessions.delete(session.id);
            },
          };
        },
      },
      // The agent is the authority on its own conversations, and nothing here
      // can ask it before spawn. So "yes" for any id the card holds; a
      // conversation that is not there fails `session/load`, and the engine
      // opens a new one instead (`AcpSession.onError`, 'load').
      // Not `fromAnyFolder` (issue 2190): ACP says nothing about it, and for
      // Codex it was read in the adapter and never measured.
      resume: { canResume: ({ nativeSessionId }) => nativeSessionId !== '' },
      // The Session Bus, in ACP's shape: a stdio server in `session/new`'s
      // `mcpServers`, `env` as a list. The host's wiring, the agent's schema —
      // the same split Claude's `--mcp-config` file has.
      mcp: {
        configFor: (sessionId, host) => {
          const launch = host.attachSession(sessionId);
          if (!launch) return null;
          const name = opts.privateServerName ? newPrivateServerName() : BUS_SERVER_NAME;
          return { mcpServers: [stdioMcpServer(name, launch)] };
        },
      },
      detect:
        opts.detect ??
        defaultAcpDetect({
          command: () => resolve(opts.command),
          args: () => [...(opts.args ? resolve(opts.args) : [])],
          ...(opts.env ? { env: envFor() } : {}),
          ...(opts.authMethodId ? { authMethodId: opts.authMethodId } : {}),
          ...(opts.clientVersion ? { clientVersion: opts.clientVersion } : {}),
        }),
    },

    ...(opts.folder
      ? {
          lookBefore: (cwd: string) => {
            const { before, without } = opts.folder!;
            return before(cwd)?.catch(() => without(cwd)).then((folder): Looked => ({ cwd, folder }));
          },
        }
      : {}),

    buildSpawn(options: SpawnOptions): SpawnRecipe {
      const command = resolve(opts.command);
      const args = [...(opts.args ? resolve(opts.args) : [])];
      const mcpServers = readMcpServers(options.mcpConfig);
      // the one server we ever attach is our own (`configFor`, above)
      const ourServer = mcpServers[0]?.name;
      const looked = options.looked as Looked | undefined;
      // only what was seen in THIS folder is about this start
      const folder = looked?.cwd === options.cwd ? looked.folder : opts.folder?.without(options.cwd);
      const brief = [options.appendSystemPrompt, folder?.brief].filter((b) => b?.trim()).join('\n\n');
      const s = new AcpSession(
        options.sessionId,
        {
          cwd: options.cwd,
          mcpServers,
          ...(ourServer !== undefined ? { ourServer } : {}),
          ...(brief ? { brief } : {}),
          ...(folder?.name ? { name: folder.name } : {}),
          ...(options.started ? { started: true } : {}),
          ...(options.resumeSessionId ? { resumeSessionId: options.resumeSessionId } : {}),
          ...(options.resumeSessionId && options.resumeSettings ? { resumeSettings: options.resumeSettings } : {}),
          ...(options.autonomy ? { autonomy: options.autonomy } : {}),
        },
        sessionConfig,
        memory
      );
      sessions.set(options.sessionId, s);
      unadopted.push(options.sessionId);
      while (unadopted.length > MAX_UNADOPTED) sessions.delete(unadopted.shift()!);
      return {
        command,
        args,
        env: envFor(ourServer, folder?.settings, options.started === true),
        transport: 'stream',
        ...(folder?.ask ? { folderSettings: folder.ask } : {}),
      };
    },

    sessionFor: (id) => sessions.get(id),
  };
}
