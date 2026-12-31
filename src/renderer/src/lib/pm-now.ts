// The board's "Now" (issue 2144): what an item's worker session is doing this
// moment, read off its own conversation as it streams in. Nobody asked an AI
// for it: a running tool call is a fact, and a session that says nothing is
// described by the state it is in.
//
// PURE. `activityOf` reads the newest blocks; `nowOf` decides which fact wins.
import type { FeedBlockDto } from './feed';
import type { ItemSession } from '../../../shared/pm';
import type { BoardRow } from '../../../shared/pm-board';

export type ActivityKind =
  | 'tests'
  | 'command'
  | 'edit'
  | 'read'
  | 'search'
  | 'web'
  | 'subagent'
  | 'tool'
  | 'thinking'
  | 'writing';

export interface Activity {
  kind: ActivityKind;
  /** a file, a command, a tool: said beside the kind */
  what?: string;
}

/** A command that runs tests, by the runners in common use. The word shown is "tests"; the command is beside it. */
const TESTS =
  /(^|[\s;&|/\\])(vitest|jest|mocha|ava|pytest|playwright|ctest|rspec|phpunit|tox|busted)\b|\b(cargo|go|dotnet|mvn|gradle|gradlew|swift|deno|bun|mix|make|rake|flutter|dart)\b[^|;&]*\btest\b|\b(npm|pnpm|yarn|bun)\s+(run\s+)?(test|t|e2e)\b/i;

const WHAT_MAX = 80;
const oneLine = (s: string | undefined): string | undefined => {
  const l = s?.replace(/\s+/g, ' ').trim();
  return !l ? undefined : l.length > WHAT_MAX ? `${l.slice(0, WHAT_MAX - 1)}…` : l;
};
const leaf = (p: string): string => p.split(/[\\/]/).pop() || p;
const act = (kind: ActivityKind, what?: string): Activity => (what ? { kind, what } : { kind });

/** Is this block the session's own doing, and one that says what it is at? */
export function saysActivity(b: FeedBlockDto): boolean {
  return !b.sidechain && (b.kind === 'tool' || b.kind === 'thinking' || b.kind === 'assistant');
}

export function activityOf(b: FeedBlockDto): Activity | undefined {
  if (!saysActivity(b)) return undefined;
  if (b.kind === 'thinking') return act('thinking');
  if (b.kind === 'assistant') return act('writing');
  const tool = b.tool;
  if (!tool) return undefined;
  if (tool.web) return act('web', oneLine(tool.web.kind === 'page' ? tool.web.host : tool.web.query));
  if (tool.mcp) return act('tool', oneLine(tool.mcp.tool));
  if (tool.category === 'shell') {
    const kind = TESTS.test(tool.detail ?? tool.summary) || TESTS.test(tool.summary) ? 'tests' : 'command';
    return act(kind, oneLine(tool.description) ?? oneLine(tool.summary));
  }
  const file = tool.editPath ?? tool.filePath;
  if (tool.category === 'edit') return act('edit', file ? leaf(file) : oneLine(tool.summary));
  if (tool.category === 'read') return file ? act('read', leaf(file)) : act('search', oneLine(tool.summary));
  if (tool.name === 'Task' || tool.name === 'Agent') return act('subagent', oneLine(tool.description ?? tool.summary));
  return act('tool', tool.name);
}

/** What the window knows about the session an item is with. */
export interface WorkerNow {
  /** its card is open in the window */
  open: boolean;
  /** its process is running */
  running: boolean;
  /** the status its own row shows */
  status?: string;
  reported?: 'done' | 'failed' | 'blocked';
  activity?: Activity;
}

/** A line for "Now": an i18n key under `pmBoard.now`, and what goes into it. */
export interface NowLine {
  key: string;
  what?: string;
  /** an ISO time, for the drawing side to write in the user's own form */
  at?: string;
}

/** The session the item is with now: the reviewer while one is on it, else the worker session. */
export const sessionOnItem = (row: BoardRow): Pick<ItemSession, 'cardId' | 'name' | 'ai'> | undefined => row.reviewer ?? row.worker;

export function nowOf(row: BoardRow, w: WorkerNow | undefined): NowLine {
  const { ending, after } = row.item;
  // done, and its session is still open: this is why (issue 2145)
  if (ending && after?.step === 'finish' && !row.move) return { key: 'finishing' };
  // an ended item whose finish command did not go through is not over yet
  if (ending && after?.step !== 'stuck' && after?.step !== 'finish') {
    return ending.reason ? { key: `${ending.kind}Why`, what: ending.reason, at: ending.at } : { key: ending.kind, at: ending.at };
  }
  if (row.move) return row.move.tone === 'needs' ? { key: row.move.why } : { key: row.move.tone, what: row.move.reason };
  if (!w) return { key: 'notStarted' };
  if (!w.open) return { key: 'closed' };
  // working comes before a report: one that was given more to do after it is at it again
  if (w.running && (w.status === 'working' || w.status === 'starting')) {
    return w.activity ? { key: w.activity.what ? `${w.activity.kind}What` : w.activity.kind, what: w.activity.what } : { key: 'working' };
  }
  if (w.reported) return { key: `reported.${w.reported}` };
  if (!w.running) return { key: 'stopped' };
  return { key: w.status === 'background' ? 'background' : 'turnEnded' };
}
