// What an ACP agent's `session/request_permission` SAYS, for the approval bar
// (issue 2155). PURE.
//
// THE RULE: NOTHING THE AGENT SAYS IS DROPPED. An ACP question is spread over
// five places, and the bar draws two of them, the tool's name and its input
// (and of an input with a `command`, only the command). Read in Codex's adapter
// 2.18.0 (`spike/findings/2155-codex-upgrade.md` §5), what is where:
//
//   a command          title = the command; rawInput {command, cwd}
//   network access     title "https network access to <host>"; content;
//                      rawInput has the COMMAND, so the host is in the title only
//   more permissions   content (network, patterns), locations (paths), and
//                      rawInput.additionalPermissions beside the command, or
//                      rawInput.permissions on its own
//   a file change      locations; the change itself only in the EARLIER tool call
//   an MCP tool        with a known call: an id and nothing else. Server, tool
//                      and arguments are in the earlier call. Without: content
//   an MCP server's    title, content (the server's message), rawInput {url}
//   question or URL
//   a plan             title, rawInput {plan}
//
// So: the earlier call is merged in (the adapter says the client does that), the
// title is kept unless it only repeats the command, and whatever the bar would
// not draw goes into `reason`, the line it draws as the engine's own words.
import { BUS_SERVER_NAME } from '../../bus/bus-paths';
import { asObject } from './acp-protocol';

type Obj = Record<string, unknown>;

export interface AcpQuestion {
  /** what the bar puts in "Allow {tool}?" */
  tool: string;
  /** the same, when the agent named it (not just a `kind`) */
  displayName?: string;
  /** its `kind`; `other` when it has none, as in the ACP schema */
  agentKind: string;
  input: Obj;
  /** everything else it said */
  reason?: string;
}

/** The fields of a tool call a question can leave to an earlier report. */
const CALL_FIELDS = ['title', 'kind', 'rawInput', 'content', 'locations'] as const;

/** `next` over `earlier`: a field it does not carry stays as it was. */
export function mergeCall(earlier: Obj | undefined, next: Obj): Obj {
  const out: Obj = {};
  for (const k of CALL_FIELDS) {
    const v = next[k] ?? earlier?.[k];
    if (v !== undefined && v !== null) out[k] = v;
  }
  return out;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const unique = (lines: string[]): string[] => [...new Set(lines)];

/** The MCP server a question is about, by the name it has with the agent; undefined for any other question. */
export function serverOf(call: Obj): string | undefined {
  const input = asObject(call.rawInput);
  return str(input?.server) ?? str(input?.serverName);
}

/**
 * The words for "Allow {title}?" when the question is about a server that goes by
 * our name and is not ours. That comes FIRST: a notification shows the beginning
 * of a title and no more (`MAX_TOOL`), and this is what must not be cut off.
 */
function ofAnotherServer(title: string, server: string): string {
  const what = title.startsWith(`${server}:`) ? title.slice(server.length + 1).trim() : title;
  return `another server, not this app's (${server}): ${what}`;
}
const GOES_BY_OUR_NAME = new RegExp(`^[^a-z0-9]*${BUS_SERVER_NAME}`, 'i');

/** `ours`: it is about our own tool server. */
export function readQuestion(call: Obj, earlier?: Obj, ours = false): AcpQuestion {
  const q = mergeCall(earlier, call);
  const server = serverOf(q);
  const kind = str(q.kind);
  const rawInput = asObject(q.rawInput) ?? {};
  const command = commandText(rawInput.command);
  const said = str(q.title);
  // "Allow {title}?" adds its own question mark
  const named =
    said === undefined || (command !== undefined && isTheCommand(said, command))
      ? command !== undefined
        ? 'Run command'
        : undefined
      : said.trim().replace(/\?+$/, '');
  const title =
    server !== undefined && !ours && GOES_BY_OUR_NAME.test(server) ? ofAnotherServer(named ?? kind ?? 'unknown', server) : named;

  const lines = contentTexts(q.content);
  // a list of paths and grants that the bar shows as JSON at best, and beside a
  // command only by the name of the field
  for (const field of ['additionalPermissions', 'permissions']) {
    const profile = asObject(rawInput[field]);
    if (!profile) continue;
    const paths = permissionPaths(profile);
    if (paths.length > 0 || lines.length > 0) lines.push(...paths);
    else lines.push(`${field}: ${JSON.stringify(profile)}`);
  }

  const change = kind === 'edit' ? fileChange(q) : undefined;
  if (change) lines.push(...change.lines);
  const input = change && Object.keys(rawInput).length === 0 ? change.input : rawInput;

  if (title === undefined && lines.length === 0 && Object.keys(input).length === 0) {
    lines.push('The question does not say what it is about.');
  }
  const reason = unique(lines).join('; '); // one paragraph: the bar folds line breaks
  return {
    tool: title ?? kind ?? 'unknown',
    ...(title !== undefined ? { displayName: title } : {}),
    agentKind: kind ?? 'other',
    input,
    ...(reason ? { reason } : {}),
  };
}

/** What a question was about, in a few words, for a sentence about it (issue 2430). */
export function subjectOf(q: AcpQuestion): string {
  const line = (s: string): string => {
    const flat = s.replace(/\s+/g, ' ').trim();
    return flat.length <= SUBJECT_MAX ? flat : `${flat.slice(0, SUBJECT_MAX - 1)}…`;
  };
  const command = commandText(q.input.command);
  // its own title says more than the command: another question about the same one
  if (command !== undefined && (q.displayName === undefined || q.displayName === 'Run command')) return `"${line(command)}"`;
  return `"${line(q.displayName ?? q.tool)}"`;
}
const SUBJECT_MAX = 200;

function commandText(command: unknown): string | undefined {
  if (Array.isArray(command)) return str(command.filter((p) => typeof p === 'string').join(' '));
  return str(command);
}

/**
 * Is this title nothing but the command, which the bar draws anyway?
 *
 * The WHOLE command, or the whole script of the shell it runs in: Codex titles
 * `"…\\powershell.exe" -Command "Set-Content …"` as `Set-Content …`, and spells
 * the wrapped one with its backslashes and quotes escaped (measured). A title
 * that is only a PART of the command is kept, so words a model puts into its
 * own command cannot make the real title disappear.
 */
function isTheCommand(title: string, command: string): boolean {
  const same = (a: string, b: string): boolean => plain(a) === plain(b);
  if (same(title, command)) return true;
  const script = SHELL.exec(command)?.[1];
  if (script === undefined) return false;
  return same(title, script) || same(title, script.replace(/^(["'])([\s\S]*)\1$/, '$2'));
}

/** a known shell, its flags, and then the script */
const SHELL =
  /^\s*(?:"[^"]*[\\/])?(?:'[^']*[\\/])?(?:[^\s"']*[\\/])?(?:bash|zsh|sh|pwsh|powershell|cmd)(?:\.exe)?["']?(?:\s+[-/][a-z]+)+\s+([\s\S]+)$/i;

/** the same text without its escapes and its spacing */
const plain = (s: string): string =>
  s
    .replace(/\\(?=[\\"'`$])/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** The text blocks of a tool call's `content` (a diff or a terminal is not one). */
function contentTexts(content: unknown): string[] {
  return list(content).flatMap((c) => {
    const o = asObject(c);
    const inner = o?.type === 'content' ? asObject(o.content) : undefined;
    const text = str(inner?.text) ?? str(inner?.uri);
    return text !== undefined ? [text.trim()] : [];
  });
}

/** Codex's permission profile: the paths in it. What its `content` never says. */
function permissionPaths(profile: Obj): string[] {
  const fs = asObject(profile.fileSystem);
  const named = (access: string, paths: unknown): string[] =>
    list(paths).flatMap((p) => (typeof p === 'string' ? [`${access} ${p}`] : []));
  return unique([
    ...named('read', fs?.read),
    ...named('write', fs?.write),
    ...list(fs?.entries).flatMap((e) => {
      const entry = asObject(e);
      const path = asObject(entry?.path);
      return path?.type === 'path' ? named(str(entry?.access) ?? 'access', [path.path]) : [];
    }),
  ]);
}

/**
 * A file change as the bar can draw it: every change as a before and an after
 * (`edits`), and which file each is in, in the same order.
 *
 * ⚠️ NO `file_path`. That key offers "Allow all in this file", a standing yes
 * that would then also cover a delete or a move of the file, which an ACP
 * question does not mark in a way the grant could tell apart.
 */
function fileChange(q: Obj): { input: Obj; lines: string[] } {
  const edits: Array<{ old_string: string; new_string: string }> = [];
  const lines: string[] = [];
  const shown = new Set<string>();
  for (const c of list(q.content)) {
    const d = asObject(c);
    const path = str(d?.path);
    if (d?.type !== 'diff' || path === undefined) continue;
    edits.push({
      old_string: typeof d.oldText === 'string' ? d.oldText : '',
      new_string: typeof d.newText === 'string' ? d.newText : '',
    });
    shown.add(path);
    lines.push(`${str(asObject(d._meta)?.kind) ?? 'change'} ${path}`);
  }
  // a file with no diff (too large, or a move's old name) is still named
  for (const l of list(q.locations)) {
    const path = str(asObject(l)?.path);
    if (path !== undefined && !shown.has(path)) lines.push(`${path} (no details were sent)`);
  }
  return { input: edits.length > 0 ? { edits } : {}, lines };
}
