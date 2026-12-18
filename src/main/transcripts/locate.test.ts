import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { findConversations, goneConversations, locateFiledConversation, MAX_LOCATE_DIRS } from './locate';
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

// Issue 1748: one sweep finds the pins the CLI moved, and the ones that are gone
describe('findConversations', () => {
  const OTHER = '1a2b3c4d-1111-4222-8333-444455556666';

  it('finds a conversation the CLI re-filed under a worktree, with its file and mtime', async () => {
    const { root, repo, wt } = setup();
    const file = write(root, wt, [turn(repo), { type: 'relocated', relocatedCwd: wt }, turn(wt)]);
    const at = new Date(1_700_000_000_000);
    fs.utimesSync(file, at, at);
    const r = await findConversations(root, [ID, OTHER]);
    expect(r.found).toEqual([{ nativeId: ID, file, mtimeMs: at.getTime() }]);
    expect(r.gone).toEqual([OTHER]);
  });

  it('an empty file is neither found (no row to draw) nor gone (the pin is kept)', async () => {
    const { root, repo } = setup();
    const dir = path.join(root, slugForCwd(repo));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${ID}.jsonl`), '');
    expect(await findConversations(root, [ID])).toEqual({ found: [], gone: [] });
  });

  it('one id asked twice is answered once', async () => {
    const { root, repo } = setup();
    write(root, repo, [turn(repo)]);
    expect((await findConversations(root, [ID, ID])).found).toHaveLength(1);
  });

  it('declines a root past the directory bound, and a root that will not list', async () => {
    const { root, repo } = setup();
    write(root, repo, [turn(repo)]);
    expect(await findConversations(root, [ID], { maxDirs: 0 })).toEqual({ found: [], gone: [] });
    expect(await findConversations(path.join(root, 'nope'), [ID])).toEqual({ found: [], gone: [] });
  });

  it('a hint that still holds the transcript answers with one stat, no sweep', async () => {
    const { root, repo, wt } = setup();
    const file = write(root, wt, [turn(repo), { type: 'relocated', relocatedCwd: wt }, turn(wt)]);
    const readdir = vi.spyOn(fs.promises, 'readdir');
    try {
      const r = await findConversations(root, [ID], { hints: new Map([[ID, file]]) });
      expect(r.found.map((f) => f.file)).toEqual([file]);
      expect(readdir).not.toHaveBeenCalled();
    } finally {
      readdir.mockRestore();
    }
  });

  it('a stale hint falls back to the sweep, and a hint outside the root is never statted', async () => {
    const { root, repo, wt } = setup();
    const file = write(root, wt, [turn(repo), { type: 'relocated', relocatedCwd: wt }, turn(wt)]);
    const stale = path.join(root, slugForCwd(repo), `${ID}.jsonl`);
    expect((await findConversations(root, [ID], { hints: new Map([[ID, stale]]) })).found.map((f) => f.file)).toEqual([
      file,
    ]);
    const outside = path.join(path.dirname(root), 'elsewhere', 'x', `${ID}.jsonl`);
    const stat = vi.spyOn(fs.promises, 'stat');
    try {
      await findConversations(root, [ID], { hints: new Map([[ID, outside]]) });
      expect(stat.mock.calls.map(([p]) => String(p))).not.toContain(outside);
    } finally {
      stat.mockRestore();
    }
  });

  // ⏱ 30 s, not the 5 s default (issue 1998): it makes 100 real directories and
  // sweeps them with real stats. Across ten Windows unit jobs on CI the whole
  // file took 0.14 to 0.26 s. On a run whose disk had stalled (every
  // disk-bound file 50 to 130 times slower for about two minutes), this test
  // took 7.75 s and failed. 30 s is about 4 times that.
  it('stops at the first hit rather than statting every directory', { timeout: 30_000 }, async () => {
    const { root, repo } = setup();
    write(root, repo, [turn(repo)]);
    for (let i = 0; i < 100; i += 1) fs.mkdirSync(path.join(root, `zz-empty-${i}`));
    const stat = vi.spyOn(fs.promises, 'stat');
    try {
      const r = await findConversations(root, [ID]);
      expect(r.found).toHaveLength(1);
      // every directory up to the end of the batch holding the hit, and no more
      // (from the real listing order, which differs between file systems)
      const names = fs.readdirSync(root);
      const at = names.indexOf(slugForCwd(repo));
      expect(at).toBeGreaterThanOrEqual(0);
      expect(stat.mock.calls).toHaveLength(Math.min(names.length, (Math.floor(at / 32) + 1) * 32));
      expect(names.length).toBeGreaterThan(32);
    } finally {
      stat.mockRestore();
    }
  });
});
