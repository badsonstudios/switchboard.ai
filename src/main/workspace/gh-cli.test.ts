// The gh wrapper (#1638) with a stand-in runner: what it asks gh, and how it
// reads the answers. Nothing here runs the real `gh`.
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  createPr,
  FAKE_GH_ENV,
  fakeGhOf,
  ghSaid,
  labelPr,
  prsForBranch,
  prsForRepo,
  REPO_PR_LIMIT,
  type GhRun,
  type GhRunner,
} from './gh-cli';
import { tempDir } from '../../test-temp-dirs';

function runner(answer: (args: string[]) => GhRun): { gh: GhRunner; calls: string[][] } {
  const calls: string[][] = [];
  return {
    calls,
    gh: async (args) => {
      calls.push(args);
      return answer(args);
    },
  };
}

describe('prsForBranch', () => {
  it('asks for every state of the branch and keeps only well-formed https PRs, newest first', async () => {
    const { gh, calls } = runner(() => ({
      ok: true,
      err: '',
      out: JSON.stringify([
        { number: 2, url: 'https://github.com/o/r/pull/2', state: 'MERGED', isDraft: false },
        { number: 5, url: 'https://github.com/o/r/pull/5', state: 'OPEN', isDraft: true },
        { number: 6, url: 'javascript:alert(1)', state: 'OPEN' },
        { number: 'x', url: 'https://github.com/o/r/pull/9', state: 'OPEN' },
      ]),
    }));
    const r = await prsForBranch(gh, '/repo', 'feat/x');
    expect(calls[0]).toEqual(['pr', 'list', '--head=feat/x', '--state', 'all', '--limit', '20', '--json', 'number,url,state,isDraft,headRefOid,baseRefName']);
    expect(r).toEqual({
      prs: [
        { number: 5, url: 'https://github.com/o/r/pull/5', state: 'OPEN', draft: true },
        { number: 2, url: 'https://github.com/o/r/pull/2', state: 'MERGED', draft: false },
      ],
    });
  });

  it('passes on why gh could not answer', async () => {
    const { gh } = runner(() => ({ ok: false, out: '', err: 'error connecting to api.github.com\n', failure: 'failed' }));
    expect(await prsForBranch(gh, '/repo', 'b')).toEqual({ failure: 'failed', detail: 'error connecting to api.github.com' });
    const bad = runner(() => ({ ok: true, out: 'not json', err: '' }));
    expect(await prsForBranch(bad.gh, '/repo', 'b')).toMatchObject({ failure: 'failed' });
  });
});

describe('createPr', () => {
  it('falls back to the URL gh printed when the read-back cannot find it', async () => {
    const { gh } = runner((args) =>
      args[1] === 'create'
        ? { ok: true, out: 'Creating pull request…\nhttps://github.com/o/r/pull/12\n', err: '' }
        : { ok: false, out: '', err: 'rate limited', failure: 'failed' }
    );
    const r = await createPr(gh, '/repo', { branch: 'b', base: 'main', title: 't', body: '', draft: false });
    expect(r).toEqual({ pr: { number: 12, url: 'https://github.com/o/r/pull/12', state: 'OPEN', draft: false } });
  });

  it('says why gh refused', async () => {
    const { gh } = runner(() => ({ ok: false, out: '', err: 'a pull request for branch "b" into branch "main" already exists', failure: 'failed' }));
    const r = await createPr(gh, '/repo', { branch: 'b', base: 'main', title: 't', body: '', draft: false });
    expect(r).toMatchObject({ failure: 'failed' });
    expect('detail' in r ? r.detail : '').toContain('already exists');
  });
});

describe('ghSaid', () => {
  it('is the last non-empty line, bounded', () => {
    expect(ghSaid({ ok: false, out: '', err: 'one\n\ntwo  \n' })).toBe('two');
    expect(ghSaid({ ok: false, out: '', err: 'x'.repeat(1000) })).toHaveLength(300);
  });
});

describe('prsForRepo (issue 1667)', () => {
  const row = (number: number, headRefName: string, state: string, extra: Record<string, unknown> = {}) => ({
    number,
    url: `https://github.com/o/r/pull/${number}`,
    state,
    isDraft: false,
    headRefName,
    isCrossRepository: false,
    ...extra,
  });

  it('asks ONE read-only list for the whole repo, on the budget it is given', async () => {
    const seen: Array<{ args: string[]; budgetMs?: number }> = [];
    const gh: GhRunner = async (args, _cwd, opts) => {
      seen.push({ args, ...(opts?.budgetMs !== undefined ? { budgetMs: opts.budgetMs } : {}) });
      return { ok: true, out: '[]', err: '' };
    };
    await prsForRepo(gh, '/repo', 4_000);
    expect(seen).toEqual([
      {
        args: [
          'pr',
          'list',
          '--state',
          'all',
          '--limit',
          String(REPO_PR_LIMIT),
          '--json',
          'number,url,state,isDraft,headRefOid,baseRefName,headRefName,isCrossRepository',
        ],
        budgetMs: 4_000,
      },
    ]);
  });

  it('keys PRs by head branch, newest first, and drops forks and anything not a GitHub PR page', async () => {
    const { gh } = runner(() => ({
      ok: true,
      err: '',
      out: JSON.stringify([
        row(3, 'feat/a', 'MERGED'),
        row(9, 'feat/a', 'OPEN'),
        row(4, 'feat/b', 'CLOSED'),
        row(5, 'patch-1', 'OPEN', { isCrossRepository: true }),
        row(10, 'feat/b', 'OPEN', { isCrossRepository: true }),
        row(6, 'feat/c', 'OPEN', { url: 'https://evil.example/o/r/pull/6' }),
        row(7, 'feat/d', 'OPEN', { url: 'https://github.com/o/r/pull/7?x=1' }),
        row(8, '', 'OPEN'),
      ]),
    }));
    const r = await prsForRepo(gh, '/repo', 1_000);
    expect('byBranch' in r).toBe(true);
    if (!('byBranch' in r)) return;
    expect([...r.byBranch.keys()].sort()).toEqual(['feat/a', 'feat/b']);
    expect(r.byBranch.get('feat/a')!.map((p) => p.number)).toEqual([9, 3]);
    // a fork's branch is named, so the card says nothing rather than "no PR"
    expect([...r.forked].sort()).toEqual(['feat/b', 'patch-1']);
    expect(r.byBranch.get('feat/b')!.map((p) => p.number)).toEqual([4]);
    expect(r.full).toBe(false);
  });

  it('says when the list hit its limit, so a missing branch is not taken for "no PR"', async () => {
    const many = Array.from({ length: REPO_PR_LIMIT }, (_, i) => row(i + 1, `b${i}`, 'MERGED'));
    const { gh } = runner(() => ({ ok: true, err: '', out: JSON.stringify(many) }));
    const r = await prsForRepo(gh, '/repo', 1_000);
    expect('full' in r && r.full).toBe(true);
  });

  it('passes gh failures on as answers, and refuses an answer that is not a list', async () => {
    const missing = runner(() => ({ ok: false, out: '', err: '', failure: 'missing' }));
    expect(await prsForRepo(missing.gh, '/repo', 1_000)).toMatchObject({ failure: 'missing' });
    const auth = runner(() => ({ ok: false, out: '', err: 'To get started with GitHub CLI, please run:  gh auth login', failure: 'auth' }));
    expect(await prsForRepo(auth.gh, '/repo', 1_000)).toMatchObject({ failure: 'auth' });
    const notList = runner(() => ({ ok: true, out: '{"a":1}', err: '' }));
    expect(await prsForRepo(notList.gh, '/repo', 1_000)).toMatchObject({ failure: 'failed' });
    const notJson = runner(() => ({ ok: true, out: 'nope', err: '' }));
    expect(await prsForRepo(notJson.gh, '/repo', 1_000)).toMatchObject({ failure: 'failed' });
  });
});

describe('labelPr (issue 1667)', () => {
  const tip = 'a'.repeat(40);
  const p = (number: number, state: 'OPEN' | 'CLOSED' | 'MERGED', headSha = tip) => ({
    number,
    url: `https://github.com/o/r/pull/${number}`,
    state,
    draft: false,
    headSha,
  });
  it('speaks for an open PR first, else the newest at the tip, else none', () => {
    expect(labelPr([p(9, 'MERGED'), p(4, 'OPEN', 'b'.repeat(40))], tip)?.number).toBe(4);
    expect(labelPr([p(9, 'CLOSED'), p(4, 'MERGED')], tip)?.number).toBe(9);
    expect(labelPr([], tip)).toBeNull();
  });
  it('says nothing (undefined) for a merged PR whose head is not the branch tip: a reused name', () => {
    expect(labelPr([p(9, 'MERGED', 'b'.repeat(40))], tip)).toBeUndefined();
    expect(labelPr([p(9, 'MERGED')], null)).toBeUndefined();
  });
});

describe('fakeGhOf, the e2e seam (issue 1667)', () => {
  const file = path.join(tempDir('sb-fakegh-'), 'prs.json');
  fs.writeFileSync(
    file,
    JSON.stringify([
      { number: 1, url: 'https://github.com/o/r/pull/1', state: 'OPEN', isDraft: false, headRefName: 'a' },
      { number: 2, url: 'https://github.com/o/r/pull/2', state: 'MERGED', isDraft: false, headRefName: 'b' },
    ])
  );

  it('is off unless asked for, and always off in a packaged build', () => {
    expect(fakeGhOf({}, false)).toBeNull();
    expect(fakeGhOf({ [FAKE_GH_ENV]: file }, true)).toBeNull();
    expect(fakeGhOf({ [FAKE_GH_ENV]: file }, false)).not.toBeNull();
  });

  it('answers pr list from the file, filtered by --head, and refuses everything else', async () => {
    const gh = fakeGhOf({ [FAKE_GH_ENV]: file }, false)!;
    const all = await gh(['pr', 'list', '--state', 'all'], '/repo');
    expect(JSON.parse(all.out)).toHaveLength(2);
    const one = await prsForBranch(gh, '/repo', 'b');
    expect('prs' in one && one.prs.map((p) => p.number)).toEqual([2]);
    expect(await gh(['pr', 'create', '--title=x'], '/repo')).toMatchObject({ ok: false });
    const gone = fakeGhOf({ [FAKE_GH_ENV]: `${file}.missing` }, false)!;
    expect(await gone(['pr', 'list'], '/repo')).toMatchObject({ ok: false, failure: 'missing' });
  });
});
