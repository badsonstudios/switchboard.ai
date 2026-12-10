// The `claude mcp` argv builders (#714).
//
// EVERY COMMAND LINE ASSERTED HERE WAS RUN AGAINST THE REAL CLI on 2026-08-26
// and did what it says. The `--` split in particular is not a guess: without
// it, `npx -y some-server` — the single most common install form there is —
// fails with `error: unknown option '-y'` from our own invocation.
//
// (If you re-probe these by hand, use bash. PowerShell 5.1 eats a bare `--`
// before the CLI sees it and makes the working form look broken.)
import { describe, it, expect } from 'vitest';
import {
  ADD_JSON_STDIN_MIN_CLI,
  RESET_APPROVALS_ARGS,
  buildAddArgs,
  buildAddJson,
  buildRemoveArgs,
  quotedValueIn,
  validateAdd,
  validateAddName,
  validateRemoveName,
  validateScope,
} from './mcp-args';
import type { McpAddRequest } from './mcp';

const NUL = String.fromCharCode(0);
const CR = String.fromCharCode(13);
const LF = String.fromCharCode(10);
const DEL = String.fromCharCode(127);

const stdio = (over: Partial<McpAddRequest> = {}): McpAddRequest => ({
  name: 'my-server',
  scope: 'local',
  transport: 'stdio',
  target: 'npx',
  args: ['-y', 'some-server'],
  ...over,
});

const remote = (over: Partial<McpAddRequest> = {}): McpAddRequest => ({
  name: 'sentry',
  scope: 'user',
  transport: 'http',
  target: 'https://mcp.sentry.dev/mcp',
  ...over,
});

describe('validateAddName', () => {
  it('takes the ordinary shape every published server uses', () => {
    for (const n of ['sentry', 'my-server', 'my_server', 'a.b.c', 'srv2', 'A1']) {
      expect(validateAddName(n), n).toBeNull();
    }
  });

  it('refuses an empty or non-string name', () => {
    expect(validateAddName('')).toEqual({ field: 'name', code: 'required' });
    expect(validateAddName(undefined)).toEqual({ field: 'name', code: 'required' });
    expect(validateAddName(42)).toEqual({ field: 'name', code: 'required' });
  });

  it('refuses a control character before it refuses the pattern', () => {
    // the more useful of two true messages
    expect(validateAddName('a' + LF + 'b')).toEqual({ field: 'name', code: 'control-character' });
    expect(validateAddName('a' + NUL)).toEqual({ field: 'name', code: 'control-character' });
    expect(validateAddName('a' + DEL)).toEqual({ field: 'name', code: 'control-character' });
  });

  it('refuses a name the CLI would read as one of its own options', () => {
    // commander sees `-s` / `--help` as options no matter how well the shell
    // layer escaped them — this is the SECOND parser, and only refusal helps
    for (const n of ['-s', '--help', '--', '-x']) {
      expect(validateAddName(n), n).toEqual({ field: 'name', code: 'looks-like-a-flag' });
    }
  });

  it('refuses __proto__, because the leading character class excludes _', () => {
    expect(validateAddName('__proto__')).toEqual({ field: 'name', code: 'format' });
  });

  it('refuses a space, a slash and the shell metacharacters', () => {
    for (const n of ['my server', 'a/b', 'a&b', 'a%b']) {
      expect(validateAddName(n), n).toEqual({ field: 'name', code: 'format' });
    }
  });

  it('gives a quote its OWN message rather than the generic one', () => {
    // the charset would have caught it as `format` — "that is not a valid
    // value" — but the manual promises the specific explanation for a quote,
    // and every other field delivers it
    expect(validateAddName('a"b')).toEqual({ field: 'name', code: 'double-quote' });
  });

  it('caps the length', () => {
    expect(validateAddName('a'.repeat(64))).toBeNull();
    expect(validateAddName('a'.repeat(65))).toEqual({ field: 'name', code: 'too-long' });
  });
});

describe('validateRemoveName', () => {
  it('is LAX where add is strict — a row we read is a row we can delete', () => {
    // none of these could be CREATED through the form; all of them can exist in
    // a config file somebody else wrote, and a manager that cannot remove them
    // is one that can get you into a state it cannot get you out of
    for (const n of ['my server', '__proto__', 'a/b', 'a&b', 'ünïcode', 'x'.repeat(200)]) {
      expect(validateRemoveName(n), n).toBeNull();
    }
  });

  it('still refuses the two the CLI genuinely cannot take', () => {
    expect(validateRemoveName('-x')).toEqual({ field: 'name', code: 'looks-like-a-flag' });
    expect(validateRemoveName('a' + CR)).toEqual({ field: 'name', code: 'control-character' });
    expect(validateRemoveName('')).toEqual({ field: 'name', code: 'required' });
  });
});

describe('validateScope', () => {
  it('takes the three the CLI spells', () => {
    expect(validateScope('project')).toBeNull();
    expect(validateScope('local')).toBeNull();
    expect(validateScope('user')).toBeNull();
  });

  it('refuses anything else, including a plausible near-miss', () => {
    for (const s of ['global', 'Local', '', undefined, null, 4]) {
      expect(validateScope(s)).toEqual({ field: 'scope', code: 'format' });
    }
  });
});

describe('validateAdd — stdio', () => {
  it('accepts the documented npx form', () => {
    expect(validateAdd(stdio())).toBeNull();
  });

  it('accepts a child argument that starts with a dash — that is what `--` is for', () => {
    expect(validateAdd(stdio({ args: ['-y', '--port', '8080', '--'] }))).toBeNull();
  });

  it('refuses a control character in a child argument', () => {
    expect(validateAdd(stdio({ args: ['ok', 'bad' + NUL] }))).toEqual({
      field: 'args',
      code: 'control-character',
      at: '1',
    });
  });

  it('refuses a command that would be read as an option', () => {
    expect(validateAdd(stdio({ target: '--version' }))).toEqual({
      field: 'target',
      code: 'looks-like-a-flag',
    });
  });

  it('requires a command', () => {
    expect(validateAdd(stdio({ target: '' }))).toEqual({ field: 'target', code: 'required' });
  });

  it('takes a POSIX env name and refuses anything else', () => {
    expect(validateAdd(stdio({ env: [{ key: 'API_KEY', value: 'sk-live-1' }] }))).toBeNull();
    expect(validateAdd(stdio({ env: [{ key: '1BAD', value: 'x' }] }))).toEqual({
      field: 'env',
      code: 'format',
      at: '0',
    });
    expect(validateAdd(stdio({ env: [{ key: 'A B', value: 'x' }] }))).toEqual({
      field: 'env',
      code: 'format',
      at: '0',
    });
  });

  // ── It cannot THROW, because a throw here rejects the channel ─────────────
  //
  // This runs on a payload that crossed the IPC boundary, so it may be any
  // shape at all. `broker.handle` does not catch a handler throw, so a
  // `TypeError` in a `for…of` would REJECT `mcp:add` — and the whole family's
  // contract is that it resolves a verdict. The renderer happened to swallow
  // it, which is exactly how this would have gone unnoticed.
  describe('a hostile payload shape is refused, never thrown on', () => {
    const shapes: Array<[string, Partial<McpAddRequest>]> = [
      ['args as an object', { args: {} as unknown as string[] }],
      ['args as a number', { args: 42 as unknown as string[] }],
      ['env as an object', { env: {} as unknown as McpAddRequest['env'] }],
      ['env holding null', { env: [null] as unknown as McpAddRequest['env'] }],
      ['env holding a string', { env: ['A=1'] as unknown as McpAddRequest['env'] }],
      ['env with a non-string key', { env: [{ key: 7, value: 'x' }] as unknown as McpAddRequest['env'] }],
    ];
    for (const [label, over] of shapes) {
      it(label, () => {
        let result: unknown;
        expect(() => {
          result = validateAdd(stdio(over));
        }).not.toThrow();
        expect(result).not.toBeNull();
      });
    }

    it('headers too, on the remote branch', () => {
      for (const headers of [{}, [null], ['A: b'], [{ key: 1, value: 'x' }]]) {
        let result: unknown;
        expect(() => {
          result = validateAdd(remote({ headers: headers as unknown as McpAddRequest['headers'] }));
        }, JSON.stringify(headers)).not.toThrow();
        expect(result).not.toBeNull();
      }
    });
  });

  it('refuses a newline in an env VALUE', () => {
    expect(validateAdd(stdio({ env: [{ key: 'K', value: 'a' + LF + 'b' }] }))).toEqual({
      field: 'env',
      code: 'control-character',
      at: 'K',
    });
  });

  it('lets an env value carry the punctuation a real secret has', () => {
    expect(validateAdd(stdio({ env: [{ key: 'K', value: 'sk-live_a/b+c=d&e%f!g!' }] }))).toBeNull();
  });
});

// ── The double quote, which is refused everywhere (#714 review) ─────────────
//
// NOT FUSSINESS — a measured platform limit. On Windows the CLI is a `.cmd`
// shim, so arguments are parsed twice and the two parsers disagree about how an
// embedded quote is spelled: `\"` is what the CLI wants and is a live injection
// in cmd.exe (`a"&echo X` ran `echo X` against the real `claude.cmd`), while
// `""` is inert in cmd.exe and reaches the CLI MERGED with the following
// argument (`-- node 'q"uote' 'plain'` arrived as one argument). No spelling is
// both safe and faithful.
//
// Refused on EVERY platform on purpose: a config that is valid on Linux and
// impossible on Windows is a worse trade than one rule that holds everywhere.
describe('a double quote is refused, not escaped', () => {
  it('in a child argument', () => {
    expect(validateAdd(stdio({ args: ['ok', 'q"uote'] }))).toEqual({
      field: 'args',
      code: 'double-quote',
      at: '1',
    });
  });

  it('in the command', () => {
    expect(validateAdd(stdio({ target: 'a"b' }))).toEqual({
      field: 'target',
      code: 'double-quote',
    });
  });

  it('in an env value — including the breakout payload itself', () => {
    expect(validateAdd(stdio({ env: [{ key: 'K', value: 'a"&echo X' }] }))).toEqual({
      field: 'env',
      code: 'double-quote',
      at: 'K',
    });
  });

  it('in a header value', () => {
    expect(validateAdd(remote({ headers: [{ key: 'A', value: 'x"y' }] }))).toEqual({
      field: 'headers',
      code: 'double-quote',
      at: 'A',
    });
  });

  it('and in a name we are about to remove — but ONLY on Windows', () => {
    // THE ASYMMETRY IS THE POINT. `DOUBLE_QUOTE`'s "refuse everywhere" argument
    // is about what we WRITE: a config valid on Linux and impossible on Windows
    // is a worse trade than one rule. Deleting is the other way round — off
    // Windows `execSpec` delivers `a"b` perfectly well, and refusing there
    // would list a server and then decline to remove it, which is exactly the
    // state-you-cannot-get-out-of this function's laxity exists to prevent.
    expect(validateRemoveName('a"b', 'win32')).toEqual({ field: 'name', code: 'double-quote' });
    expect(validateRemoveName('a"b', 'linux')).toBeNull();
    expect(validateRemoveName('a"b', 'darwin')).toBeNull();
  });

  it('and a name we are about to create, on every platform', () => {
    // creating is the case the everywhere-rule is actually about
    expect(validateAddName('a"b')).toEqual({ field: 'name', code: 'double-quote' });
  });
});

// ── ...except in a VALUE that goes privately, as JSON on stdin (#1747) ───────
//
// Measured 2026-12-10 against the PATH CLI 2.1.337: `mcp add-json … -` wrote
// an env value and a header value with quotes in them into `.mcp.json` exactly
// as given. The route is picked in main at Add time, so the form and `mcp:add`
// let values through (`quotesInValues`) and main's command-line route refuses
// them with `quotedValueIn`.
describe('a double quote in an env or header value, by route (#1747)', () => {
  const opts = { quotesInValues: true };

  it('is accepted in an env value and a header value when values go privately', () => {
    expect(validateAdd(stdio({ env: [{ key: 'K', value: 'a"b "c"' }] }), opts)).toBeNull();
    expect(validateAdd(remote({ headers: [{ key: 'Authorization', value: 'Bearer a"b' }] }), opts)).toBeNull();
  });

  it('...and reaches the stdin JSON intact', () => {
    const req = stdio({ env: [{ key: 'K', value: 'a"b "c"' }] });
    const parsed = JSON.parse(buildAddJson(req).stdin) as { env: Record<string, string> };
    expect(parsed.env.K).toBe('a"b "c"');
    const web = remote({ headers: [{ key: 'Authorization', value: 'Bearer a"b' }] });
    const back = JSON.parse(buildAddJson(web).stdin) as { headers: Record<string, string> };
    expect(back.headers.Authorization).toBe('Bearer a"b');
    // and never onto the argv
    expect(buildAddJson(req).argv.join(' ')).not.toContain('"');
  });

  it('is still refused, with the old code, without the option', () => {
    expect(validateAdd(stdio({ env: [{ key: 'K', value: 'a"b' }] }))?.code).toBe('double-quote');
    expect(validateAdd(remote({ headers: [{ key: 'A', value: 'x"y' }] }))?.code).toBe('double-quote');
  });

  it('the option relaxes ONLY values: names, the command or address and arguments still refuse one', () => {
    expect(validateAdd(stdio({ name: 'a"b' }), opts)?.code).toBe('double-quote');
    expect(validateAdd(stdio({ target: 'a"b' }), opts)?.code).toBe('double-quote');
    expect(validateAdd(stdio({ args: ['q"uote'] }), opts)?.code).toBe('double-quote');
    expect(validateAdd(remote({ target: 'https://x.example/"' }), opts)?.code).toBe('double-quote');
    // and every other value rule still holds
    expect(validateAdd(stdio({ env: [{ key: 'K', value: `a"${LF}b` }] }), opts)?.code).toBe(
      'control-character'
    );
  });

  it('quotedValueIn names the field and key the command-line route refuses', () => {
    expect(quotedValueIn(stdio({ env: [{ key: 'OK', value: 'v' }, { key: 'K', value: 'a"b' }] }))).toEqual({
      field: 'env',
      code: 'double-quote-old-cli',
      at: 'K',
    });
    expect(quotedValueIn(remote({ headers: [{ key: 'A', value: 'x"y' }] }))).toEqual({
      field: 'headers',
      code: 'double-quote-old-cli',
      at: 'A',
    });
    expect(quotedValueIn(stdio({ env: [{ key: 'K', value: 'plain' }] }))).toBeNull();
    // only the field the transport uses, as `validateAdd` reads it
    expect(quotedValueIn(stdio({ headers: [{ key: 'A', value: 'x"y' }] }))).toBeNull();
  });
});

describe('validateAdd — http and sse', () => {
  it('accepts an https endpoint', () => {
    expect(validateAdd(remote())).toBeNull();
    expect(validateAdd(remote({ transport: 'sse' }))).toBeNull();
  });

  it('accepts a url whose query has an ampersand — the case cmd.exe used to break', () => {
    expect(validateAdd(remote({ target: 'https://h.test/mcp?a=1&b=2' }))).toBeNull();
  });

  it('refuses a target that is not a url at all', () => {
    expect(validateAdd(remote({ target: 'not a url' }))).toEqual({
      field: 'target',
      code: 'format',
    });
  });

  it('refuses a scheme that is not http(s)', () => {
    for (const u of ['file:///etc/passwd', 'javascript:alert(1)', 'ftp://h/x']) {
      expect(validateAdd(remote({ target: u })), u).toEqual({ field: 'target', code: 'format' });
    }
  });

  it('takes a header token and refuses one that would split our encoding', () => {
    expect(validateAdd(remote({ headers: [{ key: 'Authorization', value: 'Bearer t' }] }))).toBeNull();
    // a colon in the NAME would produce `A: B: c`, which is a different header
    expect(validateAdd(remote({ headers: [{ key: 'A: B', value: 'c' }] }))).toEqual({
      field: 'headers',
      code: 'format',
      // the INDEX, not the key: a key that failed its own format check is not a
      // string worth echoing back into a message
      at: '0',
    });
  });

  it('refuses CRLF in a header value — the classic smuggling primitive', () => {
    expect(
      validateAdd(remote({ headers: [{ key: 'X', value: 'a' + CR + LF + 'Y: b' }] }))
    ).toEqual({ field: 'headers', code: 'control-character', at: 'X' });
  });
});

describe('buildAddArgs', () => {
  it('builds the probed stdio line, with the -- split', () => {
    expect(buildAddArgs(stdio())).toEqual([
      'mcp',
      'add',
      '-s',
      'local',
      '-t',
      'stdio',
      'my-server',
      '--',
      'npx',
      '-y',
      'some-server',
    ]);
  });

  // ── The one these tests got WRONG, and a live run caught ──────────────────
  //
  // `-e <env...>` and `-H <header...>` are VARIADIC: commander lets them eat
  // arguments until the next option or `--`. The tidy "all options, then all
  // positionals" order therefore feeds the SERVER NAME to `-e`:
  //
  //     error: Invalid environment variable format: my-server
  //
  // This file happily asserted that broken command line as correct, because a
  // unit test can only check the string we built against the string we meant.
  // Only the real CLI knows. Hence the live probe in the item.
  describe('the variadic trap', () => {
    it('puts the NAME before -e, where a variadic cannot swallow it', () => {
      const argv = buildAddArgs(stdio({ env: [{ key: 'API_KEY', value: 'x' }] }));
      expect(argv.indexOf('my-server')).toBeLessThan(argv.indexOf('-e'));
    });

    it('puts the URL before -H, for the same reason', () => {
      const argv = buildAddArgs(remote({ headers: [{ key: 'Authorization', value: 'B t' }] }));
      expect(argv.indexOf('https://mcp.sentry.dev/mcp')).toBeLessThan(argv.indexOf('-H'));
    });

    it('leaves nothing after the variadic run except the -- and the child argv', () => {
      // whatever follows `-e` must be either another `-e` pair or the `--`
      const argv = buildAddArgs(
        stdio({ env: [{ key: 'A', value: '1' }, { key: 'B', value: '2' }] })
      );
      const first = argv.indexOf('-e');
      const tail = argv.slice(first);
      expect(tail).toEqual(['-e', 'A=1', '-e', 'B=2', '--', 'npx', '-y', 'some-server']);
    });
  });

  it('puts the -- after the name and the env, before the command', () => {
    const argv = buildAddArgs(stdio());
    expect(argv[argv.indexOf('my-server') + 1]).toBe('--');
  });

  it('repeats -e once per variable, in the order they were typed', () => {
    const argv = buildAddArgs(
      stdio({
        env: [
          { key: 'API_KEY', value: 'sk-live-1' },
          { key: 'MODE', value: 'fast' },
        ],
      })
    );
    expect(argv.filter((a) => a === '-e')).toHaveLength(2);
    expect(argv.join(' ')).toContain('-e API_KEY=sk-live-1 -e MODE=fast');
  });

  it('builds the probed http line, with no -- and the url as a positional', () => {
    expect(buildAddArgs(remote())).toEqual([
      'mcp',
      'add',
      '-s',
      'user',
      '-t',
      'http',
      'sentry',
      'https://mcp.sentry.dev/mcp',
    ]);
  });

  it('encodes a header as `Name: value`, repeated', () => {
    const argv = buildAddArgs(
      remote({
        headers: [
          { key: 'Authorization', value: 'Bearer t' },
          { key: 'X-Team', value: 'core' },
        ],
      })
    );
    expect(argv.filter((a) => a === '-H')).toHaveLength(2);
    expect(argv).toContain('Authorization: Bearer t');
    expect(argv).toContain('X-Team: core');
  });

  it('never puts env on a remote server or headers on a stdio one', () => {
    expect(buildAddArgs(remote({ env: [{ key: 'K', value: 'v' }] }))).not.toContain('-e');
    expect(buildAddArgs(stdio({ headers: [{ key: 'K', value: 'v' }] }))).not.toContain('-H');
  });

  it('still emits the -- when a stdio server has no child arguments', () => {
    const argv = buildAddArgs(stdio({ target: 'node', args: [] }));
    expect(argv.slice(-3)).toEqual(['my-server', '--', 'node']);
  });
});

// #1629. Every shape asserted here was written by the real CLI 2.1.337 on
// 2026-12-09 (`spike/probes/1629/`), and the stdio and http shapes are the ones
// `mcp add` writes for the same request, so `.mcp.json` ends up the same
// whichever route ran.
describe('buildAddJson', () => {
  const SECRET = 'sk-live-NEVER-ON-ARGV';

  it('puts only the scope and the name on the command line, and asks for stdin', () => {
    const call = buildAddJson(
      stdio({ scope: 'project', env: [{ key: 'API_KEY', value: SECRET }] })
    );
    expect(call.argv).toEqual(['mcp', 'add-json', '-s', 'project', 'my-server', '-']);
  });

  it('keeps every env and header VALUE off the argv', () => {
    const local = buildAddJson(stdio({ env: [{ key: 'API_KEY', value: SECRET }] }));
    const web = buildAddJson(remote({ headers: [{ key: 'Authorization', value: `Bearer ${SECRET}` }] }));
    for (const call of [local, web]) {
      expect(call.argv.join(' ')).not.toContain(SECRET);
      expect(call.stdin).toContain(SECRET);
    }
  });

  it('writes a stdio server the way `mcp add` does: type, command, args, env', () => {
    const call = buildAddJson(stdio({ env: [{ key: 'API_KEY', value: SECRET }] }));
    expect(JSON.parse(call.stdin)).toEqual({
      type: 'stdio',
      command: 'npx',
      args: ['-y', 'some-server'],
      env: { API_KEY: SECRET },
    });
  });

  it('writes empty args and env rather than leaving them out, as `mcp add` does', () => {
    expect(JSON.parse(buildAddJson(stdio({ target: 'node', args: undefined })).stdin)).toEqual({
      type: 'stdio',
      command: 'node',
      args: [],
      env: {},
    });
  });

  it('writes an http or sse server as type, url and headers', () => {
    const call = buildAddJson(
      remote({ transport: 'sse', headers: [{ key: 'Authorization', value: `Bearer ${SECRET}` }] })
    );
    expect(JSON.parse(call.stdin)).toEqual({
      type: 'sse',
      url: 'https://mcp.sentry.dev/mcp',
      headers: { Authorization: `Bearer ${SECRET}` },
    });
  });

  it('leaves headers out when there are none, as `mcp add` does', () => {
    expect(JSON.parse(buildAddJson(remote()).stdin)).toEqual({
      type: 'http',
      url: 'https://mcp.sentry.dev/mcp',
    });
  });

  it('never puts env on a remote server or headers on a stdio one', () => {
    expect(JSON.parse(buildAddJson(remote({ env: [{ key: 'K', value: 'v' }] })).stdin)).not.toHaveProperty(
      'env'
    );
    expect(
      JSON.parse(buildAddJson(stdio({ headers: [{ key: 'K', value: 'v' }] })).stdin)
    ).not.toHaveProperty('headers');
  });

  it('keeps a variable called __proto__ as a variable', () => {
    // `ENV_KEY` allows the name, and assigning it into `{}` would set the
    // prototype instead, which JSON.stringify drops without a word.
    const call = buildAddJson(stdio({ env: [{ key: '__proto__', value: 'v1' }] }));
    expect(call.stdin).toContain('"__proto__":"v1"');
  });

  it('keeps a header called __proto__ as a header', () => {
    const call = buildAddJson(remote({ headers: [{ key: '__proto__', value: 'v1' }] }));
    expect(call.stdin).toContain('"__proto__":"v1"');
  });

  it('round-trips non-ASCII text and a backslash exactly', () => {
    const backslash = String.fromCharCode(92);
    const value = `clé-${backslash}-日本-🔑`;
    const call = buildAddJson(stdio({ env: [{ key: 'K', value }] }));
    expect((JSON.parse(call.stdin) as { env: Record<string, string> }).env.K).toBe(value);
  });

  it('keeps the last value of a repeated key, as a repeated -e does', () => {
    const call = buildAddJson(
      stdio({
        env: [
          { key: 'K', value: 'first' },
          { key: 'K', value: 'second' },
        ],
      })
    );
    expect((JSON.parse(call.stdin) as { env: unknown }).env).toEqual({ K: 'second' });
  });

  it('names the release that first reads the JSON from stdin', () => {
    expect(ADD_JSON_STDIN_MIN_CLI).toBe('2.1.327');
  });
});

describe('buildRemoveArgs', () => {
  it('always passes the row’s own scope', () => {
    expect(buildRemoveArgs('sentry', 'project')).toEqual([
      'mcp',
      'remove',
      'sentry',
      '-s',
      'project',
    ]);
  });

  it('never omits -s — a scopeless remove deletes whichever scope has it', () => {
    // the pane lists one name twice when two scopes define it (on purpose), so
    // "whichever" would be the wrong row about half the time
    expect(buildRemoveArgs('github', 'local')).toContain('-s');
  });
});

describe('RESET_APPROVALS_ARGS', () => {
  it('takes no arguments — no name, no scope', () => {
    expect(RESET_APPROVALS_ARGS).toEqual(['mcp', 'reset-project-choices']);
    expect(RESET_APPROVALS_ARGS).not.toContain('-s');
  });
});
