import { describe, expect, it } from 'vitest';
import { EXIT_PLAN_MODE_TOOL } from '../../../shared/plan-mode';
import { MAX_SIDE_CHARS } from './approval-diff';
import { PREVIEW_MAX_CHARS, PREVIEW_MAX_EDITS, previewLeavesOut } from './preview-cut';

const long = 'x'.repeat(PREVIEW_MAX_CHARS + 1);
const edit = (old_string: string, over: object = {}): object => ({ old_string, new_string: 'b', ...over });
const all = { replace_all: true };

describe('previewLeavesOut', () => {
  it.each<[string, string, Record<string, unknown>, boolean, string[]]>([
    ['a command', 'Bash', { command: 'npm test', description: 'Run them', timeout: 5 }, false, []],
    ['a long command', 'Bash', { command: long }, false, ['command']],
    ['a command in the background', 'Bash', { command: 'x', run_in_background: true }, false, ['run_in_background']],
    ['a command outside the sandbox', 'Bash', { command: 'x', dangerouslyDisableSandbox: true }, false, ['dangerouslyDisableSandbox']],
    ['the same two, not set', 'Bash', { command: 'x', dangerouslyDisableSandbox: false, run_in_background: false }, false, []],
    ['a field nobody knows', 'Bash', { command: 'x', dry_run: false }, false, ['dry_run']],
    ['an edit', 'Edit', { file_path: 'a', ...edit('a'), replace_all: false }, true, []],
    ['an edit of every match', 'Edit', { file_path: 'a', ...edit('a', all) }, true, ['replace_all']],
    ['a long edit with a diff', 'Edit', { file_path: 'a', ...edit(long) }, true, []],
    ['a long edit without one', 'Edit', { file_path: 'a', ...edit(long) }, false, ['old_string']],
    ['a file past what the diff takes', 'Write', { file_path: 'a', content: 'x\n'.repeat(MAX_SIDE_CHARS) }, true, ['content']],
    ['a short file without a diff', 'Write', { file_path: 'a', content: 'x' }, false, []],
    ['text beside a change, which the diff passes over', 'x', { ...edit('a'), content: 'c' }, true, ['content']],
    ['a few changes', 'MultiEdit', { file_path: 'a', edits: [edit('a'), edit('b', { replace_all: false })] }, false, []],
    ['more changes than are listed', 'MultiEdit', { file_path: 'a', edits: Array(PREVIEW_MAX_EDITS + 1).fill(edit('a')) }, false, ['edits']],
    ['a change that cannot be read', 'MultiEdit', { file_path: 'a', edits: [edit('a'), 7] }, false, ['edits']],
    ['the same with a diff', 'MultiEdit', { file_path: 'a', edits: [edit('a'), 7] }, true, ['edits']],
    ['every match, inside one of the changes', 'MultiEdit', { file_path: 'a', edits: [edit('a'), edit('b', all), edit('c', all)] }, false, ['replace_all']],
    ['the same with a diff ', 'MultiEdit', { file_path: 'a', edits: [edit('a'), edit('b', all)] }, true, ['replace_all']],
    ['a command beside a change', 'x', { command: 'rm', ...edit('a') }, true, ['old_string', 'new_string']],
    ['a notebook cell', 'NotebookEdit', { notebook_path: 'a', cell_id: 'c', new_source: 'x', edit_mode: 'replace' }, true, []],
    ['a cell that is deleted', 'NotebookEdit', { notebook_path: 'a', cell_id: 'c', new_source: '', edit_mode: 'delete' }, true, ['edit_mode']],
    ['a page', 'WebFetch', { url: `https://a.dev/${long}`, prompt: 'read it' }, true, []],
    ['a tool nobody knows', 'mcp__x', { a: 1, b: 'two' }, true, []],
    ['a description that is what the tool writes', 'mcp__x', { content: 'c', description: 'd' }, true, ['description']],
    ['a long field of one', 'mcp__x', { a: 'x'.repeat(400) }, true, ['a']],
    ['a plan, however long', EXIT_PLAN_MODE_TOOL, { plan: long.repeat(20) }, false, []],
    ['a plan as the CLI sends it', EXIT_PLAN_MODE_TOOL, { plan: 'p', planFilePath: '/p.md', allowedPrompts: [] }, true, []],
    ['a plan that allows more', EXIT_PLAN_MODE_TOOL, { plan: 'p', allowedPrompts: [{ tool: 'Bash', prompt: 'x' }] }, true, ['allowedPrompts']],
    ['a plan with something unknown', EXIT_PLAN_MODE_TOOL, { plan: 'p', planFilePath: '/p.md', other: 1 }, true, ['other']],
    ['the path of a plan on another tool', 'mcp__x', { content: 'c', planFilePath: '/p.md' }, true, ['planFilePath']],
  ])('%s', (_name, tool, input, withDiff, left) => {
    expect(previewLeavesOut(tool, input, withDiff)).toEqual(left);
  });
});
