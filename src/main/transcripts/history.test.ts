// Session history's listing layer (P2-E20-01, §5.33).
//
// What only this file can see: that a row's description comes from the right
// place and falls back in the right ORDER, that the folder is read from the
// transcript's own `cwd` rather than reversed out of a directory name that
// cannot be inverted, that `listConversations`' refusals survive the trip
// intact, and that the per-row cache is keyed on file identity rather than on
// the path (a transcript that has been written to since has a title it did not
// have before).
//
// The shapes below are the real ones, taken from
// `fixtures/session-transcript.jsonl`: a transcript opens with metadata lines
// carrying no `cwd` at all, `isMeta` user lines are plumbing rather than
// prompts, and `ai-title` arrives a dozen lines in.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { clearHistoryCache, listHistory, MAX_HISTORY_DIRS, pinnedRowsElsewhere } from './history';
import { buildLabelPrompt, LABEL_PROMPT_OPENING } from '../sessions/ai-label';
import { slugForCwd, MAX_LISTED_CONVERSATIONS } from './paths';
import { cleanupTempDirs, tempDir } from '../../test-temp-dirs';
import { reportsConversationCount, reportsProjectDirs } from './test-big-dir';

/** The provider's `titles` capability, as the Claude adapter implements it. */
const readTitle = (line: Record<string, unknown>): string | undefined =>
  line.type === 'ai-title' && typeof line.aiTitle === 'string' && line.aiTitle.trim()
    ? line.aiTitle.trim()
    : undefined;

let root: string;

/** Write one transcript into the directory `folder` slugs to. */
function seed(
  folder: string,
  nativeId: string,
  lines: Record<string, unknown>[],
  opts: { mtimeMs?: number; sub?: string } = {}
): string {
  const dir = path.join(root, opts.sub ?? slugForCwd(folder).toLowerCase());
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${nativeId}.jsonl`);
  fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  if (opts.mtimeMs !== undefined) {
    const when = new Date(opts.mtimeMs);
    fs.utimesSync(file, when, when);
  }
  return file;
}

/** The two lines every real transcript opens with before anything useful. */
const preamble = [{ type: 'queue-operation' }, { type: 'file-history-snapshot' }];

const userLine = (folder: string, text: string, over: Record<string, unknown> = {}) => ({
  type: 'user',
  isSidechain: false,
  cwd: folder,
  message: { role: 'user', content: text },
  uuid: `u-${text.slice(0, 6)}`,
  ...over,
});

const titleLine = (title: string) => ({ type: 'ai-title', aiTitle: title, sessionId: 'x' });

const deps = (over: Partial<Parameters<typeof listHistory>[1]> = {}) => ({
  projectsRoot: root,
  readTitle,
  claimed: () => [],
  ...over,
});

const ok = (a: ReturnType<typeof listHistory>) => {
  if (a.status !== 'ok') throw new Error(`expected ok, got unknown: ${a.reason}`);
  return a;
};

beforeEach(() => {
  root = tempDir('sb-history-');
  clearHistoryCache();
});

// `restoreMocks` is not on in `vitest.config.ts`, so a spy set mid-file answers
// for every test after it. The three `readdirSync` spies below sit in the middle
// of this file, which makes that the difference between a fake directory listing
// and thirty unrelated failures.
//
// Mocks first: cleanup calls the real fs, and `rmSync(recursive)` goes through
// the public `fs.readdirSync` — so a surviving spy really can reach the
// teardown and strand the directory it was still answering for.
afterEach(() => {
  vi.restoreAllMocks();
  cleanupTempDirs();
});

describe('listHistory — one folder', () => {
  it('leaves out a SIBLING folder that shares the directory (#1487)', () => {
    // `my_app` and `my-app` slug alike, so both land in one directory
    seed('C:/work/my_app', 'mine', [...preamble, userLine('C:/work/my_app', 'mine')], { mtimeMs: 8_000_000 });
    seed('C:/work/my-app', 'theirs', [...preamble, userLine('C:/work/my-app', 'theirs')], { mtimeMs: 9_000_000 });
    const rows = ok(listHistory({ scope: 'folder', folder: 'C:/work/my_app' }, deps())).rows;
    expect(rows.map((r) => r.nativeId)).toEqual(['mine']);
  });

  it("describes a conversation by the CLI's own title", () => {
    seed('C:/work/app', 'conv-a', [...preamble, userLine('C:/work/app', 'hello'), titleLine('Fix the login redirect')]);
    const rows = ok(listHistory({ scope: 'folder', folder: 'C:/work/app' }, deps())).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      nativeId: 'conv-a',
      description: 'Fix the login redirect',
      descriptionFrom: 'title',
      folder: 'C:/work/app',
    });
  });

  it('falls back to the FIRST USER PROMPT when the conversation has no title', () => {
    // 8/200 of the measured sample. The CLI's own picker shows the first prompt
    // too, so this is the same answer by a different route rather than a
    // degraded one.
    seed('C:/work/app', 'conv-b', [...preamble, userLine('C:/work/app', 'why is the build slow')]);
    const rows = ok(listHistory({ scope: 'folder', folder: 'C:/work/app' }, deps())).rows;
    expect(rows[0]).toMatchObject({ description: 'why is the build slow', descriptionFrom: 'prompt' });
  });

  it('skips the plumbing that also arrives as a `user` line', () => {
    // `isMeta` lines, `<local-command-*>` carriers and tool results are all
    // `type: 'user'`. `promptText` already knows the difference — the point of
    // this case is that history ASKS it rather than taking the first user line.
    seed('C:/work/app', 'conv-c', [
      ...preamble,
      userLine('C:/work/app', 'caveat: the messages below were generated', { isMeta: true }),
      userLine('C:/work/app', 'the real question'),
    ]);
    const rows = ok(listHistory({ scope: 'folder', folder: 'C:/work/app' }, deps())).rows;
    expect(rows[0].description).toBe('the real question');
  });

  it('skips a leading slash command and describes the conversation by the real question (#846)', () => {
    // The owner's report: rows read `<command-name>/clear</command-name>…`
    // instead of prose. Measured at 5 of the 40 newest transcripts and 39 of the
    // newest 400 — method stated in `shared/command-invocation.ts`, because an
    // earlier pass quoted a figure that did not reproduce.
    seed('C:/work/app', 'conv-cmd', [
      ...preamble,
      userLine('C:/work/app', '<command-name>/clear</command-name>\n  <command-message>clear</command-message>'),
      userLine('C:/work/app', 'what did we decide about the cache'),
    ]);
    const rows = ok(listHistory({ scope: 'folder', folder: 'C:/work/app' }, deps())).rows;
    expect(rows[0]).toMatchObject({
      description: 'what did we decide about the cache',
      descriptionFrom: 'prompt',
    });
  });

  it('describes a commands-ONLY conversation by the command, never by markup (#846)', () => {
    // A row has to say something, and `/clear` beats both blank and XML. The
    // context package deliberately does NOT do this — see promptText.
    seed('C:/work/app', 'conv-only', [
      ...preamble,
      userLine('C:/work/app', '<command-name>/next-item</command-name>\n<command-args>818</command-args>'),
    ]);
    const rows = ok(listHistory({ scope: 'folder', folder: 'C:/work/app' }, deps())).rows;
    expect(rows[0]).toMatchObject({ description: '/next-item 818', descriptionFrom: 'prompt' });
    expect(rows[0].description).not.toContain('<command-name>');
  });

  // ── #1088 ─────────────────────────────────────────────────────────────────
  // The owner, on the history picker: "It lists all sorts of crap in there."
  // Measured on this repo's own folder: 60 of the 70 newest rows were the app's
  // task-label requests, saved by the CLI as conversations of their own.
  it('leaves out the app`s OWN task-label requests — they were never conversations (#1088)', () => {
    seed('C:/work/app', 'conv-real', [...preamble, userLine('C:/work/app', 'why is the build slow')], {
      mtimeMs: 1_000,
    });
    seed(
      'C:/work/app',
      'conv-label',
      [...preamble, userLine('C:/work/app', buildLabelPrompt('[Bash] npm test -> 12 passed'))],
      { mtimeMs: 2_000 }
    );
    const rows = ok(listHistory({ scope: 'folder', folder: 'C:/work/app' }, deps())).rows;
    expect(rows.map((r) => r.nativeId)).toEqual(['conv-real']);
  });

  it('recognises a label request by the sentence the labeller ACTUALLY opens with (#1088)', () => {
    // The two halves are in different modules; this is what holds them together.
    expect(buildLabelPrompt('anything').startsWith(LABEL_PROMPT_OPENING)).toBe(true);
  });

  it('does not hide a real conversation that merely QUOTES that sentence later on (#1088)', () => {
    seed('C:/work/app', 'conv-quote', [
      ...preamble,
      userLine('C:/work/app', `why do my rows say "${LABEL_PROMPT_OPENING}"`),
    ]);
    expect(ok(listHistory({ scope: 'folder', folder: 'C:/work/app' }, deps())).rows).toHaveLength(1);
  });

  it('fills the list with REAL rows, rather than counting hidden ones against the limit (#1088)', () => {
    // The newest three are label requests; the cap of two must still be two.
    for (let i = 0; i < 3; i++) {
      seed('C:/work/app', `conv-label-${i}`, [...preamble, userLine('C:/work/app', buildLabelPrompt(`x${i}`))], {
        mtimeMs: 9_000 + i,
      });
    }
    for (let i = 0; i < 3; i++) {
      seed('C:/work/app', `conv-real-${i}`, [...preamble, userLine('C:/work/app', `question number ${i}`)], {
        mtimeMs: 1_000 + i,
      });
    }
    const a = ok(listHistory({ scope: 'folder', folder: 'C:/work/app', limit: 2 }, deps()));
    expect(a.rows.map((r) => r.nativeId)).toEqual(['conv-real-2', 'conv-real-1']);
    // one real conversation was not reached, and the list says so
    expect(a.truncated).toBe(true);
  });

  it('is not "truncated" merely because rows were hidden (#1088)', () => {
    seed('C:/work/app', 'conv-real', [...preamble, userLine('C:/work/app', 'a real question')], { mtimeMs: 1_000 });
    seed('C:/work/app', 'conv-label', [...preamble, userLine('C:/work/app', buildLabelPrompt('x'))], {
      mtimeMs: 2_000,
    });
    expect(ok(listHistory({ scope: 'folder', folder: 'C:/work/app' }, deps())).truncated).toBe(false);
  });

  const cmd = (name: string, args = '') =>
    `<command-name>${name}</command-name>` + (args ? `\n<command-args>${args}</command-args>` : '');

  it('leaves out a conversation that is NOTHING but /clear — there is nothing in it (#1088)', () => {
    seed('C:/work/app', 'conv-cleared', [...preamble, userLine('C:/work/app', cmd('/clear'))]);
    expect(ok(listHistory({ scope: 'folder', folder: 'C:/work/app' }, deps())).rows).toEqual([]);
  });

  it('names a cleared-then-driven session by the command that DID something (#1088)', () => {
    // `/clear`, then `/startup …`: a real day's work, which was being listed as
    // "/clear" and would have been hidden with the empty ones.
    seed('C:/work/app', 'conv-driven', [
      ...preamble,
      userLine('C:/work/app', cmd('/clear')),
      userLine('C:/work/app', cmd('/next-item', '818')),
    ]);
    const rows = ok(listHistory({ scope: 'folder', folder: 'C:/work/app' }, deps())).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ description: '/next-item 818', descriptionFrom: 'prompt' });
  });

  it('keeps a TITLED conversation whatever its first prompt was (#1088)', () => {
    // a title is the CLI itself saying this one was worth naming
    seed('C:/work/app', 'conv-titled', [
      ...preamble,
      userLine('C:/work/app', cmd('/clear')),
      titleLine('Tidy the release notes'),
    ]);
    expect(ok(listHistory({ scope: 'folder', folder: 'C:/work/app' }, deps())).rows).toHaveLength(1);
  });

  it("says 'none' rather than inventing a description", () => {
    seed('C:/work/app', 'conv-d', [...preamble, { type: 'last-prompt' }]);
    const rows = ok(listHistory({ scope: 'folder', folder: 'C:/work/app' }, deps())).rows;
    expect(rows[0]).toMatchObject({ description: '', descriptionFrom: 'none' });
  });

  it('orders newest first', () => {
    seed('C:/work/app', 'old', [...preamble, titleLine('older')], { mtimeMs: 1_000_000 });
    seed('C:/work/app', 'new', [...preamble, titleLine('newer')], { mtimeMs: 9_000_000 });
    const rows = ok(listHistory({ scope: 'folder', folder: 'C:/work/app' }, deps())).rows;
    expect(rows.map((r) => r.nativeId)).toEqual(['new', 'old']);
  });

  it('marks a conversation another card already holds', () => {
    seed('C:/work/app', 'mine', [...preamble, titleLine('t')]);
    const rows = ok(
      listHistory({ scope: 'folder', folder: 'C:/work/app' }, deps({ claimed: () => ['mine'] }))
    ).rows;
    expect(rows[0].claimed).toBe(true);
  });

  it("marks the asking card's own rows and puts the one it LEFT first (#1550)", () => {
    // The owner's laptop, 2026-11-05: the conversation he had just left and the
    // one from before his `/clear` opened with the same command.
    seed('C:/work/app', 'before-clear', [...preamble, userLine('C:/work/app', '/start-ticket SK-955 Context')], {
      mtimeMs: 1_000_000,
    });
    seed('C:/work/app', 'left', [...preamble, userLine('C:/work/app', '/start-ticket SK-950 Context')], {
      mtimeMs: 5_000_000,
    });
    seed('C:/work/app', 'now', [...preamble, titleLine('the older one he picked')], { mtimeMs: 9_000_000 });
    const rows = ok(
      listHistory(
        { scope: 'folder', folder: 'C:/work/app' },
        deps({ claimed: () => ['now'], here: { current: 'now', left: 'left' } })
      )
    ).rows;
    expect(rows.map((r) => [r.nativeId, r.here])).toEqual([
      ['left', 'left'],
      ['now', 'current'],
      ['before-clear', undefined],
    ]);
    // the mark is not a claim: the way back stays pickable
    expect(rows[0].claimed).toBe(false);
  });

  it('a way back ANOTHER card has taken since is an ordinary claimed row, not pinned (#1550)', () => {
    seed('C:/work/app', 'left', [...preamble, titleLine('left')], { mtimeMs: 1_000_000 });
    seed('C:/work/app', 'now', [...preamble, titleLine('now')], { mtimeMs: 9_000_000 });
    const rows = ok(
      listHistory(
        { scope: 'folder', folder: 'C:/work/app' },
        deps({ claimed: () => ['now', 'left'], here: { current: 'now', left: 'left' } })
      )
    ).rows;
    expect(rows.map((r) => [r.nativeId, r.here, r.claimed])).toEqual([
      ['now', 'current', true],
      ['left', undefined, true],
    ]);
  });

  it('no asking card, or a left conversation the walk never reached, changes nothing (#1550)', () => {
    seed('C:/work/app', 'a', [...preamble, titleLine('a')], { mtimeMs: 1_000_000 });
    seed('C:/work/app', 'b', [...preamble, titleLine('b')], { mtimeMs: 9_000_000 });
    const plain = ok(listHistory({ scope: 'folder', folder: 'C:/work/app' }, deps())).rows;
    expect(plain.map((r) => [r.nativeId, r.here])).toEqual([
      ['b', undefined],
      ['a', undefined],
    ]);
    const gone = ok(
      listHistory({ scope: 'folder', folder: 'C:/work/app' }, deps({ here: { left: 'not-on-disk' } }))
    ).rows;
    expect(gone.map((r) => r.nativeId)).toEqual(['b', 'a']);
  });

  it('a `claimed` lookup that THROWS costs the marking, not the listing (P6)', () => {
    seed('C:/work/app', 'x', [...preamble, titleLine('t')]);
    const rows = ok(
      listHistory(
        { scope: 'folder', folder: 'C:/work/app' },
        deps({
          claimed: () => {
            throw new Error('workspace read failed');
          },
        })
      )
    ).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].claimed).toBe(false);
  });

  it('a title reader that throws leaves the row described by its prompt', () => {
    seed('C:/work/app', 'x', [...preamble, userLine('C:/work/app', 'still here'), titleLine('t')]);
    const rows = ok(
      listHistory(
        { scope: 'folder', folder: 'C:/work/app' },
        deps({
          readTitle: () => {
            throw new Error('capability exploded');
          },
        })
      )
    ).rows;
    expect(rows[0]).toMatchObject({ description: 'still here', descriptionFrom: 'prompt' });
  });

  it('passes `listConversations` refusals straight through rather than showing an empty folder', () => {
    // §5.33: reported as unscannable, never silently truncated.
    // Reported, not written — 501 real files timed this test out at 6.9 s on the
    // Windows CI runner (#916). `test-big-dir.ts` has the measurements.
    const dir = path.join(root, slugForCwd('C:/work/big').toLowerCase());
    fs.mkdirSync(dir, { recursive: true });
    reportsConversationCount(dir, MAX_LISTED_CONVERSATIONS + 1);
    const a = listHistory({ scope: 'folder', folder: 'C:/work/big' }, deps());
    expect(a.status).toBe('unknown');
    if (a.status === 'unknown') expect(a.reason).toContain(`past the ${MAX_LISTED_CONVERSATIONS}`);
  });

  it('refuses the folder scope without a folder rather than listing the machine', () => {
    expect(listHistory({ scope: 'folder' }, deps()).status).toBe('unknown');
  });

  it('a folder with no conversations is an EMPTY list, not a failure', () => {
    fs.mkdirSync(path.join(root, slugForCwd('C:/work/empty').toLowerCase()), { recursive: true });
    expect(ok(listHistory({ scope: 'folder', folder: 'C:/work/empty' }, deps())).rows).toEqual([]);
  });

  it("uses the CALLER's folder when the transcript never says where it ran", () => {
    // The caller named the directory, so it is authoritative here — unlike the
    // all-projects scope below, which has no such claim.
    seed('C:/work/app', 'nocwd', [...preamble, { type: 'ai-title', aiTitle: 'titled' }]);
    const rows = ok(listHistory({ scope: 'folder', folder: 'C:/work/app' }, deps())).rows;
    expect(rows[0].folder).toBe('C:/work/app');
  });

  it('never lists a subagent transcript', () => {
    // They live one directory deeper (`<project>/subagents/agent-*.jsonl`), and
    // there are 68,997 of them on the owner's machine. Pinned because the day
    // this recurses is the day they all join the list.
    const slug = slugForCwd('C:/work/app').toLowerCase();
    seed('C:/work/app', 'real', [...preamble, titleLine('t')]);
    seed('C:/work/app', 'agent-1', [...preamble, titleLine('sub')], {
      sub: path.join(slug, 'subagents'),
    });
    const rows = ok(listHistory({ scope: 'folder', folder: 'C:/work/app' }, deps())).rows;
    expect(rows.map((r) => r.nativeId)).toEqual(['real']);
  });

  it('flattens and bounds a description, so one pasted stack trace is not sent to draw one line', () => {
    const huge = `first ${'x'.repeat(5_000)}\nsecond line`;
    seed('C:/work/app', 'big', [...preamble, userLine('C:/work/app', huge)]);
    const rows = ok(listHistory({ scope: 'folder', folder: 'C:/work/app' }, deps())).rows;
    expect(rows[0].description.length).toBeLessThanOrEqual(200);
    expect(rows[0].description).not.toContain('\n');
    expect(rows[0].description.endsWith('…')).toBe(true);
  });

  it('honours a limit, taking the NEWEST rather than whatever was read first', () => {
    seed('C:/work/app', 'old', [...preamble, titleLine('older')], { mtimeMs: 1_000_000 });
    seed('C:/work/app', 'new', [...preamble, titleLine('newer')], { mtimeMs: 9_000_000 });
    const a = ok(listHistory({ scope: 'folder', folder: 'C:/work/app', limit: 1 }, deps()));
    expect(a.rows.map((r) => r.nativeId)).toEqual(['new']);
    expect(a.truncated).toBe(true);
    // ...but one folder cut short skipped no projects (issue 1748)
    expect(a.projectsSkipped).toBeUndefined();
  });
});

describe('listHistory — every project', () => {
  it('spans directories and reads each row’s folder from its own transcript', () => {
    seed('C:/work/app', 'a', [...preamble, userLine('C:/work/app', 'app work')], { mtimeMs: 9_000_000 });
    seed('D:/other/api', 'b', [...preamble, userLine('D:/other/api', 'api work')], { mtimeMs: 8_000_000 });
    const rows = ok(listHistory({ scope: 'all' }, deps())).rows;
    expect(rows.map((r) => r.folder)).toEqual(['C:/work/app', 'D:/other/api']);
  });

  it('DROPS a transcript that cannot say where it ran, rather than guessing from the directory name', () => {
    // `slugForCwd` maps every non-alphanumeric character onto `-`, so a folder cannot be
    // recovered from a directory name — only compared against one. A row with no
    // folder could not be opened, so offering it would be a dead click.
    seed('C:/work/app', 'good', [...preamble, userLine('C:/work/app', 'fine')]);
    seed('C:/work/app', 'bad', [...preamble, { type: 'ai-title', aiTitle: 'no cwd here' }]);
    const rows = ok(listHistory({ scope: 'all' }, deps())).rows;
    expect(rows.map((r) => r.nativeId)).toEqual(['good']);
  });

  it('skips an over-large project and SAYS the list is short, instead of refusing everything', () => {
    // The one deliberate departure from `listConversations`' all-or-nothing
    // refusal: one unrelated 6,000-conversation project must not cost the user
    // the history of every other one.
    const big = path.join(root, 'c--work-big');
    fs.mkdirSync(big, { recursive: true });
    seed('C:/work/app', 'small', [...preamble, userLine('C:/work/app', 'still listed')]);
    // Reported, not written (#916). Only `big` is faked, so the small project is
    // still listed off the real filesystem — which is the half this asserts.
    reportsConversationCount(big, MAX_LISTED_CONVERSATIONS + 1);
    const stat = vi.spyOn(fs, 'statSync');
    const a = ok(listHistory({ scope: 'all' }, deps()));
    expect(a.rows.map((r) => r.nativeId)).toEqual(['small']);
    expect(a.truncated).toBe(true);
    // projects really were skipped, so the picker may say so (issue 1748)
    expect(a.projectsSkipped).toBe(true);
    // The cap must SKIP the directory, not merely report it. Without this, an
    // `everyProject` that kept `truncated = true` and lost its `continue` is
    // green: the entries it then scans are all absent, so the rows come out the
    // same. `big` ITSELF is still stat'd — that is the mtime sort — so this
    // asks only that nothing INSIDE it was.
    expect(stat.mock.calls.filter(([p]) => String(p).startsWith(path.join(big, 'c-')))).toEqual([]);
  });

  it('a root that will not read is unknown — not "you have no history"', () => {
    const a = listHistory({ scope: 'all' }, deps({ projectsRoot: path.join(root, 'nope') }));
    expect(a.status).toBe('unknown');
  });

  it(`enumerates at most ${MAX_HISTORY_DIRS} project directories, and says when it stopped`, () => {
    // Reported, not created (#916) — and STRONGER for it, not weaker. 405 real
    // directories made this green with the cap deleted, because `truncated` was
    // equally satisfied by the failed-readdir branch; reported directories that
    // list empty leave the cap as its only source. See `test-big-dir.ts`.
    reportsProjectDirs(root, MAX_HISTORY_DIRS + 5);
    expect(ok(listHistory({ scope: 'all' }, deps())).truncated).toBe(true);
  });
});

describe('the description cache', () => {
  it('is keyed on file identity, so a conversation written to since is re-read', () => {
    const folder = 'C:/work/app';
    const file = seed(folder, 'conv', [...preamble, userLine(folder, 'first ask')], {
      mtimeMs: 1_000_000,
    });
    expect(ok(listHistory({ scope: 'folder', folder }, deps())).rows[0].description).toBe('first ask');

    // The title the CLI wrote later — a real transcript gains one minutes in.
    fs.writeFileSync(
      file,
      [...preamble, userLine(folder, 'first ask'), titleLine('Now it has a title')]
        .map((l) => JSON.stringify(l))
        .join('\n') + '\n'
    );
    const rows = ok(listHistory({ scope: 'folder', folder }, deps())).rows;
    expect(rows[0]).toMatchObject({ description: 'Now it has a title', descriptionFrom: 'title' });
  });

  it('does not re-read a transcript that has not changed', () => {
    const folder = 'C:/work/app';
    seed(folder, 'conv', [...preamble, userLine(folder, 'unchanged')], { mtimeMs: 1_000_000 });
    listHistory({ scope: 'folder', folder }, deps());
    const opened = vi.spyOn(fs, 'openSync');
    expect(ok(listHistory({ scope: 'folder', folder }, deps())).rows[0].description).toBe('unchanged');
    expect(opened).not.toHaveBeenCalled();
    opened.mockRestore();
  });
});

// #1647: the CLI MOVES a conversation into the worktree its agent enters
// (`spike/findings/1616-enter-worktree.md`): the file is renamed into the
// worktree's slug directory, a `relocated` line is stamped, and later lines
// carry the worktree's `cwd`. The head still names where it started.
describe('a conversation the CLI moved into a worktree (#1647)', () => {
  const repo = path.resolve('/work/moved-repo');
  const wt = path.join(repo, '.claude', 'worktrees', 'feature');

  /** start in `repo`, then do what EnterWorktree does to the file */
  function movedConversation(nativeId: string, extra: Record<string, unknown>[] = []): string {
    const before = seed(repo, nativeId, [...preamble, userLine(repo, 'start the feature'), titleLine('Feature work')]);
    const dir = path.join(root, slugForCwd(wt).toLowerCase());
    fs.mkdirSync(dir, { recursive: true });
    const after = path.join(dir, `${nativeId}.jsonl`);
    fs.renameSync(before, after);
    fs.appendFileSync(
      after,
      [
        { type: 'relocated', relocatedCwd: wt },
        { type: 'worktree-state', originalCwd: repo, worktreePath: wt, worktreeBranch: 'worktree-feature' },
        userLine(wt, 'now in the worktree', { uuid: 'u-later' }),
        ...extra,
      ]
        .map((l) => JSON.stringify(l))
        .join('\n') + '\n'
    );
    return after;
  }

  it('every-project History lists it under the worktree it is filed in', () => {
    movedConversation('moved-1');
    const row = ok(listHistory({ scope: 'all' }, deps())).rows.find((r) => r.nativeId === 'moved-1');
    expect(row).toMatchObject({ folder: wt, description: 'Feature work' });
  });

  it("the worktree's own History lists it; the start folder's does not", () => {
    movedConversation('moved-2');
    expect(ok(listHistory({ scope: 'folder', folder: wt }, deps())).rows.map((r) => r.nativeId)).toEqual(['moved-2']);
    expect(ok(listHistory({ scope: 'folder', folder: repo }, deps())).rows).toEqual([]);
  });

  it('a relocated line alone is enough (no later turn yet)', () => {
    const before = seed(repo, 'moved-3', [...preamble, userLine(repo, 'start')]);
    const dir = path.join(root, slugForCwd(wt).toLowerCase());
    fs.mkdirSync(dir, { recursive: true });
    const after = path.join(dir, 'moved-3.jsonl');
    fs.renameSync(before, after);
    fs.appendFileSync(after, JSON.stringify({ type: 'relocated', relocatedCwd: wt }) + '\n');
    expect(ok(listHistory({ scope: 'all' }, deps())).rows[0].folder).toBe(wt);
  });

  it('moved back out (ExitWorktree): filed under the start folder again, listed there', () => {
    const file = movedConversation('moved-4', [{ type: 'relocated', relocatedCwd: repo }, userLine(repo, 'back home', { uuid: 'u-home' })]);
    const home = path.join(root, slugForCwd(repo).toLowerCase(), 'moved-4.jsonl');
    fs.renameSync(file, home);
    expect(ok(listHistory({ scope: 'all' }, deps())).rows[0].folder).toBe(repo);
  });

  it('a file in a directory no line names keeps the head folder (fail-open)', () => {
    seed(repo, 'odd-1', [...preamble, userLine(repo, 'somewhere')], { sub: 'some-other-dir' });
    expect(ok(listHistory({ scope: 'all' }, deps())).rows[0].folder).toBe(repo);
  });

  it('an ordinary conversation reads no tail', () => {
    seed(repo, 'plain-1', [...preamble, userLine(repo, 'plain')]);
    const reads = vi.spyOn(fs, 'readSync');
    listHistory({ scope: 'all' }, deps());
    // the head read only: one file, one window
    expect(reads.mock.calls.length).toBe(1);
  });

  it('the NEWEST folder whose directory this is wins (review)', () => {
    const wt2 = path.join(repo, '.claude', 'worktrees', 'second');
    const before = seed(repo, 'order-1', [...preamble, userLine(repo, 'start')]);
    const dir = path.join(root, slugForCwd(wt2).toLowerCase());
    fs.mkdirSync(dir, { recursive: true });
    const after = path.join(dir, 'order-1.jsonl');
    fs.renameSync(before, after);
    fs.appendFileSync(
      after,
      [
        { type: 'relocated', relocatedCwd: wt },
        { type: 'relocated', relocatedCwd: wt2 },
        userLine(repo, 'a later line naming another folder', { uuid: 'u-x' }),
      ]
        .map((l) => JSON.stringify(l))
        .join('\n') + '\n'
    );
    expect(ok(listHistory({ scope: 'all' }, deps())).rows[0].folder).toBe(wt2);
  });

  it('the CLI spells the directory in mixed case; a subfolder cwd still finds the worktree', () => {
    const before = seed(repo, 'case-1', [...preamble, userLine(repo, 'start')]);
    const dir = path.join(root, slugForCwd(wt)); // NOT lower-cased, as the CLI writes it
    fs.mkdirSync(dir, { recursive: true });
    const after = path.join(dir, 'case-1.jsonl');
    fs.renameSync(before, after);
    fs.appendFileSync(
      after,
      [
        { type: 'worktree-state', originalCwd: repo, worktreePath: wt, worktreeBranch: 'worktree-feature' },
        userLine(path.join(wt, 'src'), 'working in a subfolder', { uuid: 'u-sub' }),
      ]
        .map((l) => JSON.stringify(l))
        .join('\n') + '\n'
    );
    expect(ok(listHistory({ scope: 'all' }, deps())).rows[0].folder).toBe(wt);
  });

  it('a worktree path long enough for the hashed slug', () => {
    const deep = path.join(repo, '.claude', 'worktrees', 'x'.repeat(220));
    const before = seed(repo, 'long-1', [...preamble, userLine(repo, 'start')]);
    const dir = path.join(root, slugForCwd(deep));
    fs.mkdirSync(dir, { recursive: true });
    const after = path.join(dir, 'long-1.jsonl');
    fs.renameSync(before, after);
    fs.appendFileSync(after, JSON.stringify({ type: 'relocated', relocatedCwd: deep }) + '\n');
    expect(ok(listHistory({ scope: 'all' }, deps())).rows[0].folder).toBe(deep);
  });
});

describe('pinned conversations (issue 1657)', () => {
  it('marks a pinned row with when it was pinned, and leaves every other row as it was', () => {
    seed('C:/work/app', 'pinned-one', [...preamble, titleLine('keep this')], { mtimeMs: 1_000_000 });
    seed('C:/work/app', 'plain', [...preamble, titleLine('plain')], { mtimeMs: 9_000_000 });
    const rows = ok(
      listHistory({ scope: 'folder', folder: 'C:/work/app' }, deps({ pinned: new Map([['pinned-one', 42]]) }))
    ).rows;
    // main keeps newest-first; the picker is what draws the pinned ones on top
    expect(rows.map((r) => [r.nativeId, r.pinned, r.pinnedAt])).toEqual([
      ['plain', undefined, undefined],
      ['pinned-one', true, 42],
    ]);
    expect('pinned' in rows[0]).toBe(false);
  });

  it('lists a pinned conversation PAST the row cap: an old thread is what a pin is for', () => {
    seed('C:/work/app', 'ancient', [...preamble, titleLine('the design thread')], { mtimeMs: 1_000 });
    for (let i = 0; i < 5; i += 1) {
      seed('C:/work/app', `new-${i}`, [...preamble, titleLine(`new ${i}`)], { mtimeMs: 9_000_000 + i });
    }
    const plain = ok(listHistory({ scope: 'folder', folder: 'C:/work/app', limit: 3 }, deps()));
    expect(plain.rows.map((r) => r.nativeId)).not.toContain('ancient');
    const a = ok(
      listHistory(
        { scope: 'folder', folder: 'C:/work/app', limit: 3 },
        deps({ pinned: new Map([['ancient', 1]]) })
      )
    );
    expect(a.rows.map((r) => r.nativeId)).toEqual(['new-4', 'new-3', 'new-2', 'ancient']);
    expect(a.rows[3].pinned).toBe(true);
    // the newest-first part is still the newest three, and still says it is cut short
    expect(a.truncated).toBe(true);
  });

  it('describes only the pinned files past the cap, not the rest of the folder', () => {
    seed('C:/work/app', 'ancient', [...preamble, titleLine('pinned')], { mtimeMs: 1_000 });
    for (let i = 0; i < 6; i += 1) {
      seed('C:/work/app', `mid-${i}`, [...preamble, titleLine(`mid ${i}`)], { mtimeMs: 5_000 + i });
    }
    seed('C:/work/app', 'newest', [...preamble, titleLine('newest')], { mtimeMs: 9_000_000 });
    const reads = vi.spyOn(fs, 'openSync');
    ok(listHistory({ scope: 'folder', folder: 'C:/work/app', limit: 1 }, deps({ pinned: new Map([['ancient', 1]]) })));
    const opened = reads.mock.calls.map((c) => path.basename(String(c[0])));
    expect(opened).toContain('ancient.jsonl');
    expect(opened.filter((n) => n.startsWith('mid-'))).toEqual([]);
  });

  it('a pinned row already in the newest slice is listed once', () => {
    seed('C:/work/app', 'p', [...preamble, titleLine('p')], { mtimeMs: 9_000_000 });
    const rows = ok(
      listHistory({ scope: 'folder', folder: 'C:/work/app' }, deps({ pinned: new Map([['p', 1]]) }))
    ).rows;
    expect(rows.map((r) => r.nativeId)).toEqual(['p']);
  });

  it('a pin with no transcript is simply not listed (main drops it separately)', () => {
    seed('C:/work/app', 'here', [...preamble, titleLine('here')]);
    const rows = ok(
      listHistory({ scope: 'folder', folder: 'C:/work/app' }, deps({ pinned: new Map([['gone-for-good', 1]]) }))
    ).rows;
    expect(rows.map((r) => r.nativeId)).toEqual(['here']);
  });

  it('marks pins in the every-project scope too', () => {
    seed('C:/work/app', 'a', [userLine('C:/work/app', 'in app')]);
    seed('C:/work/other', 'b', [userLine('C:/work/other', 'in other')]);
    const rows = ok(listHistory({ scope: 'all' }, deps({ pinned: new Map([['b', 7]]) }))).rows;
    expect(rows.find((r) => r.nativeId === 'b')?.pinned).toBe(true);
    expect(rows.find((r) => r.nativeId === 'a')?.pinned).toBeUndefined();
  });
});

describe('pinned conversations past the cap are bounded too (issue 1657)', () => {
  it('lists at most `limit` of them beyond the newest rows', () => {
    for (let i = 0; i < 3; i += 1) {
      seed('C:/work/app', `new-${i}`, [...preamble, titleLine(`new ${i}`)], { mtimeMs: 9_000_000 + i });
    }
    const pins = new Map<string, number>();
    for (let i = 0; i < 6; i += 1) {
      seed('C:/work/app', `old-${i}`, [...preamble, titleLine(`old ${i}`)], { mtimeMs: 1_000 + i });
      pins.set(`old-${i}`, i);
    }
    const a = ok(listHistory({ scope: 'folder', folder: 'C:/work/app', limit: 2 }, deps({ pinned: pins })));
    expect(a.rows.filter((r) => r.pinned)).toHaveLength(2);
    expect(a.rows).toHaveLength(4);
  });
});

// Issue 1748: what the picker's sentence counts, and pins the CLI moved
describe('rows listed only because they are pinned (issue 1748)', () => {
  it('a pinned row past the cap is marked `pinnedExtra`; one among the newest is not', () => {
    seed('C:/work/app', 'ancient', [...preamble, titleLine('old thread')], { mtimeMs: 1_000 });
    seed('C:/work/app', 'recent-pin', [...preamble, titleLine('pinned and new')], { mtimeMs: 9_000_010 });
    for (let i = 0; i < 3; i += 1) {
      seed('C:/work/app', `new-${i}`, [...preamble, titleLine(`new ${i}`)], { mtimeMs: 9_000_000 + i });
    }
    const a = ok(
      listHistory(
        { scope: 'folder', folder: 'C:/work/app', limit: 2 },
        deps({ pinned: new Map([['ancient', 1], ['recent-pin', 2]]) })
      )
    );
    expect(a.rows.map((r) => [r.nativeId, r.pinnedExtra])).toEqual([
      ['recent-pin', undefined],
      ['new-2', undefined],
      ['ancient', true],
    ]);
    // what "Showing the N most recent" counts: the newest two, not three
    expect(a.rows.filter((r) => !r.pinnedExtra)).toHaveLength(2);
    expect('pinnedExtra' in a.rows[0]).toBe(false);
  });

  it('marks them in the every-project scope too', () => {
    seed('C:/work/app', 'old', [userLine('C:/work/app', 'old work')], { mtimeMs: 1_000 });
    seed('C:/work/other', 'new', [userLine('C:/work/other', 'new work')], { mtimeMs: 9_000_000 });
    const a = ok(listHistory({ scope: 'all', limit: 1 }, deps({ pinned: new Map([['old', 1]]) })));
    expect(a.rows.map((r) => [r.nativeId, r.pinnedExtra])).toEqual([
      ['new', undefined],
      ['old', true],
    ]);
  });
});

describe('pinnedRowsElsewhere: a pin the CLI moved into a worktree (issue 1748)', () => {
  const app = 'C:/work/app';
  const wt = 'C:/work/app/.claude/worktrees/probe';
  /** a conversation that began in `app` and was re-filed under the worktree */
  const moved = (id: string, mtimeMs = 5_000) => ({
    nativeId: id,
    mtimeMs,
    file: seed(
      wt,
      id,
      [...preamble, userLine(app, 'begun in the app'), titleLine('moved thread'), { type: 'relocated', relocatedCwd: wt }, userLine(wt, 'now here')],
      { mtimeMs }
    ),
  });

  it('describes it under the folder it lives in now, pinned, extra, and filed elsewhere', () => {
    const f = moved('m1');
    const rows = pinnedRowsElsewhere(app, [f], deps({ pinned: new Map([['m1', 7]]) }));
    expect(rows).toEqual([
      expect.objectContaining({
        nativeId: 'm1',
        folder: wt,
        description: 'moved thread',
        pinned: true,
        pinnedAt: 7,
        pinnedExtra: true,
        filedElsewhere: true,
        lastActiveMs: 5_000,
      }),
    ]);
  });

  it('only pins: a file it was handed that is not pinned is not a row', () => {
    const f = moved('m1');
    expect(pinnedRowsElsewhere(app, [f], deps({ pinned: new Map() }))).toEqual([]);
  });

  it('a file in the folder’s OWN directory is left alone: the list already decided about it', () => {
    const file = seed(app, 'own', [...preamble, userLine(app, 'mine'), titleLine('mine')]);
    const rows = pinnedRowsElsewhere(app, [{ nativeId: 'own', file, mtimeMs: 1 }], deps({ pinned: new Map([['own', 1]]) }));
    expect(rows).toEqual([]);
  });

  it('carries the asking card’s marks, like any other row', () => {
    const f = moved('m1');
    const rows = pinnedRowsElsewhere(app, [f], deps({ pinned: new Map([['m1', 1]]), claimed: () => ['m1'] }));
    expect(rows[0].claimed).toBe(true);
  });
});
