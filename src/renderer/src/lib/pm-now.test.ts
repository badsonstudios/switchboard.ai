// The board's "Now" (issue 2144): what one block of a session's conversation
// says it is doing, and which fact wins when several are true.
import { describe, expect, it } from 'vitest';
import type { FeedBlockDto } from './feed';
import type { JobItem } from '../../../shared/pm';
import type { BoardRow } from '../../../shared/pm-board';
import { activityOf, nowOf, saysActivity, sessionOnItem, type WorkerNow } from './pm-now';

const AT = '2026-12-22T10:00:00.000Z';
type Tool = NonNullable<FeedBlockDto['tool']>;
const tool = (t: Partial<Tool>): FeedBlockDto => ({ seq: 1, kind: 'tool', tool: { name: 'X', summary: '', ...t } }) as FeedBlockDto;
const shell = (command: string, description?: string): FeedBlockDto =>
  tool({ name: 'Bash', category: 'shell', summary: command, detail: command, ...(description ? { description } : {}) });

describe('what a block says the session is doing', () => {
  it.each([
    'npx vitest run src/a.test.ts',
    'npm test',
    'npm run test -- --run',
    'cd /c/x && pytest -q',
    'dotnet test MySolution.sln',
    'cargo test --all',
    'npx playwright test e2e/a.spec.ts',
    './gradlew test',
  ])('%s is a test run', (command) => {
    expect(activityOf(shell(command))).toEqual({ kind: 'tests', what: command });
  });

  it.each(['git status', 'ls tests', 'cat test.log', 'npm run build', 'echo contest'])('%s is a command, not a test run', (command) => {
    expect(activityOf(shell(command))?.kind).toBe('command');
  });

  it('a described command is said in its own words, and still known for a test run', () => {
    expect(activityOf(shell('npx vitest run', 'Run the unit suite'))).toEqual({ kind: 'tests', what: 'Run the unit suite' });
  });

  it('a file by its name, an MCP tool by its tool, a subagent by its task, a long command cut to one line', () => {
    expect(activityOf(tool({ name: 'Edit', category: 'edit', editPath: 'C:\\r\\src\\App.tsx' }))).toEqual({ kind: 'edit', what: 'App.tsx' });
    expect(activityOf(tool({ name: 'Read', category: 'read', filePath: '/r/src/a.ts' }))).toEqual({ kind: 'read', what: 'a.ts' });
    expect(activityOf(tool({ name: 'Grep', category: 'read', summary: 'needle' }))).toEqual({ kind: 'search', what: 'needle' });
    expect(activityOf(tool({ name: 'mcp__s__t', mcp: { server: 's', tool: 't' } }))).toEqual({ kind: 'tool', what: 't' });
    expect(activityOf(tool({ name: 'Task', summary: 'Look for X' }))).toEqual({ kind: 'subagent', what: 'Look for X' });
    expect(activityOf(tool({ name: 'WebFetch', web: { kind: 'page', host: 'a.dev' } }))).toEqual({ kind: 'web', what: 'a.dev' });
    const long = activityOf(shell(`echo one\n${'x'.repeat(300)}`))!.what!;
    expect(long).toHaveLength(80);
    expect(long).not.toContain('\n');
  });

  it('a subagent’s own blocks and the user’s words are not the session’s doing', () => {
    expect(saysActivity({ ...shell('npm test'), sidechain: true })).toBe(false);
    expect(activityOf({ seq: 1, kind: 'user', text: 'hi' } as FeedBlockDto)).toBeUndefined();
  });
});

const row = (item: Partial<JobItem> = {}, over: Partial<BoardRow> = {}): BoardRow => ({
  job: { id: 'j', text: 'x', folder: '/r', template: { id: 't', name: 'T', stages: ['Queued', 'Working', 'Done'] }, atOnce: 5, overrides: {}, state: 'running', startedAt: '2026-12-22T10:00:00.000Z', items: [] },
  item: { id: '1', title: 'One', stage: 'Working', history: [], sessions: [], ...item },
  tone: 'working',
  stageIndex: 1,
  ...over,
});
const w = (over: Partial<WorkerNow> = {}): WorkerNow => ({ open: true, running: true, status: 'working', ...over });

describe('which fact "Now" says', () => {
  it('how it ended, before anything else, with the reason when there is one', () => {
    const r = row({ ending: { kind: 'failed', reason: 'gave up', at: AT } }, { move: { tone: 'waiting', reason: 'x' } });
    expect(nowOf(r, w({ activity: { kind: 'tests' } }))).toEqual({ key: 'failedWhy', what: 'gave up', at: AT });
    expect(nowOf(row({ ending: { kind: 'done', at: AT } }), undefined)).toEqual({ key: 'done', at: AT });
  });

  it('Done with its finish command still running says so, and what that asks of the user', () => {
    const at = { ending: { kind: 'done' as const, at: AT }, after: { step: 'finish' as const, rule: 'close-keep' as const, left: [] } };
    expect(nowOf(row(at), w())).toEqual({ key: 'finishing' });
    expect(nowOf(row(at, { move: { tone: 'needs', why: 'approval', cardId: 'w' } }), w())).toEqual({ key: 'approval' });
  });

  it('what the user has to do, before what the session is doing', () => {
    expect(nowOf(row({}, { move: { tone: 'waiting', reason: 'merge it' } }), w())).toEqual({ key: 'waiting', what: 'merge it' });
    expect(nowOf(row({}, { move: { tone: 'stuck', reason: 'folder gone' } }), w())).toEqual({ key: 'stuck', what: 'folder gone' });
    expect(nowOf(row({}, { move: { tone: 'needs', why: 'approval', cardId: 'w' } }), w())).toEqual({ key: 'approval' });
  });

  it('a live tool call; "working" until there is one; a new turn after a report is work again', () => {
    expect(nowOf(row(), w({ activity: { kind: 'tests', what: 'npm test' } }))).toEqual({ key: 'testsWhat', what: 'npm test' });
    expect(nowOf(row(), w({ activity: { kind: 'thinking' } }))).toEqual({ key: 'thinking', what: undefined });
    expect(nowOf(row(), w())).toEqual({ key: 'working' });
    expect(nowOf(row(), w({ reported: 'done' }))).toEqual({ key: 'working' });
  });

  it.each<[string, WorkerNow | undefined, string]>([
    ['nobody started', undefined, 'notStarted'],
    ['its card was closed', w({ open: false, running: false }), 'closed'],
    ['it reported', w({ status: 'done', reported: 'blocked' }), 'reported.blocked'],
    ['it reported, then stopped', w({ running: false, status: 'ended', reported: 'done' }), 'reported.done'],
    ['its process is gone', w({ running: false, status: 'ended' }), 'stopped'],
    ['background work', w({ status: 'background' }), 'background'],
    ['a turn ended without a report', w({ status: 'done' }), 'turnEnded'],
  ])('%s', (_name, worker, key) => {
    expect(nowOf(row(), worker).key).toBe(key);
  });

  it('a stale activity is not said once the session is idle', () => {
    expect(nowOf(row(), w({ status: 'idle', activity: { kind: 'tests' } })).key).toBe('turnEnded');
  });

  it('the session an item is with is its reviewer while one is on it', () => {
    const s = (cardId: string, purpose: 'work' | 'review') => ({ cardId, name: cardId, at: AT, purpose });
    expect(sessionOnItem(row({}, { worker: s('w', 'work'), reviewer: s('r', 'review') }))?.cardId).toBe('r');
    expect(sessionOnItem(row({}, { worker: s('w', 'work') }))?.cardId).toBe('w');
    expect(sessionOnItem(row())).toBeUndefined();
  });
});
