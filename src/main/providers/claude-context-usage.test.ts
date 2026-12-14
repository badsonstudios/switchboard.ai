// How full a session's context window is (#715): reading the CLI's answer.
//
// The payloads are cut down from captures against the real CLI (2.1.288; see
// spike/findings/715-context-usage.md). What is pinned here is what the app
// does with them: the CLI's own percentage is used, only the numbers and a
// bounded instruction-file list survive (#1739), and an answer with no usable
// fill is NOTHING rather than zero.
import { describe, it, expect } from 'vitest';
import { getContextUsageRequest, readContextUsage, readInstructionFiles } from './claude-context-usage';
import { MAX_INSTRUCTION_FILES, MAX_INSTRUCTION_PATH, MAX_INSTRUCTION_TYPE } from '../../shared/context-usage';

/** a cold Opus session, as captured: the scalars, and two of the bulky keys */
const COLD = {
  categories: [{ name: 'System prompt', tokens: 3341, color: 'promptBorder', kind: 'used' }],
  totalTokens: 36198,
  maxTokens: 1000000,
  rawMaxTokens: 1000000,
  autocompactSource: 'model-default',
  percentage: 4,
  model: 'claude-opus-5-5',
  memoryFiles: [{ path: 'C:\\Users\\someone\\.claude\\CLAUDE.md', type: 'User', tokens: 742 }],
  autoCompactThreshold: 967000,
  isAutoCompactEnabled: true,
  apiUsage: null,
};

describe('the request', () => {
  it('is the get_context_usage verb, with the id it was given', () => {
    expect(getContextUsageRequest('r-1')).toMatchObject({
      type: 'control_request',
      request_id: 'r-1',
      request: { subtype: 'get_context_usage' },
    });
  });
});

describe('reading a get_context_usage answer', () => {
  it('takes the CLI’s own percentage, the three counts and the instruction files', () => {
    expect(readContextUsage(COLD)).toEqual({
      percentage: 4,
      totalTokens: 36198,
      maxTokens: 1000000,
      autoCompactAt: 967000,
      instructionFiles: [{ path: 'C:\\Users\\someone\\.claude\\CLAUDE.md', type: 'User', tokens: 742 }],
    });
  });

  it('carries the numbers and the trimmed file list, NOTHING ELSE from the answer (#1739)', () => {
    const read = readContextUsage({
      ...COLD,
      mcpTools: [{ name: 'secret_tool', serverName: 'srv', tokens: 9 }],
      memoryFiles: [{ path: '/home/x/CLAUDE.md', type: 'Project', tokens: 5, content: 'the rules', extra: 1 }],
    })!;
    expect(Object.keys(read).sort()).toEqual([
      'autoCompactAt',
      'instructionFiles',
      'maxTokens',
      'percentage',
      'totalTokens',
    ]);
    // each row is path, type, tokens: a file's content or any other field stays
    expect(read.instructionFiles).toEqual([{ path: '/home/x/CLAUDE.md', type: 'Project', tokens: 5 }]);
    expect(JSON.stringify(read)).not.toContain('secret_tool');
    expect(JSON.stringify(read)).not.toContain('the rules');
  });

  it('no list, an empty one, or one with nothing usable: no field at all (no section)', () => {
    for (const memoryFiles of [undefined, null, [], 'CLAUDE.md', {}, [null, 3, { path: '' }, { type: 'User' }]]) {
      const read = readContextUsage({ ...COLD, memoryFiles })!;
      expect(read.percentage).toBe(4);
      expect('instructionFiles' in read).toBe(false);
      expect('instructionFilesMore' in read).toBe(false);
    }
  });

  it('follows the window of the model the session is on', () => {
    // the same session after `set_model haiku`, as captured
    expect(
      readContextUsage({ ...COLD, totalTokens: 35607, maxTokens: 200000, percentage: 18, autoCompactThreshold: 167000 })
    ).toMatchObject({ percentage: 18, maxTokens: 200000, autoCompactAt: 167000 });
  });

  it('says no compaction point when auto-compact is off, or the CLI did not say', () => {
    expect(readContextUsage({ ...COLD, isAutoCompactEnabled: false })!.autoCompactAt).toBeNull();
    expect(readContextUsage({ ...COLD, autoCompactThreshold: undefined })!.autoCompactAt).toBeNull();
    // only `true` counts: a truthy string is not the CLI saying it is on
    expect(readContextUsage({ ...COLD, isAutoCompactEnabled: 'yes' })!.autoCompactAt).toBeNull();
  });

  it('works the percentage out from the two counts only when the CLI left it out', () => {
    expect(readContextUsage({ totalTokens: 150000, maxTokens: 200000 })).toMatchObject({ percentage: 75 });
    // the CLI's own figure wins when both are there
    expect(readContextUsage({ totalTokens: 150000, maxTokens: 200000, percentage: 74 })).toMatchObject({
      percentage: 74,
    });
  });

  it('⚠️ an answer with no usable fill is NOTHING, never zero', () => {
    expect(readContextUsage({})).toBeNull();
    expect(readContextUsage({ categories: [] })).toBeNull();
    expect(readContextUsage({ percentage: 'lots' })).toBeNull();
    expect(readContextUsage({ percentage: NaN })).toBeNull();
    expect(readContextUsage({ percentage: -3 })).toBeNull();
    expect(readContextUsage({ totalTokens: 10, maxTokens: 0 })).toBeNull();
    expect(readContextUsage({ totalTokens: 10 })).toBeNull();
  });

  it('keeps the figure inside 0 to 100 and whole', () => {
    expect(readContextUsage({ percentage: 140 })!.percentage).toBe(100);
    expect(readContextUsage({ percentage: 61.6 })!.percentage).toBe(62);
    expect(readContextUsage({ percentage: 0 })!.percentage).toBe(0);
  });

  it('a count the CLI got wrong is dropped, and the fill is still shown', () => {
    expect(readContextUsage({ percentage: 40, totalTokens: 'many', maxTokens: null })).toEqual({
      percentage: 40,
      totalTokens: null,
      maxTokens: null,
      autoCompactAt: null,
    });
  });
});

describe('the instruction-file list is bounded and checked (#1739)', () => {
  const row = (i: number): Record<string, unknown> => ({ path: `/p/${i}/CLAUDE.md`, type: 'Project', tokens: i });

  it('at most MAX_INSTRUCTION_FILES rows cross; the rest are COUNTED, not hidden', () => {
    const many = Array.from({ length: MAX_INSTRUCTION_FILES + 7 }, (_, i) => row(i));
    const out = readInstructionFiles(many)!;
    expect(out.files).toHaveLength(MAX_INSTRUCTION_FILES);
    expect(out.more).toBe(7);
    expect(readContextUsage({ percentage: 1, memoryFiles: many })!.instructionFilesMore).toBe(7);
    // under the cap there is no "more" field at all
    expect('instructionFilesMore' in readContextUsage({ percentage: 1, memoryFiles: [row(1)] })!).toBe(false);
  });

  it('a path that is too long, empty, not a string, or carries a control character is dropped; the rest still show', () => {
    const out = readInstructionFiles([
      { path: 'x'.repeat(MAX_INSTRUCTION_PATH + 1), type: 'User', tokens: 1 },
      { path: '', type: 'User', tokens: 1 },
      { path: 42, type: 'User', tokens: 1 },
      { path: `/a${String.fromCharCode(10)}b/CLAUDE.md`, type: 'User', tokens: 1 },
      { path: `/a${String.fromCharCode(0x85)}b/CLAUDE.md`, type: 'User', tokens: 1 },
      row(3),
    ])!;
    expect(out.files.map((f) => f.path)).toEqual(['/p/3/CLAUDE.md']);
    // a path exactly at the limit is a path
    expect(readInstructionFiles([{ path: 'y'.repeat(MAX_INSTRUCTION_PATH) }])!.files).toHaveLength(1);
  });

  it('an odd type or token count is blanked, not fatal', () => {
    const out = readInstructionFiles([
      { path: '/a', type: 'z'.repeat(MAX_INSTRUCTION_TYPE + 1), tokens: -1 },
      { path: '/b', type: 7, tokens: 'lots' },
      { path: '/c', type: 'Something new', tokens: 12.6 },
      { path: '/d', tokens: Infinity },
    ])!;
    expect(out.files).toEqual([
      { path: '/a', type: '', tokens: null },
      { path: '/b', type: '', tokens: null },
      // a scope word the CLI may add later is KEPT, as written
      { path: '/c', type: 'Something new', tokens: 13 },
      { path: '/d', type: '', tokens: null },
    ]);
  });
});
