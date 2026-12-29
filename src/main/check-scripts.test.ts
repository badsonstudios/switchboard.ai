// #182 - every `check:*` script must have a DECISION: it either runs in CI, or
// it is recorded here and in ci.yml as local-only, with the reason.
//
// This exists because of #164. `check:fake-stream` sat in package.json with no
// CI job for weeks and rotted TWICE - once when #153 made the fake honour the
// requested transport, once when #163 put a thinking block ahead of the text
// one - and neither rot ever produced a red build, because nothing anywhere
// ran the file. The three remaining checks had the identical exposure.
//
// A comment alone would not have prevented that, so this is the enforcement:
// add a check script and you must either wire it into ci.yml or say here why
// you cannot. The one thing you cannot do is nothing.
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

const read = (f: string) => fs.readFileSync(path.join(process.cwd(), f), 'utf8');

const CI_WORKFLOW = '.github/workflows/ci.yml';

/**
 * Checks that CANNOT run on a GitHub runner, and why. Every one of these drives
 * the real `claude` CLI through a real model turn, so running it in CI would
 * need a subscription login the runner does not have - and the only ways to
 * give it one (an API key, or spending Dan's tokens per PR) are both hard
 * constraints in .claude/CLAUDE.md.
 *
 * The bar for adding an entry here is high on purpose: "needs a real model
 * turn" or "needs interactive login" - never "it is slow" or "it is flaky".
 */
const LOCAL_ONLY: Record<string, string> = {
  'check:adapter':
    'two headless `claude -p` turns (plant a marker, read it back via --resume) - real tokens',
  // `check:hooks` was here until #952, which deleted the script with the PTY
  // transport rather than exempting it: it drove a real interactive session in a
  // PTY through to a real Write held at the PreToolUse hook, and none of those
  // mechanisms survive. Removed from this map on purpose — the "LOCAL_ONLY has no
  // STALE entries" test below is what would have caught leaving it.
  'check:transcripts':
    'a real `claude -p` turn, then parses the transcript the CLI wrote - real tokens',
  'check:mcp-attach':
    'a real logged-in `claude` session, driven over the control protocol to read mcp_status - no model turn and no tokens, but the login is the bar (#763)',
  'check:codex':
    "spends real tokens on the owner's ChatGPT plan - three real Codex turns (one, one that must raise an approval, then a resume; none with CHECK_CODEX_NO_TURNS=1), and a runner has no Codex login (#1290, issue 2155)",
};

/** a `- run: npm run <name>` step, not merely a mention in a comment */
function hasCiStep(workflow: string, script: string): boolean {
  const escaped = script.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^\\s*-\\s+run:\\s+npm run ${escaped}\\s*$`, 'm').test(workflow);
}

describe('check:* scripts are all accounted for (#182)', () => {
  // `JSON.parse` hands back `any`; the assertion goes on the PARSE, not on the
  // property, so reading `.scripts` is a checked read rather than an `any` walk.
  const { scripts } = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
  const checks = Object.keys(scripts).filter((s) => s.startsWith('check:'));
  const workflow = read(CI_WORKFLOW);

  it('finds the check scripts at all (guards against the guard silently passing)', () => {
    // If package.json ever stops using the `check:` prefix this whole file
    // would go green over an empty list, which is the failure mode it exists
    // to prevent. Assert the floor: the two that run in CI (`check:fake-stream`,
    // `check:bus`) plus the THREE that cannot.
    //
    // The number has moved twice and both moves are the point of having it:
    // `check:mcp-attach` joined LOCAL_ONLY in #763 while this comment still said
    // three, which is how a floor stops being one; then #952 deleted `check:pty`
    // (a CI job) and `check:hooks` (local-only) with the PTY transport, taking it
    // from 7 to 5. A floor that is never edited is not being checked. #1290's
    // `check:codex` (local-only: real Codex tokens) took it to 6.
    expect(checks.length).toBeGreaterThanOrEqual(6);
  });

  it.each(
    Object.keys(LOCAL_ONLY).map((s) => [s] as const)
  )('%s is declared local-only, so it must NOT have a CI step', (script) => {
    expect(hasCiStep(workflow, script), `${script} runs in CI - drop it from LOCAL_ONLY`).toBe(
      false
    );
  });

  it('every check script either runs in CI or is a documented local-only one', () => {
    const undecided = checks.filter((c) => !hasCiStep(workflow, c) && !(c in LOCAL_ONLY));
    expect(
      undecided,
      `these check scripts run nowhere and have no recorded reason - wire them into ${CI_WORKFLOW} ` +
        'or add them to LOCAL_ONLY with why (#182)'
    ).toEqual([]);
  });

  it('every check script runs its bundle through scripts/run-electron-node.js (#298)', () => {
    // That runner is where the stale-bundle guard lives, and it is the ONLY
    // place it lives - deliberately, because five package.json wirings are five
    // chances to forget and the forgotten one is the one that rots (this file's
    // whole reason for existing). A check that shells out to `electron` itself,
    // or to plain `node`, would silently run an unguarded bundle.
    const bypassing = checks.filter(
      (c) => !/\bnode scripts\/run-electron-node\.js\s+out\//.test(scripts[c])
    );
    expect(
      bypassing,
      'these run an out/ bundle without the #298 guard - route them through ' +
        'scripts/run-electron-node.js, or move the guard first'
    ).toEqual([]);
  });

  it('no check script builds its own cmd.exe line (issue 2033)', () => {
    // A check proves something about the app only if it starts the CLI the way
    // the app does. `check:adapter` and `check:transcripts` built
    // `cmd.exe /c <claude.cmd> …` by hand for years after the sessions had
    // moved on, and that line breaks on a spaced shim path (issue 1984). The
    // app's way is `execSpec` (`transport/win-cmd.ts`), directly or through
    // `execCliSync` / `launchSpec`.
    const vite = read('electron.vite.config.ts');
    const sources = checks.map((c) => {
      const bundle = /out\/main\/([\w-]+)\.js/.exec(scripts[c])?.[1];
      const src = bundle ? new RegExp(`'${bundle}':\\s*'([^']+)'`).exec(vite)?.[1] : undefined;
      return { check: c, src };
    });
    // guards against the guard silently passing: every check found its source
    expect(sources.filter((s) => !s.src).map((s) => s.check), 'no entry in electron.vite.config.ts').toEqual([]);
    // code only: comments name `cmd.exe` freely (`fake-stream-check.ts` does)
    const code = (f: string): string => read(f).replace(/^\s*(\/\/|\/?\*).*$/gm, '');
    const ownLine = sources
      .filter((s) => /['"`]cmd(\.exe)?['"`]|\bComSpec\b|\bshell:\s*true/i.test(code(s.src!)))
      .map((s) => s.src);
    expect(ownLine, 'start the CLI through execSpec / execCliSync instead').toEqual([]);
  });

  it('check:codex still has its approval turn, in ask (issue 2155)', () => {
    // It runs by hand only, so nothing else notices if this turn is dropped —
    // and it is the one thing standing between a Codex upgrade and approvals
    // that a hidden model answers.
    const src = read('src/main/providers/codex/codex-check.ts');
    expect(src).toMatch(/^ {4}await approvalTurn\(m, s1, 'ask'\);$/m);
    expect(src).toContain('Codex put its question to the user');
    // ...and that turn passes with either of the two protections gone, so each
    // is read from Codex's own answer, before the first turn
    const before = src.slice(0, src.indexOf("m.submitPrompt(s1, PROMPT_1)"));
    expect(before).toMatch(/^ {4}check\('CODEX_CONFIG: [^']*', allUser\(reviewers\.opened\)/m);
    expect(before).toMatch(/^ {4}check\('the mode set on open: [^']*', allUser\(reviewers\.set\)/m);
  });

  it('LOCAL_ONLY has no STALE entries', () => {
    // The other direction, as in broker.test.ts: an exemption left behind after
    // the script it excused was deleted or renamed reads like a decision and is
    // not one.
    const stale = Object.keys(LOCAL_ONLY).filter((s) => !checks.includes(s));
    expect(stale, 'exempted but no longer a script').toEqual([]);
  });

  it('the local-only decision is written in the workflow too, not just here', () => {
    // The issue asks for the reason to be visible where someone edits CI, so a
    // future reader wondering "why is check:hooks not here?" finds the answer
    // without grepping the test suite.
    const missing = Object.keys(LOCAL_ONLY).filter((s) => !workflow.includes(s));
    expect(missing, `not explained in ${CI_WORKFLOW}`).toEqual([]);
  });

  it('every local-only entry carries an actual reason', () => {
    const empty = Object.entries(LOCAL_ONLY)
      .filter(([, why]) => why.trim().length < 20)
      .map(([s]) => s);
    expect(empty, 'local-only needs a real justification, not a placeholder').toEqual([]);
  });
});
