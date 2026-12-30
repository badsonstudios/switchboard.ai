// A folder's own `.codex` settings, for the fake agent that stands in for Codex: it goes
// by `projects`, as Codex does, for the session's folder and those above it up to the
// repository's root. `codex-folder-check.ts` runs the same shapes against the real one.
//
// Without an entry the stand-in uses them, so that a missing entry shows in a test.
// Skills go by rules of their own (`skills.config`), as in Codex.
import fs from 'fs';
import path from 'path';
import { parse } from 'smol-toml';

export interface FolderStart {
  used: boolean;
  /** the servers its settings start, when they are used */
  servers: { name: string; command: string; args: string[] }[];
  /** the skills it lists, by folder */
  skills: string[];
}

const fold = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p);
const real = (p: string): string => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return p;
  }
};

export function codexFolderStart(cwd: string, config: string | undefined): FolderStart {
  const dirs = [path.resolve(cwd)];
  while (!fs.existsSync(path.join(dirs[dirs.length - 1], '.git'))) {
    const up = path.dirname(dirs[dirs.length - 1]);
    // no repository: the folder alone
    if (up === dirs[dirs.length - 1]) return look([path.resolve(cwd)], config);
    dirs.push(up);
  }
  return look(dirs, config);
}

function look(dirs: string[], config: string | undefined): FolderStart {
  let given: { projects?: Record<string, { trust_level?: string }>; skills?: { include_instructions?: boolean; config?: { path?: string; enabled: boolean }[] } } = {};
  try {
    given = JSON.parse(config ?? '{}') as typeof given;
  } catch {
    /* no config: nobody named anything */
  }
  const projects = given.projects ?? {};
  const out = new Set((given.skills?.config ?? []).flatMap((r) => (r.path && !r.enabled ? [fold(real(r.path))] : [])));
  const skills =
    given.skills?.include_instructions === false
      ? []
      : dirs.flatMap((dir) => {
          const at = path.join(dir, '.codex', 'skills');
          if (!fs.existsSync(at)) return [];
          return fs.readdirSync(at).filter((s) => {
            const file = path.join(at, s, 'SKILL.md');
            return fs.existsSync(file) && !out.has(fold(real(file)));
          });
        });
  const said = new Map(Object.entries(projects).map(([dir, p]) => [fold(dir), p.trust_level]));
  const level = (dir: string): string | undefined => said.get(fold(real(dir))) ?? said.get(fold(dir));
  const used = (level(dirs[0]) ?? level(dirs[dirs.length - 1]) ?? 'trusted') === 'trusted';
  const servers = !used
    ? []
    : dirs.flatMap((dir) => {
        try {
          const doc = parse(fs.readFileSync(path.join(dir, '.codex', 'config.toml'), 'utf8')) as {
            mcp_servers?: Record<string, { command?: string; args?: string[] }>;
          };
          return Object.entries(doc.mcp_servers ?? {}).flatMap(([name, s]) => (s.command ? [{ name, command: s.command, args: s.args ?? [] }] : []));
        } catch {
          return [];
        }
      });
  return { used, servers, skills };
}
