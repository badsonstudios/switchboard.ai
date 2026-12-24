import { describe, expect, it } from 'vitest';
import { EXIT_PLAN_MODE_TOOL } from '../../../shared/plan-mode';
import { MAX_SIDE_CHARS } from './approval-diff';
import { PREVIEW_MAX_CHARS, PREVIEW_MAX_EDITS, previewIsCut } from './preview-cut';

const long = 'x'.repeat(PREVIEW_MAX_CHARS + 1);
const edit = (old_string: string, new_string = 'b'): object => ({ old_string, new_string });

describe('previewIsCut', () => {
  it.each<[string, string, Record<string, unknown>, boolean, boolean]>([
    ['a command', 'Bash', { command: 'npm test', description: 'Run them', timeout: 5 }, false, false],
    ['a long command', 'Bash', { command: long }, false, true],
    ['a command in the background', 'Bash', { command: 'x', run_in_background: true }, false, false],
    ['a command outside the sandbox', 'Bash', { command: 'x', dangerouslyDisableSandbox: true }, false, true],
    ['the same, not set', 'Bash', { command: 'x', dangerouslyDisableSandbox: false }, false, false],
    ['an edit', 'Edit', { file_path: 'a', ...edit('a') }, true, false],
    ['an edit of every match', 'Edit', { file_path: 'a', ...edit('a'), replace_all: true }, true, true],
    ['a long edit with a diff', 'Edit', { file_path: 'a', ...edit(long) }, true, false],
    ['a long edit without one', 'Edit', { file_path: 'a', ...edit(long) }, false, true],
    ['a file past what the diff takes', 'Write', { file_path: 'a', content: 'x\n'.repeat(MAX_SIDE_CHARS) }, true, true],
    ['a short file without a diff', 'Write', { file_path: 'a', content: 'x' }, false, false],
    ['a few changes', 'MultiEdit', { file_path: 'a', edits: [edit('a')] }, false, false],
    ['more changes than are listed', 'MultiEdit', { file_path: 'a', edits: Array(PREVIEW_MAX_EDITS + 1).fill(edit('a')) }, false, true],
    ['a change that cannot be read', 'MultiEdit', { file_path: 'a', edits: [edit('a'), 7] }, false, true],
    ['a command beside a change', 'x', { command: 'rm', ...edit('a') }, true, true],
    ['a notebook cell', 'NotebookEdit', { notebook_path: 'a', cell_id: 'c', new_source: 'x' }, true, false],
    ['a cell that is deleted', 'NotebookEdit', { notebook_path: 'a', cell_id: 'c', new_source: '', edit_mode: 'delete' }, true, true],
    ['a page', 'WebFetch', { url: `https://a.dev/${long}`, prompt: 'read it' }, true, false],
    ['a tool nobody knows', 'mcp__x', { a: 1, b: 'two' }, true, false],
    ['a long field of one', 'mcp__x', { a: 'x'.repeat(400) }, true, true],
    ['a plan, however long', EXIT_PLAN_MODE_TOOL, { plan: long.repeat(20) }, false, false],
  ])('%s', (_name, tool, input, withDiff, cut) => {
    expect(previewIsCut(tool, input, withDiff)).toBe(cut);
  });
});
