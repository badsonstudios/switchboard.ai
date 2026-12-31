// The notices about folders' own settings, and who can answer one.
import { execFileSync } from 'child_process';
import { describe, expect, it, vi } from 'vitest';
import type { FolderSettingsAsk } from '../../shared/folder-ai-settings';
import { CHANNEL_CAPABILITIES } from '../../shared/ipc/capabilities';
import { FolderDecisions } from '../providers/codex/folder-decisions';
import { FolderSettingsNotices } from './folder-settings-notices';

const ask = (over: Partial<FolderSettingsAsk> = {}): FolderSettingsAsk => ({
  folder: 'C:/repo', key: 'c:/repo', digest: 'one', programs: [], settings: [], files: [], ...over,
});
function made() {
  const answers = new FolderDecisions();
  const changed = vi.fn();
  return { answers, changed, notices: new FolderSettingsNotices(answers, changed) };
}

describe('FolderSettingsNotices', () => {
  it('a card has the notice of the session that runs on it now, and none after a start without one', () => {
    const { notices, changed } = made();
    notices.started('a', 'Codex', ask());
    notices.started('a', 'Codex', ask({ digest: 'two' }));
    expect(notices.list()).toMatchObject([{ cardId: 'a', ai: 'Codex', digest: 'two' }]);
    notices.started('a', 'Claude Code', undefined);
    expect(notices.list()).toEqual([]);
    expect(changed).toHaveBeenLastCalledWith([]);
    changed.mockClear();
    notices.started('b', 'Claude Code', undefined);
    expect(changed).not.toHaveBeenCalled();
  });

  it.each([[true, 'use'], [false, 'leave']] as const)('an answer (%s) is kept, and is one for every card with the same question', (use, kept) => {
    const { notices, answers } = made();
    notices.started('a', 'Codex', ask());
    notices.started('b', 'Codex', ask());
    notices.started('c', 'Codex', ask({ digest: 'two' }));
    expect(notices.decide(notices.list()[0].id, use)).toBe(use);
    expect(answers.answer('c:/repo', 'one')).toBe(kept);
    expect(notices.list().map((n) => n.cardId)).toEqual(['c']);
  });

  it('a yes that Claude Code keeps is for the project: every card of it is answered, whatever its settings are', () => {
    const decide = vi.fn(() => true);
    const notices = new FolderSettingsNotices({ decide }, vi.fn());
    const claude = { kept: 'cli', off: 'servers' } as const;
    const all = () => {
      notices.started('a', 'Claude Code', ask({ claude }));
      notices.started('b', 'Claude Code', ask({ claude, digest: 'two' }));
      notices.started('c', 'Claude Code', ask({ claude, key: 'other' }));
      return notices.list()[0].id;
    };
    expect(notices.decide(all(), false)).toBe(false);
    expect(notices.list().map((n) => n.cardId)).toEqual(['b', 'c']);
    notices.started('b', 'Claude Code', undefined);
    notices.started('c', 'Claude Code', undefined);
    expect(notices.decide(all(), true)).toBe(true);
    expect(notices.list().map((n) => n.cardId)).toEqual(['c']);
  });

  it('an id that is gone, or was never there, decides nothing', () => {
    const { notices, answers } = made();
    notices.started('a', 'Codex', ask());
    const { id } = notices.list()[0];
    notices.started('a', 'Codex', ask({ digest: 'two' }));
    expect(notices.decide(id, true)).toBe(false);
    expect(notices.decide('a', true)).toBe(false);
    expect(answers.list()).toEqual([]);
  });

  it('settings nobody could read cannot be used, only put away', () => {
    const { notices, answers } = made();
    notices.started('a', 'Codex', ask({ digest: '', unreadable: 'many' }));
    notices.started('b', 'Codex', ask({ digest: '', unreadable: 'many' }));
    expect(notices.decide(notices.list()[0].id, true)).toBe(false);
    expect(notices.list()).toHaveLength(2);
    notices.decide(notices.list()[0].id, false);
    expect(notices.list().map((n) => n.cardId)).toEqual(['b']);
    expect(answers.list()).toEqual([]);
  });
});

describe('only the user, in the app, can say yes', () => {
  /** the files of `src`, without the tests, that have one of the words. git reads them all in a moment. */
  const mentioning = (...words: string[]): string[] =>
    execFileSync('git', ['grep', '--untracked', '-lwF', ...words.flatMap((w) => ['-e', w]), '--', '.'], { cwd: 'src', encoding: 'utf8' })
      .split('\n')
      .filter((f) => /\.tsx?$/.test(f) && !/\.test(-kit)?\.tsx?$/.test(f))
      .sort();

  it('the answer goes from the card’s button to the list, and no session’s tool, phone or notification is on the way', () => {
    expect(CHANNEL_CAPABILITIES['sessions:decideFolderSettings']).toBe('sessions.spawn');
    expect(mentioning('decideFolderSettings')).toEqual([
      'main/index.ts',
      'preload/index.ts',
      'renderer/src/components/CardNotices.tsx',
      'renderer/src/lib/folder-settings.ts',
      'shared/ipc/capabilities.ts',
    ]);
    // the list is the only one that keeps an answer; the check answers for itself
    expect(mentioning('folderDecisions', 'FolderDecisions')).toEqual([
      'main/index.ts',
      'main/providers/acp/fake-acp.ts',
      'main/providers/claude-folder-settings.ts',
      'main/providers/codex/codex-folder-check.ts',
      'main/providers/codex/codex-provider.ts',
      'main/providers/codex/folder-decisions.ts',
      'preload/index.ts',
      'renderer/src/components/settings/FolderSettingsSection.tsx',
      'shared/ipc/capabilities.ts',
    ]);
  });
});
