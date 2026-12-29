import { describe, expect, it } from 'vitest';
import { projectRepoOfTurnEnd } from './turn-ended-in-project';

const repo = new Set(['c:/repo/.git']);
const inRepo = [{ liveId: 'live-a', repoKey: 'c:/repo/.git' }];

describe('projectRepoOfTurnEnd (#1815)', () => {
  it('fires when a working session in a project repo goes idle', () => {
    expect(projectRepoOfTurnEnd({ sessionId: 'live-a', from: 'working', to: 'idle' }, inRepo, repo)).toBe('c:/repo/.git');
  });

  it('fires when it stops to ask, finishes, or crashes mid-turn', () => {
    for (const to of ['needs-input', 'needs-permission', 'done', 'crashed'] as const) {
      expect(projectRepoOfTurnEnd({ sessionId: 'live-a', from: 'working', to }, inRepo, repo)).toBe('c:/repo/.git');
    }
  });

  it('stays quiet for a change that does not leave working', () => {
    expect(projectRepoOfTurnEnd({ sessionId: 'live-a', from: 'idle', to: 'working' }, inRepo, repo)).toBeNull();
    expect(projectRepoOfTurnEnd({ sessionId: 'live-a', from: 'starting', to: 'idle' }, inRepo, repo)).toBeNull();
    expect(projectRepoOfTurnEnd({ sessionId: 'live-a', from: 'working', to: 'working' }, inRepo, repo)).toBeNull();
  });

  it('ignores a session outside every project, one in no repo, and one it does not know', () => {
    const sessions = [
      { liveId: 'live-a', repoKey: 'c:/other/.git' },
      { liveId: 'live-b', repoKey: null },
      { liveId: 'live-c' },
      { liveId: null, repoKey: 'c:/repo/.git' },
    ];
    for (const sessionId of ['live-a', 'live-b', 'live-c', 'live-unknown']) {
      expect(projectRepoOfTurnEnd({ sessionId, from: 'working', to: 'idle' }, sessions, repo)).toBeNull();
    }
  });

  it('picks the right one of two sessions in different repos', () => {
    const sessions = [
      { liveId: 'live-a', repoKey: 'c:/other/.git' },
      { liveId: 'live-b', repoKey: 'c:/repo/.git' },
    ];
    expect(projectRepoOfTurnEnd({ sessionId: 'live-a', from: 'working', to: 'idle' }, sessions, repo)).toBeNull();
    expect(projectRepoOfTurnEnd({ sessionId: 'live-b', from: 'working', to: 'idle' }, sessions, repo)).toBe('c:/repo/.git');
  });

  it('never fires with no projects open', () => {
    expect(projectRepoOfTurnEnd({ sessionId: 'live-a', from: 'working', to: 'idle' }, inRepo, new Set())).toBeNull();
  });
});
