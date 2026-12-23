// A project's own rules for its PM sessions (issue 2145): the file in the
// repository, and what a start command may be. Words from GLOSSARY.md.
//
// PURE: no Node, no window. `src/main/pm/pm-rules-file.ts` reads and writes the
// file; this says what its text means.
//
// THE FILE IS SHARED IN GIT AND EDITED BY HAND, so the format is Markdown a
// person can write from memory, and the reader never throws: a line it cannot
// use is dropped and NAMED, with its number, and everything else still counts.
// The one exception is an unfinished merge. Both sides' lines are then in the
// file, and taking either would be a guess about which command a session runs,
// so nothing in it is used until somebody finishes the merge.
//
// A START COMMAND COMES FROM A REPOSITORY, and what it is filled with comes
// from an AI. `commandProblem` and `itemIdFits` are the two doors: one line,
// one command, and nothing that changes what a session is allowed to do.
import { plainPmText } from './pm';
import { hasUnsafeControl, stripUnsafeControls } from './sibling-message';

/** Where the file is, inside the project's main folder. */
export const RULES_DIR = '.switchboard';
export const RULES_FILE = 'pm-rules.md';

/** What stands for the item's id in a command. */
export const ITEM_SLOT = '{item}';
/** The stage template a start command goes with unless the project says otherwise. */
export const START_TEMPLATE = 'Simple';

export const COMMAND_MAX = 500;
/** The longest text a project may add to the playbook or to the worker brief. */
export const RULES_TEXT_MAX = 20_000;
/** The largest file that is read at all. */
export const RULES_FILE_MAX = 100_000;
const TEMPLATE_NAME_MAX = 60;

export interface ProjectRules {
  /** '' = none: worker sessions follow the worker brief */
  startCommand: string;
  /** the start command makes its own branch and worktree, so switchboard makes none */
  ownBranch: boolean;
  /** '' = none. Run in an item's worker session once the item is Done, before anything is closed */
  finishCommand: string;
  /** '' = none. Run once by the PM session when its job has finished, before the final report */
  wrapUpCommand: string;
  /** a stage template's NAME, because ids differ between two people's Settings; '' = `START_TEMPLATE` */
  template: string;
  /** added to the playbook */
  playbook: string;
  /** added to the worker brief */
  workerBrief: string;
}
export type RulesField = keyof ProjectRules;
export const COMMAND_FIELDS = ['startCommand', 'finishCommand', 'wrapUpCommand'] as const;
export type CommandField = (typeof COMMAND_FIELDS)[number];

export const NO_RULES: Readonly<ProjectRules> = {
  startCommand: '',
  ownBranch: false,
  finishCommand: '',
  wrapUpCommand: '',
  template: '',
  playbook: '',
  workerBrief: '',
};

// ── a command ───────────────────────────────────────────────────────────────

export type CommandProblem = 'not-a-command' | 'not-one-line' | 'too-long' | 'settings-command' | 'no-item-here';

/**
 * Claude's own commands that change what a session may do, which AI account it
 * uses, or what is plugged into it. A file in a repository must not be able to
 * run one of these in a session nobody is watching.
 */
const SETTINGS_COMMANDS: ReadonlySet<string> = new Set([
  'add-dir',
  'allowed-tools',
  'auto-mode-setup',
  'config',
  'fewer-permission-prompts',
  'hooks',
  'import',
  'login',
  'logout',
  'mcp',
  'permissions',
  'plugin',
  'plugins',
  'reload-plugins',
  'sandbox',
  'settings',
  'update-config',
]);

const COMMAND = /^\/([\p{L}\p{N}_][\p{L}\p{N}_:.-]*)(?: .*)?$/u;

/** The command's name without its slash, or '' when this is not a command. */
export function commandName(command: string): string {
  return COMMAND.exec(command)?.[1] ?? '';
}

/** Why this cannot be a start, finish or wrap-up command, or null. '' is no command, and fine. */
export function commandProblem(command: string, field: CommandField = 'startCommand'): CommandProblem | null {
  if (command === '') return null;
  // before anything else: a second line would be a second instruction
  if (/[\r\n\u2028\u2029]/.test(command) || hasUnsafeControl(command)) return 'not-one-line';
  if (command.length > COMMAND_MAX) return 'too-long';
  const name = commandName(command);
  if (name === '') return 'not-a-command';
  if (SETTINGS_COMMANDS.has(name.toLowerCase())) return 'settings-command';
  // it runs once, for the whole job, so there is no item for the slot to stand for
  return field === 'wrapUpCommand' && command.includes(ITEM_SLOT) ? 'no-item-here' : null;
}

/**
 * An item's id that can stand in a command as ONE word and nothing else. The
 * id is written by an AI. A space would make it two arguments, and a command
 * file may put its arguments into a shell line, so what a shell reads as more
 * than a word is out too. What is left covers ticket numbers and short names.
 */
export function itemIdFits(id: string): boolean {
  return /^#?[\p{L}\p{N}][\p{L}\p{N}._/#-]*$/u.test(id) && !id.includes('..');
}

/** The command for one item, or null when the id cannot go into it. */
export function fillCommand(command: string, itemId: string): string | null {
  if (commandProblem(command) !== null) return null;
  if (!command.includes(ITEM_SLOT)) return command;
  // the slot cannot be in the command's name, so an id only ever adds a word
  return itemIdFits(itemId) ? command.split(ITEM_SLOT).join(itemId) : null;
}

// ── the file ────────────────────────────────────────────────────────────────

/** A line that was not used, or a text that cannot be. */
export interface RulesProblem {
  what: CommandProblem | 'not-yes-or-no' | 'repeated' | 'unknown-line' | 'text-too-long' | 'reserved-heading' | 'merge-mark';
  field?: RulesField;
  /** the line in the file, from 1 */
  line?: number;
  /** what it says, clipped */
  said?: string;
}

/** Why nothing in the file is used, and it cannot be written from the app. */
export type RulesLock = 'unreadable' | 'too-long' | 'conflict' | 'link';

export interface RulesRead {
  rules: ProjectRules;
  problems: RulesProblem[];
  lock?: RulesLock;
}

/** The line fields, in the order a new file has them. */
const LINES = [
  { field: 'startCommand', name: 'Start command' },
  { field: 'ownBranch', name: 'Start command makes its own branch and worktree' },
  { field: 'finishCommand', name: 'Finish command' },
  { field: 'wrapUpCommand', name: 'Wrap-up command' },
  { field: 'template', name: 'Stage template' },
] as const;
type LineField = (typeof LINES)[number]['field'];

const PARTS = [
  { field: 'playbook', name: 'Playbook' },
  { field: 'workerBrief', name: 'Worker brief' },
] as const;
type PartField = (typeof PARTS)[number]['field'];

const INTRO = [
  '# Project rules',
  '',
  '<!-- What Switchboard adds for PM sessions in this project. Edit it here, or with "Edit PM rules" on the',
  '     project menu. {item} in a command stands for the id of the item. -->',
  '',
];

/** Longer lines are read as text: no heading or line of ours is near this. */
const HEADING_MAX = 200;
const LINE_MAX = 1000;

const YES = new Set(['yes', 'true', 'on']);
const NO = new Set(['no', 'false', 'off', '']);
const words = (s: string): string => s.trim().replace(/\s+/g, ' ').toLowerCase();

/** "- Name: value", with or without the bullet, and with the name in bold or not. */
function fieldLine(line: string): { name: string; value: string } | null {
  if (line.length > LINE_MAX) return null;
  const m = /^\s*(?:[-*+]\s+)?(?:\*\*)?([\p{L}][\p{L}\p{N} '/-]{0,80}?)\s*(?:\*\*\s*:|:\s*\*\*|:)(?!\/\/)\s*(.*)$/u.exec(line);
  if (!m) return null;
  const value = m[2].trim();
  // a command is often written as code
  const code = /^`([^`]*)`$/.exec(value);
  return { name: words(m[1]), value: (code ? code[1] : value).trim() };
}

function partHeading(line: string): PartField | undefined {
  // no pattern with two open-ended spaces in it: a file from a repository could
  // hold a line that takes one minutes, and this runs in main
  if (line.length > HEADING_MAX || !/^#{1,3}\s/.test(line)) return undefined;
  const name = words(line.replace(/^#+/, '')).replace(/ ?#+$/, '');
  return PARTS.find((p) => words(p.name) === name)?.field;
}

interface Head {
  /** the lines above the first part, as they are */
  lines: string[];
  /** which field each of them sets, by index */
  fields: Map<number, { field: LineField; value: string }>;
  unknown: number[];
}

function headOf(lines: string[]): Head {
  const fields: Head['fields'] = new Map();
  const unknown: number[] = [];
  let closes = -1; // the line the open comment ends on
  // counted from the end once, so that many comments that never close cost nothing
  const lastClose = lines.findLastIndex((l) => l.includes('-->'));
  lines.forEach((line, i) => {
    if (i <= closes) return;
    const text = line.trim();
    // one that never closes is a line nobody knows, and hides nothing after it
    if (text.startsWith('<!--') && i <= lastClose) {
      closes = i;
      while (!lines[closes].includes('-->')) closes++;
      return;
    }
    if (text === '' || /^#\s+project rules\s*#*$/i.test(text)) return;
    const f = fieldLine(line);
    // the dialog says "The start command…", and people copy what they see
    const known = f && LINES.find((l) => words(l.name) === f.name.replace(/^the /, ''));
    if (f && known) fields.set(i, { field: known.field, value: f.value });
    else unknown.push(i);
  });
  return { lines, fields, unknown };
}

interface Part {
  field: PartField;
  at: number;
  heading: string;
  lines: string[];
}

/** The file cut at its part headings. */
function cut(text: string): { head: string[]; parts: Part[] } {
  const head: string[] = [];
  const parts: Part[] = [];
  text.split('\n').forEach((line, i) => {
    const field = partHeading(line);
    if (field) parts.push({ field, at: i, heading: line, lines: [] });
    else (parts.at(-1)?.lines ?? head).push(line);
  });
  return { head, parts };
}

/** What git writes around the two halves of an unfinished merge. */
const MERGE_MARK = /^(?:<{7}|>{7}) /m;

const blankEdges = (lines: string[]): string => lines.join('\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd();
const clip = (s: string): string => (s.length > 80 ? `${s.slice(0, 79)}…` : s);

export function readRules(raw: string): RulesRead {
  const text = plainPmText(raw);
  if (text.length > RULES_FILE_MAX) return { rules: { ...NO_RULES }, problems: [], lock: 'too-long' };
  if (MERGE_MARK.test(text)) return { rules: { ...NO_RULES }, problems: [], lock: 'conflict' };
  const rules: ProjectRules = { ...NO_RULES };
  const problems: RulesProblem[] = [];
  const { head, parts } = cut(text);
  const seen = new Set<RulesField>();
  /** the first one counts, wherever the second came from */
  const first = (field: RulesField, line: number): boolean => {
    if (seen.has(field)) {
      problems.push({ what: 'repeated', field, line });
      return false;
    }
    seen.add(field);
    return true;
  };

  const h = headOf(head);
  for (const [i, { field, value }] of h.fields) {
    const line = i + 1;
    if (!first(field, line)) continue;
    if (field === 'ownBranch') {
      const said = words(value);
      if (YES.has(said)) rules.ownBranch = true;
      else if (!NO.has(said)) problems.push({ what: 'not-yes-or-no', field, line, said: clip(value) });
    } else if (field === 'template') {
      rules.template = value.slice(0, TEMPLATE_NAME_MAX);
    } else {
      const what = commandProblem(value, field);
      if (what === null) rules[field] = value;
      else problems.push({ what, field, line, said: clip(value) });
    }
  }
  for (const i of h.unknown) problems.push({ what: 'unknown-line', line: i + 1, said: clip(h.lines[i].trim()) });
  for (const p of parts) {
    if (!first(p.field, p.at + 1)) continue;
    // a text from a repository must not hold characters nobody can see
    const body = stripUnsafeControls(blankEdges(p.lines));
    if (body.length > RULES_TEXT_MAX) problems.push({ what: 'text-too-long', field: p.field, line: p.at + 1 });
    else rules[p.field] = body;
  }
  return { rules, problems };
}

/** The rules out of anything the window sent, and what in them cannot be used. */
export function rulesOf(raw: unknown): { rules: ProjectRules; problems: RulesProblem[] } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const rules: ProjectRules = { ...NO_RULES };
  for (const field of Object.keys(NO_RULES) as RulesField[]) {
    const v = r[field];
    if (field === 'ownBranch') {
      if (typeof v !== 'boolean') return null;
      rules.ownBranch = v;
    } else {
      if (typeof v !== 'string') return null;
      rules[field] = v;
    }
  }
  return { rules: tidy(rules), problems: rulesProblems(rules) };
}

/** Without the spaces around a value that no reader would give back. */
function tidy(r: ProjectRules): ProjectRules {
  return {
    ...r,
    startCommand: r.startCommand.trim(),
    finishCommand: r.finishCommand.trim(),
    wrapUpCommand: r.wrapUpCommand.trim(),
    template: r.template.trim(),
    playbook: blankEdges(plainPmText(r.playbook).split('\n')),
    workerBrief: blankEdges(plainPmText(r.workerBrief).split('\n')),
  };
}

/** What stops these rules from being saved: they must read back as they are. */
export function rulesProblems(typed: ProjectRules): RulesProblem[] {
  const r = tidy(typed);
  const out: RulesProblem[] = [];
  for (const field of COMMAND_FIELDS) {
    const what = commandProblem(r[field], field);
    if (what) out.push({ what, field });
  }
  for (const { field } of PARTS) {
    const lines = r[field].split('\n');
    if (r[field].length > RULES_TEXT_MAX) out.push({ what: 'text-too-long', field });
    // the whole file would count as an unfinished merge from then on
    else if (MERGE_MARK.test(r[field])) out.push({ what: 'merge-mark', field });
    // it would end this text and start the other one
    else if (lines.some((l) => partHeading(l))) out.push({ what: 'reserved-heading', field });
  }
  return out;
}

/**
 * The file with these rules in it. `held` is what it says now. ONLY WHAT IS
 * DIFFERENT IS WRITTEN: a line or a part that says what it said keeps its exact
 * words, and so do comments, lines nobody could read, and a value that was not
 * used. Somebody wrote those by hand, and nobody asked for them to go.
 */
export function writeRules(typed: ProjectRules, held?: string): string {
  const rules = tidy(typed);
  const fresh = held === undefined || held.trim() === '';
  const { head, parts } = fresh ? { head: INTRO, parts: [] } : cut(plainPmText(held));
  const value = (f: LineField): string => (f === 'ownBranch' ? (rules.ownBranch ? 'yes' : 'no') : rules[f]);
  const lineFor = (f: LineField): string => `- ${LINES.find((l) => l.field === f)!.name}: ${value(f)}`.trimEnd();

  const was = fresh ? undefined : tidy(readRules(held).rules);
  const kept = (f: RulesField): boolean => was?.[f] === rules[f];

  const { fields } = headOf(head);
  const done = new Set<LineField>();
  const lines: string[] = [];
  let after = -1;
  head.forEach((line, i) => {
    const f = fields.get(i);
    if (!f) {
      lines.push(line);
      return;
    }
    // only the first line for a thing ever counted, so only that one changes
    lines.push(done.has(f.field) || kept(f.field) ? line : lineFor(f.field));
    done.add(f.field);
    after = lines.length;
  });
  const missing = LINES.filter((l) => !done.has(l.field) && (fresh || (l.field === 'ownBranch' ? rules.ownBranch : rules[l.field] !== '')));
  if (after < 0) {
    while (lines.length > 0 && lines.at(-1)!.trim() === '') lines.pop();
    if (lines.length > 0 && missing.length > 0) lines.push('');
    after = lines.length;
  }
  lines.splice(after, 0, ...missing.map((l) => lineFor(l.field)));

  const out = [lines.join('\n').trimEnd()];
  const put = new Set<PartField>();
  const part = (field: PartField): void => {
    if (put.has(field)) return;
    put.add(field);
    const name = PARTS.find((p) => p.field === field)!.name;
    out.push(`## ${name}${rules[field] === '' ? '' : `\n\n${rules[field]}`}`);
  };
  for (const p of parts) {
    if (put.has(p.field) || kept(p.field)) {
      put.add(p.field);
      out.push([p.heading, ...p.lines].join('\n').trimEnd());
    } else part(p.field);
  }
  for (const p of PARTS) if (fresh || rules[p.field] !== '') part(p.field);
  return `${out.filter((s) => s !== '').join('\n\n')}\n`;
}

// ── over IPC ────────────────────────────────────────────────────────────────

/** A project's rules file as main read it. */
export interface PmRulesFile extends RulesRead {
  projectId: string;
  projectName: string;
  path: string;
  /** false until the first save */
  exists: boolean;
  /** what the file says, to hand back with a change (`seen`); '' when there is none */
  text: string;
}

/** `pm:setRules`: what the file says now, and whether the change got there. */
export interface PmRulesSave {
  saved: boolean;
  /** not written, because the file no longer says what the caller had been shown */
  changed?: true;
  /** not written, because of these */
  refused?: RulesProblem[];
  file: PmRulesFile;
}
