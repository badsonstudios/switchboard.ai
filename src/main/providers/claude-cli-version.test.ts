// The PATH CLI's version (#1629). Every failure is `undefined`, which every
// caller reads as "old": the route every CLI understands.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { CaptureResult } from '../transport/run-capture';

let cliPath: string | null = '/usr/local/bin/claude';
let capture: () => Promise<CaptureResult> = () =>
  Promise.resolve({ code: 0, stdout: '2.1.337 (Claude Code)\n', stderr: '' });
const asked: Array<{ file: string; args: readonly string[]; hasSignal: boolean }> = [];

vi.mock('./claude-cli-path', () => ({ resolveCliPath: () => cliPath }));
vi.mock('../transport/run-capture', () => ({
  runCapture: (file: string, args: readonly string[], opts: { signal?: AbortSignal } = {}) => {
    asked.push({ file, args, hasSignal: opts.signal instanceof AbortSignal });
    return capture();
  },
}));

import { readClaudeCliVersion, versionAtLeast } from './claude-cli-version';

beforeEach(() => {
  cliPath = '/usr/local/bin/claude';
  capture = () => Promise.resolve({ code: 0, stdout: '2.1.337 (Claude Code)\n', stderr: '' });
  asked.length = 0;
});

describe('readClaudeCliVersion', () => {
  it('asks the CLI itself, with a time limit, and reads the number', async () => {
    expect(await readClaudeCliVersion()).toBe('2.1.337');
    expect(asked).toEqual([{ file: '/usr/local/bin/claude', args: ['--version'], hasSignal: true }]);
  });

  it('is undefined when there is no CLI, and runs nothing', async () => {
    cliPath = null;
    expect(await readClaudeCliVersion()).toBeUndefined();
    expect(asked).toHaveLength(0);
  });

  it('is undefined for a non-zero exit or a run that never finished', async () => {
    capture = () => Promise.resolve({ code: 1, stdout: '2.1.337', stderr: 'boom' });
    expect(await readClaudeCliVersion()).toBeUndefined();
    capture = () => Promise.resolve({ code: null, stdout: '', stderr: '', error: 'aborted' });
    expect(await readClaudeCliVersion()).toBeUndefined();
  });

  it('never rejects, even if the runner does', async () => {
    capture = () => Promise.reject(new Error('spawn EINVAL'));
    await expect(readClaudeCliVersion()).resolves.toBeUndefined();
  });

  it('passes unreadable output through, and it then compares as old', async () => {
    capture = () => Promise.resolve({ code: 0, stdout: 'not a version\n', stderr: '' });
    const v = await readClaudeCliVersion();
    expect(v).toBe('not a version');
    expect(versionAtLeast(v!, '2.1.327')).toBe(false);
  });
});

describe('versionAtLeast', () => {
  it('compares dotted versions as numbers', () => {
    expect(versionAtLeast('2.1.327', '2.1.327')).toBe(true);
    expect(versionAtLeast('2.1.1000', '2.1.327')).toBe(true);
    expect(versionAtLeast('3.0.0', '2.1.327')).toBe(true);
    expect(versionAtLeast('2.1.99', '2.1.327')).toBe(false);
    expect(versionAtLeast('', '2.1.327')).toBe(false);
  });
});
