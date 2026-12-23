// The readable Markdown copy of a job record (issue 2143, ADR 0001).
//
// OUTPUT ONLY. Nothing in the app reads one of these files back, and each one
// says so at the top: the record in the workspace file is the truth.
//
// One file per job, rewritten whole on every change. Writes for one file never
// overlap and never queue up: a change that arrives while a write is running
// makes it run once more, with the newest text.
import fs from 'fs';
import path from 'path';
import { errorText } from '../../shared/error-text';
import { workerOf, type Job, type JobItem } from '../../shared/pm';
import type { Logger } from '../log/logger';

/** The folder inside a repository, for a project that opted in. */
export const REPO_COPY_DIR = '.switchboard';

/** An address inside a table cell and a Markdown link: what would end either is written as its code. */
const address = (s: string): string =>
  s.replace(/[()|<>]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** Table text: a pipe would end the cell, and a leading '<' would start HTML. */
const cell = (s: string): string => s.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/</g, '&lt;');

function standing(i: JobItem): string {
  if (i.ending) {
    const name = i.ending.kind[0].toUpperCase() + i.ending.kind.slice(1);
    return `${name}${i.ending.reason ? `: ${i.ending.reason}` : ''}`;
  }
  return i.needsYou ? `${i.stage}. Needs you: ${i.needsYou.reason}` : i.stage;
}

export function renderJob(job: Job, pmName: string): string {
  const ended = job.items.filter((i) => i.ending).length;
  const rows = job.items.map((i) => {
    const title = i.link ? `[${cell(i.title).replace(/[[\]]/g, '\\$&')}](${address(i.link)})` : cell(i.title);
    return `| ${cell(i.id)} | ${title} | ${cell(standing(i))} | ${cell(workerOf(i)?.name ?? '')} | ${i.pr ? `<${address(i.pr)}>` : ''} |`;
  });
  const trail = job.items
    .filter((i) => i.history.length > 1)
    .map((i) => `- ${cell(i.id)}: ${i.history.map((h) => `${cell(h.stage)} (${h.at})`).join(' > ')}`);
  return (
    `# Job: ${cell(job.text.trim().split('\n')[0].slice(0, 200))}\n\n` +
    '> Written by Switchboard. This is a copy to read: edits made here are overwritten and never read back.\n\n' +
    `- PM session: ${cell(pmName)}\n` +
    `- Project: ${cell(job.project?.name ?? job.folder)}\n` +
    `- State: ${job.state}, ${ended} of ${job.items.length} items ended\n` +
    `- Started: ${job.startedAt}\n${job.finishedAt ? `- Finished: ${job.finishedAt}\n` : ''}` +
    `- Stages: ${job.template.stages.map(cell).join(' > ')}\n\n` +
    (rows.length > 0
      ? `| Item | Title | Stage | Worker session | PR |\n|---|---|---|---|---|\n${rows.join('\n')}\n`
      : 'No items yet.\n') +
    (trail.length > 0 ? `\n## Stage history\n\n${trail.join('\n')}\n` : '') +
    `\n## The job as it was given\n\n${job.text
      .trim()
      .split('\n')
      .map((l) => `> ${l}`)
      .join('\n')}\n`
  );
}

export class JobCopies {
  /** file -> the text still to be written, while a write for it runs */
  private readonly waiting = new Map<string, string>();
  private readonly running = new Map<string, Promise<void>>();

  constructor(
    /** the app's own folder for them */
    private readonly dir: string,
    private readonly log: Logger
  ) {}

  /** Where this job's copy goes. */
  fileFor(job: Job): string {
    const name = `job-${job.startedAt.slice(0, 10)}-${job.id.slice(0, 8)}.md`;
    return job.copyInRepo ? path.join(job.folder, REPO_COPY_DIR, name) : path.join(this.dir, name);
  }

  /** Write it in the background. Never throws, and never holds a tool call up. */
  write(job: Job, pmName: string): void {
    const file = this.fileFor(job);
    this.waiting.set(file, renderJob(job, pmName));
    if (this.running.has(file)) return;
    this.running.set(file, this.drain(file));
  }

  /** Every write under way has landed (a test's way to look). */
  async settled(): Promise<void> {
    while (this.running.size > 0) await Promise.all(this.running.values());
  }

  private async drain(file: string): Promise<void> {
    for (let text = this.waiting.get(file); text !== undefined; text = this.waiting.get(file)) {
      this.waiting.delete(file);
      try {
        const dir = path.dirname(file);
        await fs.promises.mkdir(dir, { recursive: true });
        // a repository can hold a link where this folder would be: never write through one
        if ((await fs.promises.lstat(dir)).isSymbolicLink()) throw new Error('the folder is a link to somewhere else');
        await fs.promises.writeFile(`${file}.tmp`, text, 'utf8');
        await fs.promises.rename(`${file}.tmp`, file);
      } catch (err) {
        this.log.warn('the readable copy of a job could not be written; the record itself is safe', {
          file,
          error: errorText(err),
        });
      }
    }
    // in the same breath as the last look at `waiting`, so no text can arrive between them and be missed
    this.running.delete(file);
  }
}
