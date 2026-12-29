// The reader behind check:codex's no-turn check (issue 2155): each of the two
// things that keep the user the reviewer must be seen on its own.
import { describe, expect, it } from 'vitest';
import { reviewersInLog } from './codex-reviewer-log';

const line = (way: 'IN' | 'OUT', msg: unknown): string => `2026-01-02 03:04:05,678 [${way}] ${JSON.stringify(msg)}`;
const start = (answer: string | undefined): string[] => [
  line('IN', { id: 10, method: 'thread/start', params: { cwd: 'C:/tmp/x' } }),
  // another answer, and a notification, in between
  line('OUT', { id: 9, result: { approvalsReviewer: 'someone-else' } }),
  line('OUT', { method: 'thread/started', params: { thread: { id: 't' } } }),
  line('OUT', { id: 10, result: { thread: { id: 't' }, ...(answer ? { approvalsReviewer: answer } : {}) } }),
];
const setMode = (answer: string): string[] => [
  line('IN', { id: 11, method: 'thread/settings/update', params: { threadId: 't', approvalsReviewer: 'user' } }),
  line('OUT', { id: 11, result: {} }),
  line('OUT', { method: 'thread/settings/updated', params: { threadId: 't', threadSettings: { approvalsReviewer: answer } } }),
];

describe('reviewersInLog', () => {
  it('both in place: the user, twice', () => {
    expect(reviewersInLog([...start('user'), ...setMode('user')].join('\r\n'))).toEqual({ opened: ['user'], set: ['user'] });
  });

  it('CODEX_CONFIG lost: the session opens with the hidden reviewer, though the mode names the user', () => {
    expect(reviewersInLog([...start('auto_review'), ...setMode('user')].join('\n'))).toEqual({
      opened: ['auto_review'],
      set: ['user'],
    });
  });

  it('the mode set lost: nothing is set, though the session opens with the user', () => {
    expect(reviewersInLog(start('user').join('\n'))).toEqual({ opened: ['user'], set: [] });
  });

  it('settings Codex reports by itself, a model change and lines that are not JSON do not count as a mode', () => {
    const log = [
      ...start(undefined),
      '[SYS] Logger initialized {"pid":1}',
      'half a line [OUT] {"method":',
      line('IN', { id: 12, method: 'thread/settings/update', params: { threadId: 't', model: 'm' } }),
      line('OUT', { method: 'thread/settings/updated', params: { threadSettings: { approvalsReviewer: 'user' } } }),
    ];
    expect(reviewersInLog(log.join('\n'))).toEqual({ opened: ['not named'], set: [] });
  });
});
