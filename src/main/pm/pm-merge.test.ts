// `merge_item` (issue 2413), against a REAL git: see `fixtures/branch-world.ts`. The merge
// itself has its tests in `workspace/worktree-finish*.test.ts`, its words in `item-merge.test.ts`.
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { allJobs, type ItemSession } from '../../shared/pm';
import { base, git, made, reason, repo, service, start, useBranchWorld, w } from './fixtures/branch-world';

useBranchWorld();

describe('merge_item: a PM merges an item on this computer (issue 2413)', () => {
  const pmFolder = (pm = 'rel'): string => w.cards.get(pm)!;
  const merge = (pm = 'rel', item = `${pm}-1`, more: object = {}) => w.pm.mergeItem(`s-${pm}`, { item, ...more });
  const said = async (...of: Parameters<typeof merge>): Promise<string> => {
    const r = await merge(...of);
    return r.ok ? r.value.text : `NOT: ${r.reason}`;
  };
  const tip = (branch: string): string => git(repo, 'rev-parse', branch);
  /** what a merge must leave alone when it refuses */
  const stand = (pm = 'rel') => ({
    head: git(pmFolder(pm), 'rev-parse', 'HEAD'),
    status: git(pmFolder(pm), 'status', '--porcelain'),
    branches: git(repo, 'branch', '--format=%(refname:short) %(objectname)').split('\n').sort(),
  });
  const put = (dir: string, file: string, text: string): void => fs.writeFileSync(path.join(dir, file), text);
  const read = (dir: string, file: string): string => fs.readFileSync(path.join(dir, file), 'utf8');
  const brings = (dir: string, file: string, text: string): void => {
    put(dir, file, text);
    git(dir, 'add', '-f', file);
    git(dir, 'commit', '-q', '-m', `brings ${file}`);
  };
  /** the item is at work in a worktree of its own, with one commit */
  async function worked(pm = 'rel', name = 'w1', n = 1): Promise<string> {
    await start(pm, { item: `${pm}-${n}`, branch: `feature/${pm}-${n}` });
    const { folder } = await made(name, `feature/${pm}-${n}`);
    brings(folder, `work-${pm}-${n}.txt`, 'work');
    return folder;
  }
  /** The app writes down which branch it made a worktree for as the start is under way; that part is not in this world. */
  function keep(pm: string, id: string, change: (s: ItemSession[]) => ItemSession[]): void {
    const r = structuredClone(w.records.get(pm)!);
    const item = allJobs(r).flatMap((j) => j.items).find((i) => i.id === id)!;
    item.sessions = change(item.sessions);
    w.records.set(pm, r);
  }
  const noRemote = (): void => void git(repo, 'remote', 'remove', 'origin');

  it('the item\u2019s branch goes into the PM\u2019s, in the PM\u2019s worktree; nothing else moves', async () => {
    noRemote();
    await worked();
    const before = { main: tip('main'), item: tip('feature/rel-1'), board: JSON.stringify(w.records.get('rel')) };
    const text = await said();
    expect(text).toContain(`"feature/rel-1" of item rel-1, at commit ${before.item.slice(0, 12)}, is merged into "release"`);
    expect(text).toContain('The item has not ended: check the result, then end it with end_item');
    expect(read(pmFolder(), 'work-rel-1.txt')).toBe('work');
    expect(tip('release^2')).toBe(before.item);
    expect(git(repo, 'log', '--format=%s', '-1', 'release')).toBe("Merge branch 'feature/rel-1' into release");
    expect({ main: tip('main'), item: tip('feature/rel-1'), board: JSON.stringify(w.records.get('rel')) }).toEqual(before);
    // asked again, as after an answer that came too late: it is in, and nothing happens
    const at = stand();
    expect(await said()).toContain('There is nothing to merge: "release" has every commit of "feature/rel-1", at commit');
    expect(stand()).toEqual(at);
  }, 60_000);

  it('a file that git ignores in the PM\u2019s folder is in the way: it is named, and stays as it was', async () => {
    noRemote();
    fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), 'local.cfg\n');
    put(pmFolder(), 'local.cfg', 'mine');
    const folder = await worked();
    brings(folder, 'local.cfg', 'theirs');
    const at = stand();
    const text = await said();
    expect(text).toMatch(/^NOT: /);
    expect(text).toContain('\n- local.cfg\n');
    expect(text).toContain('git ignores them');
    expect(read(pmFolder(), 'local.cfg')).toBe('mine');
    expect(stand()).toEqual(at);
    fs.renameSync(path.join(pmFolder(), 'local.cfg'), path.join(base, 'kept.cfg'));
    expect(await said()).toContain('is merged into "release"');
    expect(read(pmFolder(), 'local.cfg')).toBe('theirs');
  }, 60_000);

  it('work that is not committed, the PM\u2019s or the item\u2019s, stops it and is named', async () => {
    noRemote();
    const folder = await worked();
    put(pmFolder(), 'release.txt', 'half done');
    expect(await said()).toMatch(/your own folder .* has changes that are not committed:\n- release\.txt\n/);
    expect(read(pmFolder(), 'release.txt')).toBe('half done');
    git(pmFolder(), 'checkout', '-q', '--', 'release.txt');
    put(folder, 'more.txt', 'not yet');
    expect(await said()).toMatch(/the worktree of item "rel-1" .* has work that is not committed:\n- more\.txt\n/);
    expect(tip('release')).toBe(stand().head);
    expect(git(repo, 'log', '--format=%s', '-1', 'release')).toBe('release.txt');
  }, 60_000);

  it('conflicts are taken back, and a merge that is under way there is left alone', async () => {
    noRemote();
    const folder = await worked();
    brings(folder, 'release.txt', 'theirs');
    brings(pmFolder(), 'release.txt', 'mine');
    const at = stand();
    const text = await said();
    expect(text).toContain('changed the same lines:\n- release.txt\n');
    expect(text).toContain('The merge was taken back');
    expect(stand()).toEqual(at);
    expect(await service.mergeInProgress(pmFolder())).toBe(false);
    expect(() => git(pmFolder(), 'merge', '-q', 'feature/rel-1')).toThrow();
    expect(await said()).toContain('a merge is under way in your own folder');
    expect(await service.mergeInProgress(pmFolder())).toBe(true);
  }, 60_000);

  it('with a remote and a policy of pull requests it does not merge; with "leave the branch" it does, and pushes nothing', async () => {
    await worked();
    const at = stand();
    const no = await said();
    expect(no).toContain('has a remote, and the merge policy of this job is a pull request');
    expect(no).toContain('call merge_item again with "user_asked" set to true');
    // only a plain yes is one
    expect(await said('rel', 'rel-1', { user_asked: 'true' })).toBe(no);
    expect(stand()).toEqual(at);
    w.settings = { ...w.settings, mergePolicy: 'leave-branch' };
    const remote = git(repo, 'ls-remote', 'origin');
    expect(await said()).toContain('is merged into "release"');
    expect(git(repo, 'ls-remote', 'origin')).toBe(remote);
  }, 60_000);

  it('with a remote and a policy of pull requests it merges when the user asked for it, and pushes nothing', async () => {
    await worked();
    const remote = git(repo, 'ls-remote', 'origin');
    expect(await said('rel', 'rel-1', { user_asked: true })).toContain('is merged into "release"');
    expect(read(pmFolder(), 'work-rel-1.txt')).toBe('work');
    expect(git(repo, 'ls-remote', 'origin')).toBe(remote);
  }, 60_000);

  it('a PM in the main folder merges there, as long as that is on the project\u2019s branch', async () => {
    noRemote();
    await worked('main');
    git(repo, 'checkout', '-q', '-b', 'aside');
    const at = stand('main');
    expect(await said('main')).toContain('belongs on the branch "main", and your folder');
    expect(stand('main')).toEqual(at);
    git(repo, 'checkout', '-q', 'main');
    expect(await said('main')).toContain('is merged into "main"');
    expect(read(repo, 'work-main-1.txt')).toBe('work');
  }, 60_000);

  it('never into another branch than the one the item belongs on, whatever the PM\u2019s folder is on now', async () => {
    noRemote();
    await worked();
    for (const go of [['-b', 'hotfix'], ['--detach']]) {
      git(pmFolder(), 'checkout', '-q', ...go);
      const at = stand();
      expect(await said()).toContain('belongs on the branch "release", and your folder');
      expect(stand()).toEqual(at);
    }
    // also when somebody else's folder is on it
    git(repo, 'checkout', '-q', 'release');
    expect(await said()).toContain('belongs on the branch "release", and your folder');
    git(repo, 'checkout', '-q', 'main');
    git(repo, 'branch', '-m', 'release', 'other');
    expect(await said()).toContain('"release", and that one is not there any more');
  }, 60_000);

  it('the worktree is gone: its branch is merged; with that gone too, or never made, it says so', async () => {
    noRemote();
    const [one, two] = [await worked(), await worked('rel', 'w2', 2)];
    for (const id of ['rel-1', 'rel-2']) keep('rel', id, (of) => of.map((s) => ({ ...s, branch: `feature/${id}` })));
    git(repo, 'worktree', 'remove', '--force', one);
    // the user looks at it in the main folder, and has something open there
    git(repo, 'checkout', '-q', 'feature/rel-1');
    put(repo, 'open.txt', 'mine');
    expect(await said()).toContain('has work that is not committed:\n- open.txt\n');
    fs.rmSync(path.join(repo, 'open.txt'));
    expect(await said()).toContain('is merged into "release"');
    // deleted by hand, so git still lists it
    fs.rmSync(two, { recursive: true, force: true });
    expect(await said('rel', 'rel-2')).toMatch(/"feature\/rel-2" of item rel-2, at commit \w{12}, is merged into "release"/);
    git(repo, 'worktree', 'prune');
    git(repo, 'branch', '-D', 'feature/rel-2');
    expect(await said('rel', 'rel-2')).toContain('is not there any more, and neither is a branch of it');
    expect(await said('dev')).toContain('item "dev-1" has no branch');
  }, 60_000);

  it('a worktree that is on another branch by now: neither is merged, and both are named', async () => {
    noRemote();
    const folder = await worked();
    keep('rel', 'rel-1', (of) => of.map((s) => ({ ...s, branch: 'feature/rel-1' })));
    git(folder, 'checkout', '-q', '-b', 'colleague/unfinished', 'main');
    brings(folder, 'unfinished.txt', 'x');
    const at = stand();
    const both = /the branch of item "rel-1" is "feature\/rel-1", and its worktree .* is on "colleague\/unfinished" now/;
    expect(await said()).toMatch(both);
    // also when the item's own branch is deleted: the other one is still not it
    git(repo, 'branch', '-m', 'feature/rel-1', 'put/aside');
    expect(await said()).toMatch(both);
    git(repo, 'branch', '-m', 'put/aside', 'feature/rel-1');
    // the same folder, used again for a new worktree
    git(repo, 'worktree', 'remove', '--force', folder);
    git(repo, 'worktree', 'add', '-q', folder, 'colleague/unfinished');
    expect(await said()).toMatch(both);
    expect(stand()).toEqual(at);
  }, 60_000);

  it('a branch that was renamed in its worktree, twice too, is still the item\u2019s', async () => {
    noRemote();
    const folder = await worked();
    keep('rel', 'rel-1', (of) => of.map((s) => ({ ...s, branch: 'feature/rel-1' })));
    git(folder, 'branch', '-m', 'between');
    git(folder, 'branch', '-m', 'feature/better-name');
    expect(await said()).toMatch(/"feature\/better-name" of item rel-1, at commit \w{12}, is merged into "release"/);
    expect(read(pmFolder(), 'work-rel-1.txt')).toBe('work');
  }, 60_000);

  it('hooks of the repository are not run, and the answer names them', async () => {
    noRemote();
    await worked();
    const hooks = path.join(pmFolder(), '..', 'hooks');
    fs.mkdirSync(hooks);
    // (a relative path counts from the folder it is merged in)
    git(repo, 'config', 'core.hooksPath', '../hooks');
    for (const h of ['commit-msg', 'pre-merge-commit', 'pre-push']) fs.writeFileSync(path.join(hooks, h), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    expect(await said()).toContain('"git merge" runs and this merge did not: pre-merge-commit, commit-msg.');
    await worked('rel', 'w2', 2);
    git(repo, 'config', 'core.hooksPath', '../none');
    expect(await said('rel', 'rel-2')).not.toContain('hook');
    // where git looks when nothing is set (a computer can have a setting of its own, which goes first)
    git(repo, 'config', 'core.hooksPath', path.join(repo, '.git', 'hooks'));
    fs.mkdirSync(path.join(repo, '.git', 'hooks'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.git', 'hooks', 'commit-msg'), '#!/bin/sh\n', { mode: 0o755 });
    expect(await service.mergeHooks(pmFolder())).toEqual(['commit-msg']);
  }, 60_000);

  it('a commit git cannot sign is no conflict: git\u2019s own reason, and the folder is put back', async () => {
    noRemote();
    await worked();
    git(repo, 'config', 'commit.gpgsign', 'true');
    git(repo, 'config', 'gpg.program', 'no-such-gpg');
    const at = stand();
    const text = await said();
    expect(text).toContain('gpg failed to sign');
    expect(text).not.toContain('conflict');
    expect(stand()).toEqual(at);
    expect(await service.mergeInProgress(pmFolder())).toBe(false);
  }, 60_000);

  it('a file in the PM\u2019s worktree that git was told not to look at is not to be committed: the user deals with it', async () => {
    noRemote();
    brings(await worked(), 'release.txt', 'theirs');
    git(pmFolder(), 'update-index', '--assume-unchanged', 'release.txt');
    put(pmFolder(), 'release.txt', 'mine');
    const text = await said();
    expect(text).toContain('that git was told not to look at:\n- release.txt\n');
    expect(text).not.toContain('Commit them');
    expect(read(pmFolder(), 'release.txt')).toBe('mine');
    // one that the merge does not change is not in its way, and stays
    await worked('rel', 'w2', 2);
    expect(await said('rel', 'rel-2')).toContain('is merged into "release"');
    expect(read(pmFolder(), 'release.txt')).toBe('mine');
  }, 60_000);

  it('a cancelled item is merged only when the user asked for it; one that is done is not to be ended again', async () => {
    noRemote();
    await worked();
    await worked('rel', 'w2', 2);
    for (const n of ['w1', 'w2']) w.starts.report(`s-${n}`, 'done', 'ok');
    expect(w.pm.endItem('s-rel', { item: 'rel-1', ending: 'cancelled', reason: 'not wanted' }).ok).toBe(true);
    expect(w.pm.endItem('s-rel', { item: 'rel-2', ending: 'done' }).ok).toBe(true);
    const at = stand();
    const no = await said();
    expect(no).toContain('item "rel-1" has ended as cancelled, so its work is not merged');
    expect(no).toContain('"user_asked" set to true');
    expect(stand()).toEqual(at);
    for (const [text, how] of [
      [await said('rel', 'rel-1', { user_asked: true }), 'cancelled'],
      [await said('rel', 'rel-2'), 'done'],
      [await said('rel', 'rel-2'), 'done'],
    ]) {
      expect(text).toContain(`The item has ended already (${how})`);
      expect(text).not.toContain('end_item');
    }
    expect(read(pmFolder(), 'work-rel-1.txt') + read(pmFolder(), 'work-rel-2.txt')).toBe('workwork');
  }, 60_000);

  it('a worktree on no branch, and an item that was done in the PM\u2019s own folder or the main one', async () => {
    noRemote();
    git(await worked(), 'checkout', '-q', '--detach');
    expect(await said()).toContain('is on no branch');
    for (const [folder, says] of [[pmFolder('dev'), 'in your own folder'], [repo, 'in the project\u2019s main folder']] as const) {
      keep('dev', 'dev-1', () => [{ cardId: 'x', name: 'x', at: '2026-01-01T00:00:00.000Z', purpose: 'work', folder }]);
      expect((await said('dev')).replace("'", '\u2019')).toContain(says);
    }
  }, 60_000);

  it('paused, stopped or with the item ended, it merges all the same: nothing is started', async () => {
    noRemote();
    await worked();
    await worked('rel', 'w2', 2);
    w.starts.report('s-w1', 'done', 'ok');
    w.starts.report('s-w2', 'done', 'ok');
    for (const [say, item] of [['pause', 'rel-1'], ['stop', 'rel-2']] as const) {
      expect((await w.pm.controlProject('p', say)).ok).toBe(true);
      expect(reason(await start('rel', { item, branch: undefined, folder: w.cards.get('w1') }))).toMatch(/PAUSED|STOPPED/);
      if (item === 'rel-2') expect(w.pm.endItem('s-rel', { item, ending: 'done' }).ok).toBe(true);
      expect(await said('rel', item)).toContain('is merged into "release"');
    }
  }, 60_000);

  it('is for a PM and its own items only', async () => {
    noRemote();
    await worked();
    expect(await said('dev', 'rel-1')).toContain('rel-1');
    expect(await said('w1', 'rel-1')).toContain('this session is not a PM');
    expect(await service.countNotOn(repo, 'feature/rel-1', 'develop')).toBeGreaterThan(0);
    expect(git(repo, 'log', '--format=%s', '-1', 'release')).toBe('release.txt');
  }, 60_000);

  it('a PM is told to merge with it where items are merged on this computer, on a branch of its own and in the main folder', async () => {
    expect(w.pm.standingFor('rel')).toContain('merge an item into "release" with merge_item');
    const line = 'only with merge_item, never with "git merge"';
    const board = (pm: string): string => {
      const r = w.pm.readJob(`s-${pm}`, {});
      return r.ok ? r.value.text : '';
    };
    // with a remote and pull requests nothing is new
    expect(board('rel')).toContain('Merge policy: open a pull request');
    for (const pm of ['rel', 'main']) expect(board(pm)).not.toContain(line);
    w.settings = { ...w.settings, mergePolicy: 'leave-branch' };
    expect(board('rel')).toContain(line);
    w.settings = { ...w.settings, mergePolicy: 'open-pr' };
    noRemote();
    for (const pm of ['rel', 'main']) expect(board(pm)).toContain(line);
    const more = await w.pm.startJob('s-rel', { words: 'More' });
    expect(more.ok && more.value.text).toContain(line);
  });
});
