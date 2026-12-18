import { describe, expect, it } from 'vitest';
import {
  checkExtraArgLine,
  checkExtraArgs,
  DENIED_OPTIONS,
  extraArgLinesOf,
  MAX_EXTRA_ARGS,
  refusedExtraArg,
  storedExtraArgLines,
} from './claude-extra-args';

const reasonOf = (line: string): string | undefined => {
  const r = checkExtraArgLine(line);
  return 'reason' in r ? r.reason : undefined;
};
const argOf = (line: string): string | undefined => {
  const r = checkExtraArgLine(line);
  return 'arg' in r ? r.arg : undefined;
};

describe('extra Claude options: one line is one option (issue 1651)', () => {
  it('splits a box into trimmed lines and drops blank ones, whatever the line ends', () => {
    expect(extraArgLinesOf('  --model opus \r\n\r\n--add-dir=C:/x\n\r--brief\r')).toEqual([
      '--model opus',
      '--add-dir=C:/x',
      '--brief',
    ]);
  });

  it('sends a flag as is, and a value always joined to its option with =', () => {
    expect(argOf('--brief')).toBe('--brief');
    expect(argOf('--model=opus')).toBe('--model=opus');
    expect(argOf('--model opus')).toBe('--model=opus');
    // a value with spaces needs no quoting: it is one argv element
    expect(argOf('--append-system-prompt Be terse and  careful.')).toBe(
      '--append-system-prompt=Be terse and  careful.'
    );
    expect(argOf('--add-dir=C:/My Projects/shared')).toBe('--add-dir=C:/My Projects/shared');
    // the motivating case from the issue
    expect(argOf('--dangerously-load-development-channels server:my-channel')).toBe(
      '--dangerously-load-development-channels=server:my-channel'
    );
    expect(argOf('-d')).toBe('-d');
  });

  it('refuses a line that is not an option, so no word can become a subcommand or a prompt', () => {
    expect(reasonOf('purge')).toBe('not-an-option');
    expect(reasonOf('opus')).toBe('not-an-option');
    expect(reasonOf('--')).toBe('bare-dashes');
    expect(reasonOf('-')).toBe('bare-dashes');
  });

  it('takes a short option only on its own', () => {
    expect(reasonOf('-n my name')).toBe('short-with-value');
    expect(reasonOf('-dx')).toBe('combined-short');
    expect(reasonOf('-?')).toBe('bad-name');
    expect(reasonOf('--=x')).toBe('bad-name');
    expect(reasonOf('---model')).toBe('bad-name');
  });

  it('refuses the characters cmd.exe acts on, and control characters, like a custom AI', () => {
    for (const c of ['(', ')', '%', '!', '^', '"', '<', '>', '&', '|']) {
      expect(reasonOf(`--append-system-prompt=a${c}b`)).toBe('characters');
    }
    expect(reasonOf(`--brief${String.fromCharCode(7)}`)).toBe('characters');
  });

  it('refuses a line that is too long, and lines past the limit', () => {
    expect(reasonOf(`--append-system-prompt=${'x'.repeat(1000)}`)).toBe('too-long');
    const many = Array.from({ length: MAX_EXTRA_ARGS + 2 }, (_, i) => `--add-dir=d${i}`);
    const c = checkExtraArgs(many);
    expect(c.argv).toHaveLength(MAX_EXTRA_ARGS);
    expect(c.problems.map((p) => p.reason)).toEqual(['too-many', 'too-many']);
  });
});

describe('the deny-list (issue 1651)', () => {
  it('refuses every option Switchboard passes itself (claude.ts buildSpawn)', () => {
    for (const flag of [
      '--settings',
      '--mcp-config',
      '--allowedTools',
      '--output-format',
      '--verbose',
      '--input-format',
      '--permission-prompt-tool',
      '--replay-user-messages',
      '--include-partial-messages',
      '--resume',
      '--fork-session',
      '--session-id',
      '--permission-mode',
    ]) {
      expect(reasonOf(flag), flag).toBeDefined();
      expect(argOf(flag), flag).toBeUndefined();
    }
  });

  it('refuses each form of a refused option: =value, a spaced value, a short form, odd case, a negation', () => {
    expect(reasonOf('--permission-mode=bypassPermissions')).toBe('permissions');
    expect(reasonOf('--permission-mode bypassPermissions')).toBe('permissions');
    expect(reasonOf('--Permission-Mode=plan')).toBe('permissions');
    expect(reasonOf('--allowed-tools Bash')).toBe('permissions');
    expect(reasonOf('--ALLOWEDTOOLS=Bash')).toBe('permissions');
    expect(reasonOf('-r')).toBe('conversation');
    expect(reasonOf('-r 1234')).toBe('conversation');
    expect(reasonOf('-c')).toBe('conversation');
    expect(reasonOf('-p')).toBe('exits');
    expect(reasonOf('-w')).toBe('conversation');
    expect(reasonOf('--no-verbose')).toBe('transport');
    expect(reasonOf('--no-session-persistence')).toBe('conversation');
  });

  it('gives each kind of refusal its own reason', () => {
    expect(reasonOf('--output-format=json')).toBe('transport');
    expect(reasonOf('--sdk-url=ws://x')).toBe('transport');
    expect(reasonOf('--continue')).toBe('conversation');
    expect(reasonOf('--worktree')).toBe('conversation');
    expect(reasonOf('--bg')).toBe('elsewhere');
    expect(reasonOf('--cloud')).toBe('elsewhere');
    expect(reasonOf('--version')).toBe('exits');
    expect(reasonOf('--dangerously-skip-permissions')).toBe('permissions');
    expect(reasonOf('--allow-dangerously-skip-permissions')).toBe('permissions');
    expect(reasonOf('--bare')).toBe('wiring');
    expect(reasonOf('--safe-mode')).toBe('wiring');
    expect(reasonOf('--remote-control')).toBe('setting');
    expect(reasonOf('--prompt-suggestions=false')).toBe('setting');
  });

  it('passes the options a person would reach for', () => {
    for (const line of [
      '--model opus',
      '--effort high',
      '--add-dir C:/other',
      '--append-system-prompt Be brief.',
      '--channels server:x',
      '--disallowedTools Bash',
      '--tools default',
      '--setting-sources user',
      '--restricted',
      '--debug hooks',
      '--plugin-dir C:/plugins/mine',
      '--chrome',
      '--brief',
      '--agent reviewer',
    ]) {
      expect(argOf(line), line).toBeDefined();
    }
  });

  // Issue 1984: Switchboard never sets fast mode itself (it only reads the
  // CLI's `fast_mode_state` for the footer badge), so there is nothing of its
  // own for `--fast-mode` to replace. Allowed on purpose.
  it('passes --fast-mode on purpose: Switchboard never sets fast mode itself', () => {
    expect(argOf('--fast-mode on')).toBe('--fast-mode=on');
    expect(argOf('--fast-mode=off')).toBe('--fast-mode=off');
    expect(DENIED_OPTIONS.has('--fast-mode')).toBe(false);
  });

  it('keys every entry in lower case, so a lookup by the lower-cased name finds it', () => {
    for (const name of DENIED_OPTIONS.keys()) expect(name).toBe(name.toLowerCase());
  });

  it('checks a set: the good lines become argv in order, the bad ones are listed with their reason', () => {
    const c = checkExtraArgs(['--model opus', '--resume abc', '  ', 'purge', '--brief']);
    expect(c.lines).toEqual(['--model opus', '--resume abc', 'purge', '--brief']);
    expect(c.argv).toEqual(['--model=opus', '--brief']);
    expect(c.usable).toEqual(['--model opus', '--brief']);
    expect(c.problems).toEqual([
      { line: '--resume abc', reason: 'conversation' },
      { line: 'purge', reason: 'not-an-option' },
    ]);
  });
});

describe('stored values (issue 1651)', () => {
  it('reads only strings out of whatever a hand-edited file holds', () => {
    expect(storedExtraArgLines(undefined)).toEqual([]);
    expect(storedExtraArgLines('--brief')).toEqual([]);
    expect(storedExtraArgLines(['--brief', 3, null, ' ', ' --chrome '])).toEqual(['--brief', '--chrome']);
  });
});

describe('naming the option the CLI refused (issue 1651)', () => {
  it("finds the line the CLI's error names (commander's own wording, measured on 2.1.337)", () => {
    const lines = ['--model opus', '--zz-not-real'];
    expect(refusedExtraArg(lines, "error: unknown option '--zz-not-real'\n")).toBe('--zz-not-real');
    expect(
      refusedExtraArg(['--effort extreme'], "error: option '--effort <level>' argument 'extreme' is invalid.")
    ).toBe('--effort extreme');
  });

  it('does not confuse one option for a longer one that starts the same way', () => {
    expect(refusedExtraArg(['--model x'], "error: unknown option '--model-x'")).toBeNull();
  });

  it('says nothing when the CLI named none of them, or said no error at all', () => {
    expect(refusedExtraArg(['--brief'], "error: unknown option '--other'")).toBeNull();
    expect(refusedExtraArg(['--brief'], 'some warning\n')).toBeNull();
    expect(refusedExtraArg(['--brief'], '')).toBeNull();
  });
});
