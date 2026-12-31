// A project's own Claude settings, for the stand-in CLI (`fake-stream-cli.ts`): the trust
// question, who is trusted, and what of the project's settings a session uses.
// `claude-folder-check.ts` runs the same shapes against the real CLI.
//
// Without a flag the stand-in uses them, so that a missing flag shows in a test. What it
// starts are programs run with `node` and nothing else: other specs put a `.mcp.json`
// in a folder whose servers are only names.
import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';

/** the stand-in's own list of trusted projects */
const TRUSTED = '.fake-trusted.json';

const fold = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p);

/** The repository's main checkout, or the folder itself. */
export function projectRoot(cwd: string): string {
  const here = fs.realpathSync.native(cwd);
  for (let dir = here; ; dir = path.dirname(dir)) {
    const dotGit = path.join(dir, '.git');
    if (fs.existsSync(dotGit)) {
      if (fs.statSync(dotGit).isDirectory()) return dir;
      const named = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotGit, 'utf8'))?.[1].trim();
      return named ? fs.realpathSync.native(path.resolve(dir, named, '..', '..', '..')) : dir;
    }
    if (path.dirname(dir) === dir) return here;
  }
}

/** `home`: the folder the stand-in keeps its own files in */
export class FakeTrust {
  constructor(private readonly home: string) {}

  private list(): string[] {
    try {
      return JSON.parse(fs.readFileSync(path.join(this.home, TRUSTED), 'utf8')) as string[];
    } catch {
      return [];
    }
  }

  trusts(cwd: string): boolean {
    return this.list().includes(fold(projectRoot(cwd)));
  }

  accept(directory: string): boolean {
    fs.mkdirSync(this.home, { recursive: true });
    fs.writeFileSync(path.join(this.home, TRUSTED), JSON.stringify([...this.list(), fold(projectRoot(directory))]));
    return true;
  }

  /** `workspace-trust --json --trust-only` */
  answer(cwd: string): string {
    return JSON.stringify({ trusted: this.trusts(cwd), directory: fs.realpathSync.native(cwd), root: projectRoot(cwd), may_renew_sign_in: false });
  }
}

export interface FakeFolder {
  used: boolean;
  /** the servers and hooks of the project this session has started */
  started: string[];
}

/** What a session started with `argv` in `cwd` takes from the project. */
export function fakeFolderStart(cwd: string, argv: readonly string[], trusted: boolean, run = runNode): FakeFolder {
  const user = argv.includes('--setting-sources') && argv[argv.indexOf('--setting-sources') + 1] === 'user';
  const used = !user && (trusted || !argv.includes('--ignore-persisted-trust'));
  const started: string[] = [];
  if (!used) return { used, started };
  const read = (file: string): Record<string, unknown> => {
    try {
      return JSON.parse(fs.readFileSync(path.join(cwd, file), 'utf8')) as Record<string, unknown>;
    } catch {
      return {};
    }
  };
  const hooks = read('.claude/settings.json').hooks as { SessionStart?: { hooks?: { command?: string }[] }[] } | undefined;
  for (const { command } of hooks?.SessionStart?.flatMap((g) => g.hooks ?? []) ?? []) {
    if (command?.startsWith('node ') && run(command, undefined, cwd)) started.push('SessionStart');
  }
  const servers = (read('.mcp.json').mcpServers ?? {}) as Record<string, { command?: string; args?: string[] }>;
  for (const [name, s] of Object.entries(servers)) if (s.command === 'node' && run('node', s.args ?? [], cwd)) started.push(name);
  return { used, started };
}

function runNode(command: string, args: string[] | undefined, cwd: string): boolean {
  const opts = { cwd, timeout: 10_000, stdio: 'ignore', windowsHide: true } as const;
  return (args ? spawnSync(command, args, opts) : spawnSync(command, { ...opts, shell: true })).status === 0;
}

/** for `!folder` */
export const folderWords = (f: FakeFolder): string => `CLAUDE FOLDER: ${f.used ? `used (${f.started.join(', ') || 'nothing to start'})` : 'left out'}`;
