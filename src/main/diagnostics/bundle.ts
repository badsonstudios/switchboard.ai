// Build the diagnostic zip (#815).
//
// What goes in, and the one thing that deliberately does not:
//
// NOTHING IS COPIED INTO IT (issue 2378). The zip ends up on a public ticket,
// so every file is written again with its names, folders and addresses replaced
// (`report-files.ts`). A file that cannot be is LEFT OUT and the info file says
// so; there is no path here that adds the raw bytes.
//
//   • `switchboard.log` and its rotated siblings, and no other file that
//     happens to be in that directory.
//     Since #719 these carry a `cpu heartbeat` line every minute naming which
//     process was burning, which is the evidence this whole feature exists to
//     move off the machine.
//   • `workspace.json` — layout and policy state. It decided #813's suspect
//     list and it is a few KB.
//   • a generated `bundle-info.txt` — versions, OS, uptime, core count. The
//     things every bug report needs and nobody remembers to include.
//   • NOT the `sessions/` directory. Transcripts and scrollback are large, and
//     conversation content does not belong in a file that gets emailed or
//     dragged onto an issue — even for a single-user app today.
//
// FAIL-OPEN IS THE WHOLE POSTURE HERE. The active log is being appended to
// while we read it, the sink rotates underneath us, and a file can vanish
// mid-walk. Every one of those is skipped and RECORDED rather than thrown:
// a bundle that is missing the log is much better than no bundle, and a bundle
// silently missing it is much worse than either, because the reader assumes
// the evidence was collected.
import { errorText } from '../../shared/error-text';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { ZipFile } from 'yazl';
import type { BundleResult, SkippedEntry } from '../../shared/diagnostics';
import type { BuildIdentity } from '../../shared/build-identity';
import { AIS_FILE } from '../ai-catalog/ais-store';
import { CAPTURE_FILE } from './perf-capture';
import { summaryAsText, type PerfSummary } from '../../shared/perf';
import type { CensusFields } from './process-census';
import { programCount, publicBranch, ReportWords, type Snapshot } from './report-files';
import { machineNames, type MachineNames } from './stand-ins';

export interface BundleDeps {
  /** `app.getPath('logs')` */
  logsDir: string;
  /** `app.getPath('userData')` — where workspace.json lives */
  userDataDir: string;
  /** where the zip is written; usually userData, or a temp dir in tests */
  outDir: string;
  version: string;
  identity: BuildIdentity;
  /** app uptime in ms, for bundle-info */
  uptimeMs: number;
  now?: () => Date;
  /**
   * E21's responsiveness numbers (#927), written into the zip as its own text
   * file so the zip STANDS ALONE. The owner's stated use is moving it from the
   * laptop to the desktop for analysis, and a zip whose performance data is
   * only legible inside the app it came from does not survive that trip.
   */
  perf?: PerfSummary;
  /** the programs running on the computer, or why they could not be counted (issue 2448) */
  programs?: CensusFields;
  /** whose computer this is; injectable so a test does not depend on its machine */
  machine?: MachineNames;
}

/**
 * `switchboard-logs-v0.8.90-2026-09-18-1432.zip`.
 *
 * The version and the timestamp are both in the name because a bug report
 * arrives as a file, and "which build, and when" must be answerable from the
 * filename alone — before anyone opens it.
 */
export function bundleName(version: string, at: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  const stamp =
    `${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())}` +
    `-${p(at.getHours())}${p(at.getMinutes())}`;
  return `switchboard-logs-v${version}-${stamp}.zip`;
}

/** The generated `bundle-info.txt`. Plain text on purpose — it gets pasted. */
export function bundleInfo(
  deps: BundleDeps,
  at: Date,
  skipped: SkippedEntry[],
  captured = false,
  words: ReportWords | null = null
): string {
  const id = deps.identity;
  const lines = [
    `switchboard.ai diagnostic bundle`,
    `collected:     ${at.toISOString()}`,
    `version:       ${deps.version}`,
    `commit:        ${id.commit ?? 'unknown'}${id.dirty ? ' (dirty tree)' : ''}`,
    `branch:        ${publicBranch(id.branch)}`,
    `built:         ${id.builtAt ?? 'unknown'}`,
    `app uptime:    ${Math.round(deps.uptimeMs / 1000)}s`,
    `platform:      ${process.platform} ${os.release()}`,
    `arch:          ${process.arch}`,
    `logical cores: ${os.cpus().length}`,
    `total memory:  ${(os.totalmem() / 1024 ** 3).toFixed(1)} GB`,
    `electron:      ${process.versions.electron ?? 'n/a'}`,
    `chrome:        ${process.versions.chrome ?? 'n/a'}`,
    `node:          ${process.versions.node}`,
    `programs:      ${deps.programs && words ? words.programs(deps.programs) : programCount(deps.programs)}`,
  ];
  // Stated in the bundle itself, not only in the code: whoever opens this must
  // be able to tell "there was no log" from "we chose not to include it".
  lines.push('', 'transcripts are deliberately NOT included (conversation content)');
  lines.push(
    'names, titles, folders and addresses are replaced by stand-ins ("project 1", "folder 3");',
    'the same stand-in is the same thing in every file of this zip'
  );
  // #927. Three outcomes, and they are not interchangeable: the detailed tier
  // was never switched on, it was on and the file is here, or it should have
  // been here and could not be read. The last one is a bug; the first is the
  // default. A reader must not have to guess which they are looking at.
  lines.push(
    captured
      ? 'the detailed performance capture IS included (durations and action names only)'
      : 'no detailed performance capture — the switch in Settings has never been on'
  );
  if (skipped.length > 0) {
    lines.push('', 'files that could not be included:');
    for (const s of skipped) lines.push(`  - ${s.name}: ${s.reason}`);
  }
  return lines.join('\n') + '\n';
}

const OUR_LOG = /^switchboard\.log(?:\.\d+)?$/;

/** Our log files directly inside `dir`, or [] when it cannot be listed. */
function logsIn(dir: string, skipped: SkippedEntry[]): string[] {
  try {
    const names = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => e.name);
    // Counted, not named: what somebody else put there is theirs, its name too.
    const others = names.filter((n) => !OUR_LOG.test(n)).length;
    if (others > 0) skipped.push({ name: `other files in the logs folder (${others})`, reason: 'not written by switchboard' });
    return names.filter((n) => OUR_LOG.test(n));
  } catch (err) {
    // A missing logs dir is an ordinary first-boot state, not an error.
    skipped.push({ name: path.basename(dir), reason: `could not list: ${errorText(err)}` });
    return [];
  }
}

/**
 * Read a file into memory rather than handing yazl the path.
 *
 * Deliberate: `addFile` keeps a handle open and streams later, and the live log
 * is being appended to and rotated underneath us. Reading now means the bundle
 * holds a consistent snapshot of what the file said at collection time, and a
 * file that disappears between the walk and the write is skipped rather than
 * failing the whole zip. Logs are megabytes at most (5 MB x 5, bounded by the
 * sink), so the memory cost is bounded and small.
 */
function readOrSkip(full: string, label: string, skipped: SkippedEntry[]): Buffer | null {
  try {
    return fs.readFileSync(full);
  } catch (err) {
    skipped.push({ name: label, reason: errorText(err) });
    return null;
  }
}

/** The zip, and the table its files were rewritten with, for the ticket's text. */
export interface BuiltReport {
  bundle: BundleResult;
  /** null when the table could not be made; then no file went in either */
  words: ReportWords | null;
}

/** The reason in the info file for a file whose names could not be replaced. */
export const NOT_REPLACED = 'the names in it could not be replaced, so it was left out';

/**
 * Assemble the zip. Never throws — every failure lands in the result.
 */
export async function buildBundle(deps: BundleDeps): Promise<BundleResult> {
  return (await buildReport(deps)).bundle;
}

export async function buildReport(deps: BundleDeps): Promise<BuiltReport> {
  const at = (deps.now ?? (() => new Date()))();
  const skipped: SkippedEntry[] = [];
  const files: Snapshot[] = [];

  for (const name of logsIn(deps.logsDir, skipped)) {
    const bytes = readOrSkip(path.join(deps.logsDir, name), `logs/${name}`, skipped);
    if (bytes) files.push({ name: `logs/${name}`, kind: 'log', bytes });
  }

  const workspace = path.join(deps.userDataDir, 'workspace.json');
  if (fs.existsSync(workspace)) {
    const bytes = readOrSkip(workspace, 'workspace.json', skipped);
    if (bytes) files.push({ name: 'workspace.json', kind: 'workspace', bytes });
  } else {
    skipped.push({ name: 'workspace.json', reason: 'not present' });
  }

  // E21's performance capture (#923), when one exists. Included for the same
  // reason the logs are: a report about the app feeling slow is far more useful
  // with the timings attached than with a description of them. Absent is the
  // ordinary case — the detailed tier is off by default — so its absence is
  // recorded without the word "could not", which would read as a failure.
  //
  // BOTH the live file and its rotated sibling. A rotation an hour before the
  // report is filed would otherwise attach a nearly-empty file while the day
  // being reported on sat in `.1`, untouched — which is the one scenario where
  // the capture is most worth having.
  const capture = path.join(deps.userDataDir, CAPTURE_FILE);
  if (fs.existsSync(capture)) {
    const bytes = readOrSkip(capture, CAPTURE_FILE, skipped);
    if (bytes) files.push({ name: CAPTURE_FILE, kind: 'capture', bytes });
  } else {
    skipped.push({ name: CAPTURE_FILE, reason: 'not present (detailed capture has never been on)' });
  }
  const rotated = `${capture}.1`;
  if (fs.existsSync(rotated)) {
    const bytes = readOrSkip(rotated, `${CAPTURE_FILE}.1`, skipped);
    if (bytes) files.push({ name: `${CAPTURE_FILE}.1`, kind: 'capture', bytes });
  }

  let words: ReportWords | null = null;
  try {
    const machine = deps.machine ?? machineNames(os, process.env);
    words = await ReportWords.learn(files, machine, {
      backup: forItsNames(`${workspace}.bak`),
      ais: forItsNames(path.join(deps.userDataDir, AIS_FILE)),
    });
  } catch {
    // Every file below is left out, and says so.
  }

  const zip = new ZipFile();
  let captured = false;
  for (const f of files) {
    try {
      if (words === null) throw new Error(NOT_REPLACED);
      zip.addBuffer(await words.rewrite(f), f.name);
      if (f.name === CAPTURE_FILE) captured = true;
    } catch {
      // The error itself is not quoted: a parser's message can hold a piece of
      // the very file that is being left out.
      skipped.push({ name: f.name, reason: NOT_REPLACED });
    }
  }

  // #927. Plain text rather than JSON: the capture file beside it is already
  // the machine-readable record, and this one exists to be READ by whoever the
  // zip was sent to.
  if (deps.perf) {
    zip.addBuffer(
      Buffer.from(`${summaryAsText(deps.perf)}
`, 'utf8'),
      'performance-summary.txt'
    );
  } else {
    skipped.push({ name: 'performance-summary.txt', reason: 'the app could not read its own counters' });
  }

  // The reasons quote the paths they failed on.
  for (const s of skipped) s.reason = words === null ? 'could not be included' : words.text(s.reason);

  // LAST, so it can report what the walk above could not collect.
  zip.addBuffer(Buffer.from(bundleInfo(deps, at, skipped, captured, words), 'utf8'), 'bundle-info.txt');
  zip.end();

  const out = path.join(deps.outDir, bundleName(deps.version, at));
  try {
    fs.mkdirSync(deps.outDir, { recursive: true });
    await new Promise<void>((resolve, reject) => {
      const ws = fs.createWriteStream(out);
      ws.on('error', reject);
      ws.on('close', () => resolve());
      zip.outputStream.on('error', reject);
      zip.outputStream.pipe(ws);
    });
  } catch (err) {
    return {
      bundle: {
        ok: false,
        path: null,
        bytes: 0,
        skipped: [...skipped, { name: 'the bundle itself', reason: errorText(err) }],
        problem: 'bundle-failed',
      },
      words,
    };
  }

  let bytes = 0;
  try {
    bytes = fs.statSync(out).size;
  } catch {
    // The zip closed but cannot be stat'ed — report the path anyway; it exists.
  }
  return { bundle: { ok: true, path: out, bytes, skipped }, words };
}

/** A file that is read for the names in it, and never put in the zip. */
function forItsNames(file: string): Buffer | undefined {
  try {
    return fs.readFileSync(file);
  } catch {
    return undefined; // the ordinary case: not every machine has one
  }
}
