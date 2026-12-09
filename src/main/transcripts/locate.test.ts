import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { goneConversations, locateFiledConversation, MAX_LOCATE_DIRS } from './locate';
import { conversationFile, slugForCwd } from './paths';
import { tempDir } from '../../test-temp-dirs';

const ID = '0f6a3d0e-1111-4222-8333-444455556666';

function setup(): { root: string; repo: string; wt: string } {
  const base = tempDir('sb-locate-');
  const root = path.join(base, 'projects');
  fs.mkdirSync(root);
  return { root, repo: path.join(base, 'repo'), wt: path.join(base, 'repo', '.claude', 'worktrees', 'x') };
}

function write(root: string, filedUnder: string, lines: Record<string, unknown>[], id = ID): string {
  const dir = path.join(root, slugForCwd(filedUnder));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.jsonl`);
  fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  return file;
}

const turn = (cwd: string) => ({ type: 'user', sessionId: ID, cwd, message: { role: 'user', content: 'hi' } });

// #1664: the card's own conversation, wherever the CLI filed it
describe('locateFiledConversation', () => {
  it('finds a conversation filed under the folder it started in', () => {
    const { root, repo } = setup();
    const file = write(root, repo, [turn(repo)]);
    expect(locateFiledConversation(root, ID)).toEqual({ file, folder: repo });
  });

  it('finds one the CLI moved into a worktree, and names the worktree', () => {
    const { root, repo, wt } = setup();
    const file = write(root, wt, [turn(repo), { type: 'relocated', relocatedCwd: wt }, turn(wt)]);
    const got = locateFiledConversation(root, ID);
    expect(got).toEqual({ file, folder: wt });
    // the answer round-trips through the resolver every consumer uses
    expect(conversationFile(root, got!.folder, ID)).toBe(file);
  });

  it('a moved file with only the relocated line after the move is still found', () => {
    const { root, repo, wt } = setup();
    write(root, wt, [turn(repo), { type: 'relocated', relocatedCwd: wt }]);
    expect(locateFiledConversation(root, ID)?.folder).toBe(wt);
  });

  it('nowhere is null', () => {
    const { root, repo } = setup();
    write(root, repo, [turn(repo)], '0f6a3d0e-9999-4222-8333-444455556666');
    expect(locateFiledConversation(root, ID)).toBeNull();
  });

  it('a file no line of which names its directory is not answered (no folder to resume from)', () => {
    const { root, repo, wt } = setup();
    write(root, wt, [turn(repo)]);
    expect(locateFiledConversation(root, ID)).toBeNull();
  });

  it('an id that is not a conversation id is never interpolated into a path', () => {
    const { root } = setup();
    expect(locateFiledConversation(root, '../escape')).toBeNull();
    expect(locateFiledConversation(root, '--help')).toBeNull();
  });

  it('a root that will not list, or no root, is null', () => {
    const { root } = setup();
    expect(locateFiledConversation(path.join(root, 'missing'), ID)).toBeNull();
    expect(locateFiledConversation('', ID)).toBeNull();
  });

  it('declines a root past the directory cap', () => {
    const { root, repo } = setup();
    write(root, repo, [turn(repo)]);
    for (let i = 0; i < 3; i++) fs.mkdirSync(path.join(root, `d${i}`));
    expect(locateFiledConversation(root, ID, 4)).toEqual(expect.objectContaining({ folder: repo }));
    fs.mkdirSync(path.join(root, 'd3'));
    expect(locateFiledConversation(root, ID, 4)).toBeNull();
    expect(MAX_LOCATE_DIRS).toBeGreaterThan(100);
  });
});

// Issue 1657: a pin is dropped only on a CERTAIN "gone"
describe('goneConversations', () => {
  const OTHER = '1a2b3c4d-1111-4222-8333-444455556666';

  it('answers an id with no transcript in any project directory', async () => {
    const { root, repo } = setup();
    write(root, repo, [turn(repo)]);
    expect(await goneConversations(root, [ID, OTHER])).toEqual([OTHER]);
  });

  it('a conversation the CLI re-filed under ANOTHER folder is not gone', async () => {
    const { root, repo, wt } = setup();
    write(root, wt, [turn(repo), { type: 'relocated', relocatedCwd: wt }, turn(wt)]);
    expect(await goneConversations(root, [ID])).toEqual([]);
  });

  it('a root that will not list answers nothing gone: a pin is not dropped on a guess', async () => {
    const { root } = setup();
    expect(await goneConversations(path.join(root, 'no-such-root'), [ID])).toEqual([]);
  });

  it('past the directory bound it declines to look, and answers nothing gone', async () => {
    const { root, repo } = setup();
    write(root, repo, [turn(repo)], OTHER);
    expect(await goneConversations(root, [ID], 0)).toEqual([]);
  });

  it('a stat that fails for a reason other than "no such file" keeps the pin', async () => {
    const { root, repo } = setup();
    write(root, repo, [turn(repo)], OTHER);
    const stat = vi.spyOn(fs.promises, 'stat').mockRejectedValue(Object.assign(new Error('locked'), { code: 'EBUSY' }));
    try {
      expect(await goneConversations(root, [ID])).toEqual([]);
    } finally {
      stat.mockRestore();
    }
  });

  it('never looks up something that is not a conversation id', async () => {
    const { root } = setup();
    expect(await goneConversations(root, ['../../etc/passwd'])).toEqual([]);
  });
});
