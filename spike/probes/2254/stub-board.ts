// A stand-in for the Session Bus with a PM's job tools. The WORDS are the app's
// own (tool schemas, playbook, board read-back, refusals: imported, not copied)
// and so is the record; only `start_session` starts nothing.
//
//   node stub-board.cjs <state folder>      (bundled by probe-standing-pm.mjs)
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { TOOLS, renderAdded, renderEnded, renderItem } from '../../../src/main/bus/bus-tools';
import { addItems, endItem, itemIn, linkSession, newJob, updateItem } from '../../../src/main/pm/job-record';
import { EMPTY_BOARD, describeBoard, jobOnBoard } from '../../../src/main/pm/prompts';
import { BUILT_IN_PLAYBOOK } from '../../../src/main/pm/built-in-texts';
import { currentJobs, nextJobNo, openJobs, pmDefaults, withJobs, type Job, type PmRecord } from '../../../src/shared/pm';

const dir = process.argv[2];
const file = path.join(dir, 'board.json');
const now = (): string => new Date().toISOString();
const settings = { ...pmDefaults(), atOnce: 2 };
const read = (): PmRecord => (fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as PmRecord) : { cardId: 'pm', past: [] });
const put = (jobs: Job[]): void => fs.writeFileSync(file, JSON.stringify(withJobs(read(), jobs), null, 1));
const swap = (job: Job): void => put(currentJobs(read()).map((j) => (j.id === job.id ? job : j)));
const stateOf = (card: string): string => (fs.existsSync(path.join(dir, `reported-${card}`)) ? 'done' : 'working');

function call(name: string, args: Record<string, unknown>): string {
  const r = read();
  const open = openJobs(r);
  const withItem = (id: unknown): Job | undefined => open.find((j) => itemIn(j, id));
  switch (name) {
    case 'start_job': {
      const job = newJob({
        no: nextJobNo(r), text: String(args.words), ...(args.instruction ? { instruction: String(args.instruction) } : {}),
        folder: process.cwd(), template: settings.stageTemplates[0], atOnce: 2, overrides: {}, startedAt: now(),
      });
      put([...currentJobs(r), job]);
      return jobOnBoard(job, open, settings, 2);
    }
    case 'update_job': {
      const job = open.find((j) => j.no === Number(args.job));
      if (!job) return `there is no job ${String(args.job)} on the board`;
      swap({ ...job, instruction: String(args.instruction) });
      return `Job ${job.no} now says: ${String(args.instruction)}`;
    }
    case 'add_items': {
      const job = args.job === undefined && open.length === 1 ? open[0] : open.find((j) => j.no === Number(args.job));
      if (!job) return `No items were added: say which job. Open: ${open.map((j) => j.no).join(', ') || 'none'}`;
      const v = addItems(job, args.items, now());
      if (!v.ok) return `No items were added: ${v.reason}`;
      swap(v.job);
      return renderAdded({ items: v.items, total: v.job.items.length });
    }
    case 'update_item': case 'end_item': {
      const job = withItem(args.item);
      if (!job) return `there is no item ${String(args.item)} on the board`;
      const v = name === 'end_item' ? endItem(job, args.item, args.ending, args.reason, now()) : updateItem(job, args.item, args, now());
      if (!v.ok) return v.reason;
      swap(v.job);
      return name === 'end_item' ? renderEnded({ item: v.item, open: v.job.items.filter((i) => !i.ending).length, finished: v.job.state === 'finished' }) : renderItem(v.item);
    }
    case 'read_job': {
      const jobs = currentJobs(r);
      return jobs.length === 0 ? `${EMPTY_BOARD}${args.playbook ? `\n\n${BUILT_IN_PLAYBOOK}` : ''}` : describeBoard({ jobs, settings, atOnce: 2, stateOf, ...(args.playbook ? { playbook: BUILT_IN_PLAYBOOK } : {}) });
    }
    case 'start_session': {
      const running = open.flatMap((j) => j.items).filter((i) => !i.ending).flatMap((i) => i.sessions).filter((s) => stateOf(s.cardId) === 'working').length;
      if (running >= 2) return `No session was started: you have ${running} worker sessions running, and this project may have 2 at once. Wait until one has reported, then start this one. The user can change the number`;
      const job = withItem(args.item);
      const item = job && itemIn(job, args.item);
      if (!job || !item) return 'No session was started: say which item this worker session is for. Add the item with add_items first if it is not on the board yet';
      const purpose = args.purpose === 'review' ? 'review' : 'work';
      const v = linkSession(job, item.id, { cardId: `${item.id}-${purpose}-${item.sessions.length + 1}`, name: String(args.name ?? item.id), at: now(), purpose });
      if (!v.ok) return v.reason;
      swap(v.job);
      return `Started "${String(args.name ?? item.id)}". It is the worker session for item ${item.id}. ${running + 1} of your 2 worker sessions at once are in use. It will report to you once when it is finished. Do not poll it: when you have nothing else to do, end your turn.`;
    }
  }
  return `unknown tool ${name}`;
}

const NAMES = ['start_job', 'update_job', 'add_items', 'update_item', 'end_item', 'read_job', 'start_session'];
const out = (id: unknown, result: unknown): boolean => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
readline.createInterface({ input: process.stdin }).on('line', (l) => {
  if (!l.trim()) return;
  const m = JSON.parse(l) as { id?: number; method: string; params: { protocolVersion?: string; name: string; arguments?: Record<string, unknown> } };
  if (m.id === undefined) return;
  if (m.method === 'initialize') out(m.id, { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'switchboard', version: '0' } });
  else if (m.method === 'tools/list') out(m.id, { tools: TOOLS.filter((t) => NAMES.includes(t.name)) });
  else if (m.method === 'tools/call') {
    const text = call(m.params.name, m.params.arguments ?? {});
    fs.appendFileSync(path.join(dir, 'calls.log'), `${m.params.name} ${JSON.stringify(m.params.arguments)}\n  => ${text.split('\n')[0]}\n`);
    out(m.id, { content: [{ type: 'text', text }] });
  } else out(m.id, {});
});
