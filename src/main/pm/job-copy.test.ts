import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { tempDir } from '../../test-temp-dirs';
import type { Job } from '../../shared/pm';
import type { Logger } from '../log/logger';
import { hasCiConfig } from './ci-config';
import { JobCopies, renderJob } from './job-copy';
import { addItems, endItem, linkSession, moveStage, newJob } from './job-record';

const AT = '2026-12-22T10:00:00.000Z';
const warnings: string[] = [];
const log = { debug: () => {}, info: () => {}, warn: (m: string) => void warnings.push(m), error: () => {} } as unknown as Logger;

function job(over: object = {}): Job {
  let v = addItems(
    newJob({
      text: 'Do it | all\n\nand carefully',
      folder: tempDir('sb-repo-'),
      template: { id: 'code', name: 'Code', stages: ['Queued', 'Working', 'Done'] },
      atOnce: 5,
      overrides: {},
      startedAt: AT,
      ...over,
    }),
    [{ id: '12', title: 'Pipes | and <b> [x]', link: 'https://x.test/12)(a|b' }, { id: '13', title: 'Next' }],
    AT
  ) as { ok: true; job: Job };
  v = linkSession(v.job, '12', { cardId: 'c', name: 'T-12', at: AT, purpose: 'work' }) as typeof v;
  return (endItem(v.job, '13', 'failed', 'gave up', AT) as typeof v).job;
}

describe('the readable copy', () => {
  it('says that it is a copy, and shows every item in one table', () => {
    const out = renderJob(job(), 'Runner');
    expect(out).toContain('edits made here are overwritten and never read back');
    expect(out).toContain('- PM: Runner');
    expect(out).toContain('1 of 2 items ended');
    expect(out).toContain('| 13 | Next | Failed: gave up |  |  |');
    // text of the user's cannot break the table or start HTML
    const row = out.split('\n').find((l) => l.startsWith('| 12 |'))!;
    expect(row).toContain('Pipes \\| and &lt;b> \\[x\\]');
    expect(row).toContain('(https://x.test/12%29%28a%7Cb)');
    expect(row).toContain('| T-12 |');
    expect(out).toContain('- 12: Queued (2026-12-22T10:00:00.000Z) > Working');
    expect(out).toContain('> Do it | all\n> \n> and carefully');
  });

  // the words of the board (issue 2341), over what 0.9.1 saved too
  it('says of what is the user’s move that it waits for them, or is stuck, and why', () => {
    const line = (reason: string): string => {
      const j = job();
      j.items.find((i) => i.id === '12')!.needsYou = { reason, at: AT };
      return renderJob(j, 'Runner').split('\n').find((l) => l.startsWith('| 12 |'))!;
    };
    expect(line('Merge it')).toContain('Working. Waiting for you: Merge it');
    expect(line('The folder it needs is gone: /wt/12. Nothing was started for it.')).toContain('Working. Stuck: The folder it needs is gone: /wt/12');
    expect(line('Merge it') + line('The folder it needs is gone: /x.')).not.toMatch(/needs you/i);
  });

  it('goes to the app’s own folder, and nothing into the repository', async () => {
    const dir = path.join(tempDir('sb-pm-'), 'jobs');
    const copies = new JobCopies(dir, log);
    const out = job();
    copies.write(out, 'Runner');
    await copies.settled();
    expect(copies.fileFor(out)).toBe(path.join(dir, `job-2026-12-22-${out.id.slice(0, 8)}.md`));
    expect(fs.readdirSync(out.folder)).toEqual([]);
    expect(fs.readFileSync(copies.fileFor(out), 'utf8')).toBe(renderJob(out, 'Runner'));
  });

  it('many changes at once end with the newest one on disk, and no leftovers', async () => {
    const dir = tempDir('sb-pm-');
    const copies = new JobCopies(dir, log);
    let j = job();
    for (const stage of ['Queued', 'Working', 'Queued', 'Working']) {
      j = (moveStage(j, '12', stage, AT) as { job: Job }).job;
      copies.write(j, 'Runner');
    }
    await copies.settled();
    expect(fs.readFileSync(copies.fileFor(j), 'utf8')).toBe(renderJob(j, 'Runner'));
    expect(fs.readdirSync(dir)).toHaveLength(1);
  });

  it('a disk that refuses is a log line', async () => {
    const file = path.join(tempDir('sb-pm-'), 'taken');
    fs.writeFileSync(file, '');
    warnings.length = 0;
    const copies = new JobCopies(path.join(file, 'jobs'), log);
    copies.write(job(), 'Runner');
    await copies.settled();
    expect(warnings).toHaveLength(1);
  });
});

describe('does the repository run CI?', () => {
  const repo = (file?: string): string => {
    const dir = tempDir('sb-ci-');
    if (file) {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), '');
    }
    return dir;
  };

  it('a service’s own file says so, whoever hosts it', async () => {
    for (const f of ['.github/workflows/ci.yml', '.gitlab-ci.yml', 'Jenkinsfile', '.circleci/config.yml', 'azure-pipelines.yml']) {
      expect(await hasCiConfig(repo(f)), f).toBe(true);
    }
  });

  it('no file, a stray one, or a folder that is gone is none', async () => {
    expect(await hasCiConfig(repo())).toBe(false);
    expect(await hasCiConfig(repo('.github/workflows/README.md'))).toBe(false);
    expect(await hasCiConfig(path.join(repo(), 'gone'))).toBe(false);
  });
});
