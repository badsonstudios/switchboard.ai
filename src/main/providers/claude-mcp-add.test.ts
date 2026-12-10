// Which route an MCP add takes (#1629): stdin on a CLI that reads it, the #714
// argv route otherwise, and one fallback when the stdin route is unavailable.
//
// The CLI's words used as fixtures are the real ones, captured from the PATH
// CLI 2.1.337 on 2026-12-09 (`spike/probes/1629/`).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { McpAddRequest, McpMutationResult } from '../../shared/mcp';

const calls: Array<{ args: readonly string[]; opts: Record<string, unknown> }> = [];
let answers: McpMutationResult[] = [];

vi.mock('./claude-mcp-cli', () => ({
  runMcp: (_folder: string, args: readonly string[], opts: Record<string, unknown> = {}) => {
    calls.push({ args, opts });
    return Promise.resolve(answers.shift() ?? { ok: true });
  },
}));

import { addMcpServer, routeUnavailable, SESSION_GUARD_ENV, withJsonSpellings } from './claude-mcp-add';

const SECRET = 'sk-live-NEVER-ON-ARGV';
const REQ: McpAddRequest = {
  name: 'sentry',
  scope: 'project',
  transport: 'stdio',
  target: 'npx',
  args: ['-y', 'server'],
  env: [{ key: 'API_KEY', value: SECRET }],
};
const WEB: McpAddRequest = {
  name: 'corridor',
  scope: 'local',
  transport: 'http',
  target: 'https://x.test/mcp',
  headers: [{ key: 'Authorization', value: `Bearer ${SECRET}` }],
};

const UNKNOWN = "error: unknown command 'add-json'";
const GUARD =
  'Reading the JSON from stdin is refused inside a Claude Code session, because its permission prompt would not show the server. Run the command outside the session.';
const failed = (detail: string): McpMutationResult => ({ ok: false, reason: 'cli-failed', detail });

const version = (v: string | undefined) => () => Promise.resolve(v);

beforeEach(() => {
  calls.length = 0;
  answers = [];
});

describe('the route, by CLI version', () => {
  it('sends the definition over stdin on a CLI that reads it', async () => {
    expect(await addMcpServer('/p', REQ, [SECRET], { cliVersion: version('2.1.337') })).toEqual({
      ok: true,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toEqual(['mcp', 'add-json', '-s', 'project', 'sentry', '-']);
    expect(JSON.parse(calls[0].opts.stdin as string)).toEqual({
      type: 'stdio',
      command: 'npx',
      args: ['-y', 'server'],
      env: { API_KEY: SECRET },
    });
  });

  it('takes stdin from exactly the first release that has it', async () => {
    await addMcpServer('/p', REQ, [SECRET], { cliVersion: version('2.1.327') });
    expect(calls[0].args[1]).toBe('add-json');
  });

  it('keeps every secret off the argv on the stdin route, for both kinds of server', async () => {
    for (const req of [REQ, WEB]) {
      calls.length = 0;
      await addMcpServer('/p', req, [SECRET], { cliVersion: version('2.1.337') });
      expect(calls[0].args.join(' ')).not.toContain(SECRET);
    }
  });

  it('removes the session-guard variable for the stdin child, and only that', async () => {
    await addMcpServer('/p', REQ, [SECRET], { cliVersion: version('2.1.337') });
    expect(SESSION_GUARD_ENV).toBe('CLAUDE_CODE_CHILD_SESSION');
    expect(calls[0].opts.env).toEqual({ CLAUDE_CODE_CHILD_SESSION: undefined });
  });

  it('still hands the secrets over for redaction on the stdin route', async () => {
    await addMcpServer('/p', REQ, [SECRET], { cliVersion: version('2.1.337') });
    expect(calls[0].opts.secrets).toEqual([SECRET]);
  });

  it('uses the argv route on an older CLI, which would parse the dash as JSON', async () => {
    await addMcpServer('/p', REQ, [SECRET], { cliVersion: version('2.1.326') });
    expect(calls).toHaveLength(1);
    expect(calls[0].args.slice(0, 2)).toEqual(['mcp', 'add']);
    expect(calls[0].opts).toEqual({ secrets: [SECRET] });
  });

  it('uses the argv route when the version could not be read', async () => {
    await addMcpServer('/p', REQ, [SECRET], { cliVersion: version(undefined) });
    expect(calls[0].args.slice(0, 2)).toEqual(['mcp', 'add']);
  });

  it('uses the argv route when asking for the version throws', async () => {
    await addMcpServer('/p', REQ, [SECRET], { cliVersion: () => Promise.reject(new Error('boom')) });
    expect(calls[0].args.slice(0, 2)).toEqual(['mcp', 'add']);
  });

  it('does not reject when the version reader throws synchronously', async () => {
    const throws = (): Promise<string | undefined> => {
      throw new Error('sync boom');
    };
    await expect(addMcpServer('/p', REQ, [SECRET], { cliVersion: throws })).resolves.toEqual({ ok: true });
    expect(calls[0].args.slice(0, 2)).toEqual(['mcp', 'add']);
  });
});

describe('the one fallback', () => {
  it('falls back to argv once when the CLI does not know add-json', async () => {
    answers = [failed(UNKNOWN), { ok: true }];
    expect(await addMcpServer('/p', REQ, [SECRET], { cliVersion: version('2.1.337') })).toEqual({
      ok: true,
    });
    expect(calls.map((c) => c.args[1])).toEqual(['add-json', 'add']);
  });

  it('does NOT fall back when the session guard refuses: that would put the secrets back on argv', async () => {
    // The guard variable is already removed, so a refusal here is a future CLI
    // declining on purpose. `mcp add` has no such guard, so a fallback would
    // succeed, quietly, with every value on the command line.
    answers = [failed(GUARD)];
    expect(await addMcpServer('/p', REQ, [SECRET], { cliVersion: version('2.1.337') })).toEqual(
      failed(GUARD)
    );
    expect(calls).toHaveLength(1);
  });

  it('returns the argv route’s answer when the fallback fails too, and never tries a third time', async () => {
    answers = [failed(UNKNOWN), failed('MCP server sentry already exists in .mcp.json')];
    expect(await addMcpServer('/p', REQ, [SECRET], { cliVersion: version('2.1.337') })).toEqual(
      failed('MCP server sentry already exists in .mcp.json')
    );
    expect(calls).toHaveLength(2);
  });

  it('does NOT fall back when the CLI refused the request itself', async () => {
    // "already exists" is the user's answer; on argv it would only say it twice
    for (const answer of [
      failed('MCP server sentry already exists in .mcp.json'),
      failed('Invalid configuration: command: expected string, received undefined'),
      { ok: false, reason: 'timeout' } as const,
      { ok: false, reason: 'no-cli' } as const,
    ]) {
      calls.length = 0;
      answers = [answer];
      expect(await addMcpServer('/p', REQ, [SECRET], { cliVersion: version('2.1.337') })).toEqual(answer);
      expect(calls).toHaveLength(1);
    }
  });
});

// #1747: a double quote in an env or header value travels fine as JSON on
// stdin (measured 2026-12-10, CLI 2.1.337), and cannot go on the command line.
describe('a double quote in a value, by route (#1747)', () => {
  const QUOTED: McpAddRequest = { ...REQ, env: [{ key: 'API_KEY', value: 'has"quote and "two" more' }] };
  const QUOTED_WEB: McpAddRequest = { ...WEB, headers: [{ key: 'Authorization', value: 'Bearer a"b"c' }] };

  it('goes over stdin intact, for both kinds of server', async () => {
    expect(await addMcpServer('/p', QUOTED, [], { cliVersion: version('2.1.337') })).toEqual({ ok: true });
    expect((JSON.parse(calls[0].opts.stdin as string) as { env: Record<string, string> }).env.API_KEY).toBe(
      'has"quote and "two" more'
    );
    calls.length = 0;
    expect(await addMcpServer('/p', QUOTED_WEB, [], { cliVersion: version('2.1.337') })).toEqual({ ok: true });
    expect(
      (JSON.parse(calls[0].opts.stdin as string) as { headers: Record<string, string> }).headers.Authorization
    ).toBe('Bearer a"b"c');
  });

  it('is refused on the command-line route, saying why, and nothing is run', async () => {
    for (const v of ['2.1.300', undefined]) {
      calls.length = 0;
      expect(await addMcpServer('/p', QUOTED, [], { cliVersion: version(v) })).toEqual({
        ok: false,
        reason: 'invalid',
        error: { field: 'env', code: 'double-quote-old-cli', at: 'API_KEY' },
      });
      expect(calls).toHaveLength(0);
    }
    expect(await addMcpServer('/p', QUOTED_WEB, [], { cliVersion: version('2.1.300') })).toEqual({
      ok: false,
      reason: 'invalid',
      error: { field: 'headers', code: 'double-quote-old-cli', at: 'Authorization' },
    });
    expect(calls).toHaveLength(0);
  });

  it('is refused on the fallback too, after the stdin route turned out to be unavailable', async () => {
    answers = [failed(UNKNOWN)];
    expect(await addMcpServer('/p', QUOTED, [], { cliVersion: version('2.1.337') })).toEqual({
      ok: false,
      reason: 'invalid',
      error: { field: 'env', code: 'double-quote-old-cli', at: 'API_KEY' },
    });
    // the stdin attempt, and no argv one
    expect(calls).toHaveLength(1);
    expect(calls[0].args[1]).toBe('add-json');
  });

  it('a value without a quote still takes the command-line route on an old CLI', async () => {
    await addMcpServer('/p', REQ, [SECRET], { cliVersion: version('2.1.300') });
    expect(calls).toHaveLength(1);
    expect(calls[0].args[1]).toBe('add');
  });
});

describe('routeUnavailable', () => {
  it('recognises the measured unknown-command sentence and nothing else', () => {
    expect(routeUnavailable(failed(UNKNOWN))).toBe(true);
    expect(routeUnavailable(failed(`${UNKNOWN} (Did you mean add?)`))).toBe(true);
    expect(routeUnavailable(failed(GUARD))).toBe(false);
    expect(routeUnavailable(failed("error: unknown command 'add-jsonx'"))).toBe(false);
    expect(routeUnavailable(failed('MCP server x already exists in .mcp.json'))).toBe(false);
    expect(routeUnavailable({ ok: true })).toBe(false);
  });
});

describe('withJsonSpellings', () => {
  it('adds the form a value takes inside the JSON, only when it differs', () => {
    const backslash = String.fromCharCode(92);
    const value = `pa${backslash}ss-word`;
    expect(withJsonSpellings(['plain-secret'])).toEqual(['plain-secret']);
    expect(withJsonSpellings([value])).toEqual([value, `pa${backslash}${backslash}ss-word`]);
  });

  it('is what the stdin route hands over for redaction', async () => {
    const backslash = String.fromCharCode(92);
    const value = `pa${backslash}ss-word`;
    await addMcpServer('/p', { ...REQ, env: [{ key: 'K', value }] }, [value], {
      cliVersion: version('2.1.337'),
    });
    expect(calls[0].opts.secrets).toEqual(withJsonSpellings([value]));
  });
});

describe('the log line', () => {
  it('names the route and the CLI version, and never a value from the request', async () => {
    const lines: unknown[] = [];
    const log = { info: (msg: string, fields?: Record<string, unknown>) => lines.push({ msg, fields }) };
    answers = [failed(UNKNOWN), { ok: true }];
    await addMcpServer('/p', REQ, [SECRET], { cliVersion: version('2.1.337'), log });
    await addMcpServer('/p', WEB, [SECRET], { cliVersion: version('2.1.337'), log });
    await addMcpServer('/p', REQ, [SECRET], { cliVersion: version('2.1.200'), log });
    expect(lines).toEqual([
      { msg: 'mcp add route', fields: { route: 'argv-fallback', cli: '2.1.337' } },
      { msg: 'mcp add route', fields: { route: 'stdin', cli: '2.1.337' } },
      { msg: 'mcp add route', fields: { route: 'argv', cli: '2.1.200' } },
    ]);
    expect(JSON.stringify(lines)).not.toContain(SECRET);
  });
});
