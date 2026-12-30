import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { registerReportIpc } from './report-ipc';
import { credentialStoreTokenFrom, type TokenSource } from '../update/token';
import type { IpcBroker } from '../ipc/broker';
import type { SecretStore } from '../secrets/store';
import type { Logger } from '../log/logger';
import type { BundleDeps } from './bundle';
import type { CreateIssueDeps, CreateIssueResult } from './github-issue';
import {
  GITHUB_TOKEN_SECRET_KEY,
  REPORT_REPO,
  mayHaveBeenFiled,
  type ReportProblem,
  type ReportResult,
  type ReportStatus,
  type ReportWriteResult,
} from '../../shared/diagnostics';
import { UNKNOWN_BUILD_IDENTITY } from '../../shared/build-identity';
import { MAX_ISSUE_URL_CHARS } from '../../shared/feedback';
import { tempDir, cleanupTempDirs } from '../../test-temp-dirs';

afterEach(() => cleanupTempDirs());

/** captures what `registerReportIpc` registers so a test can call it */
function fakeBroker() {
  const handlers = new Map<string, (e: unknown, ...args: unknown[]) => unknown>();
  const broker = {
    handle: (channel: string, fn: (e: unknown, ...args: unknown[]) => unknown) => {
      handlers.set(channel, fn);
    },
  } as unknown as IpcBroker;
  return {
    broker,
    submit: (draft: unknown) => handlers.get('diag:submit')?.(null, draft) as Promise<ReportResult>,
    cancel: () => handlers.get('diag:cancel')?.(null),
    status: () => handlers.get('diag:reportStatus')?.(null) as Promise<ReportStatus>,
    setToken: (v: unknown) =>
      handlers.get('diag:setGitHubToken')?.(null, v) as Promise<ReportWriteResult>,
  };
}

function harness(
  opts: {
    issue?: CreateIssueResult;
    ghToken?: string | null;
    storeAvailable?: boolean;
    /** make the store REFUSE writes, as a machine with no keyring does */
    writeOk?: boolean;
    outDirIsAFile?: boolean;
    tokenSources?: () => TokenSource[];
    programs?: () => Promise<Record<string, unknown>>;
  } = {}
) {
  const root = tempDir('sb-report-ipc-');
  const logsDir = path.join(root, 'logs');
  fs.mkdirSync(logsDir, { recursive: true });
  fs.writeFileSync(path.join(logsDir, 'switchboard.log'), '{"msg":"hello"}\n');

  const outDir = path.join(root, 'out');
  if (opts.outDirIsAFile) fs.writeFileSync(outDir, 'blocked');

  const bundleDeps = (): BundleDeps => ({
    logsDir,
    userDataDir: root,
    outDir,
    version: '0.8.90',
    identity: UNKNOWN_BUILD_IDENTITY,
    uptimeMs: 1000,
    now: () => new Date('2026-09-18T14:32:00Z'),
  });

  // Captured as consts, and asserted on as consts: reading a mock back off the
  // object it lives on (`h.sh.openExternal`) is an unbound method reference.
  const showItemInFolder = vi.fn<(p: string) => void>();
  const openExternal = vi.fn<(url: string) => Promise<void>>(() => Promise.resolve());
  const fileIssue = vi.fn<(d: CreateIssueDeps) => Promise<CreateIssueResult>>(() =>
    Promise.resolve(opts.issue ?? { ok: true, url: 'https://github.com/o/r/issues/9', number: 9 })
  );

  // A REAL little store, not constant answers. `has()` used to be a fixed
  // boolean, which meant the "it stored the token" test would have passed with
  // `set` never called at all.
  const stored = new Map<string, string>();
  if (opts.ghToken) stored.set(GITHUB_TOKEN_SECRET_KEY, opts.ghToken);
  const setSecret = vi.fn<(k: string, v: string) => boolean>((k, v) => {
    if (opts.writeOk === false) return false;
    stored.set(k, v);
    return true;
  });
  const clearSecret = vi.fn<(k: string) => boolean>((k) => {
    stored.delete(k);
    return true;
  });
  const secrets = {
    available: () => opts.storeAvailable ?? true,
    has: (k: string) => stored.has(k),
    get: (k: string) => stored.get(k) ?? null,
    set: setSecret,
    clear: clearSecret,
  } as unknown as SecretStore;

  const info = vi.fn();
  const warn = vi.fn();
  const log = {
    debug: vi.fn(),
    info,
    warn,
    error: vi.fn(),
    child: vi.fn(),
  } as unknown as Logger;

  const f = fakeBroker();
  const { quitting } = registerReportIpc({
    broker: f.broker,
    log,
    secrets,
    bundleDeps,
    sh: { showItemInFolder, openExternal },
    fileIssue,
    ...(opts.programs ? { programs: opts.programs } : {}),
    // THE CREDENTIAL STORE SOURCE ONLY — deliberately never `ghCliToken`.
    // Without this the chain falls through to the real one and the suite shells
    // out to `gh auth token` on whoever's machine is running it: slow, a live
    // read of a real credential store, and green for the wrong reason on any
    // machine where `gh` happens to be signed in.
    tokenSources: opts.tokenSources ?? (() => [credentialStoreTokenFrom(secrets)]),
  });
  return {
    ...f,
    quitting,
    showItemInFolder,
    openExternal,
    setSecret,
    clearSecret,
    fileIssue,
    stored,
    root,
    info,
    warn,
  };
}

describe('diag:submit — the guard', () => {
  it('refuses a report with no subject, and builds nothing', async () => {
    const h = harness();
    const r = await h.submit({ subject: '   ', description: 'x', destination: 'github' });
    expect(r.problem).toBe('empty-subject');
    expect(r.bundle.path).toBeNull();
    expect(h.fileIssue).not.toHaveBeenCalled();
  });
});

describe('diag:submit — the zip is always written and always revealed', () => {
  it.each(['zip', 'github'] as const)(
    'reveals the bundle for the %s destination',
    async (destination) => {
      // The fail-open half: whatever the network does next, the evidence is on
      // disk and the user is looking at it.
      const h = harness();
      const r = await h.submit({ subject: 's', description: 'd', destination });
      expect(r.bundle.ok).toBe(true);
      expect(h.showItemInFolder).toHaveBeenCalledWith(r.bundle.path);
    }
  );

  it('files the issue even when the zip could not be written', async () => {
    // Refusing here would lose the user's typed description as well as the
    // logs, and the inline diagnostics are most of the value anyway.
    const h = harness({ outDirIsAFile: true });
    const r = await h.submit({ subject: 's', description: 'd', destination: 'github' });
    expect(r.bundle.ok).toBe(false);
    expect(h.fileIssue).toHaveBeenCalled();
    expect(r.ok).toBe(true);
  });
});

describe('diag:submit — destinations', () => {
  it('github: posts the subject as the title and answers with the issue', async () => {
    const h = harness();
    const r = await h.submit({
      subject: 'CPU pegged',
      description: 'the fans spun up',
      destination: 'github',
    });
    expect(r.url).toBe('https://github.com/o/r/issues/9');
    expect(r.number).toBe(9);

    const arg = h.fileIssue.mock.calls[0][0];
    expect(arg.title).toBe('CPU pegged');
    expect(arg.body).toContain('the fans spun up');
    // the honest sentence about attachments travels with every issue
    expect(arg.body).toContain('not attached');
  });

  it('github: the performance numbers reach the issue body (#927)', async () => {
    const h = harness();
    await h.submit({
      subject: 's',
      description: 'd',
      destination: 'github',
      perf: {
        interactions: [{ name: 'keystroke', count: 20, p50: 8, p95: 400, worst: 400 }],
        longTasks: { count: 3, totalMs: 295, worstMs: 180 },
        detail: null,
        loop: { p50: 1.2, p99: 48, maxMs: 310 },
      },
    });
    const body = h.fileIssue.mock.calls[0][0].body;
    expect(body).toContain('### Responsiveness');
    expect(body).toContain('keystroke');
  });

  it('github: a hostile perf payload is REBUILT, not posted (#927)', async () => {
    // The one path in the app where local data leaves the machine on purpose,
    // so the draft crosses the same trust boundary as everything else the
    // renderer sends. `sanitizeSummary` rebuilds field by field.
    const h = harness();
    await h.submit({
      subject: 's',
      description: 'd',
      destination: 'github',
      perf: {
        prompt: 'the secret project plan',
        interactions: [
          { name: '/home/dan/secret-project.ts', count: 1, p50: 1, p95: 1, worst: 1 },
        ],
      },
    });
    const body = h.fileIssue.mock.calls[0][0].body;
    expect(body).not.toContain('secret');
    expect(body).not.toContain('project plan');
  });

  it('github: a report with NO perf still files, and says the section is missing (#927)', async () => {
    // Fail-open. A report about the app feeling slow is the last thing that
    // should be lost to a failure in the code that measures slowness.
    const h = harness();
    const r = await h.submit({ subject: 's', description: 'd', destination: 'github' });
    expect(r.ok).toBe(true);
    expect(h.fileIssue.mock.calls[0][0].body).toMatch(/Not collected/);
  });

  it('github: a refusal is reported WITH the bundle still on disk, and opens no browser', async () => {
    // A token GitHub REFUSED is its own fact with its own sentence; quietly
    // switching to the browser would hide a credential the user may want to fix.
    const h = harness({ issue: { ok: false, url: null, number: null, problem: 'auth' } });
    const r = await h.submit({ subject: 's', description: 'd', destination: 'github' });
    expect(r.ok).toBe(false);
    expect(r.problem).toBe('auth');
    expect(r.bundle.path).not.toBeNull();
    expect(h.openExternal).not.toHaveBeenCalled();
  });

  it("github with NO credential: opens GitHub's pre-filled form and reveals the zip (#1494)", async () => {
    const h = harness({ issue: { ok: false, url: null, number: null, problem: 'no-token' } });
    const r = await h.submit({
      subject: 'CPU pegged',
      description: 'the fans spun up',
      destination: 'github',
    });
    // a success the dialog can close on — and NO url, because main already
    // opened the form and the dialog opens any url it is handed
    expect(r).toMatchObject({ ok: true, destination: 'github', url: null, number: null });
    expect(r.problem).toBeUndefined();
    expect(h.showItemInFolder).toHaveBeenCalledWith(r.bundle.path);

    expect(h.openExternal).toHaveBeenCalledTimes(1);
    const url = h.openExternal.mock.calls[0][0];
    expect(url.startsWith(`https://github.com/${REPORT_REPO}/issues/new?`)).toBe(true);
    expect(url).not.toContain('api.github.com');
    expect(url.length).toBeLessThanOrEqual(MAX_ISSUE_URL_CHARS);
    const body = decodeURIComponent(url.split('&body=')[1]);
    expect(decodeURIComponent(url.split('&body=')[0])).toContain('title=CPU pegged');
    expect(body).toContain('the fans spun up');
    // a URL cannot carry the zip, so the body says to drag it on, and where it is
    expect(body).toContain('drag the diagnostic zip onto this issue');
    // by its file name: the folder it is in names the user, and the issue is public
    expect(body).toContain(path.basename(r.bundle.path!));
    expect(body).not.toContain(path.dirname(r.bundle.path!));
    expect(body).toContain('### Build and machine');
  });

  it('github with no credential: logs the size of the hand-off, never the words', async () => {
    const h = harness({ issue: { ok: false, url: null, number: null, problem: 'no-token' } });
    await h.submit({ subject: 'Secret plan', description: 'a private idea', destination: 'github' });
    const logged = JSON.stringify([h.info.mock.calls, h.warn.mock.calls]);
    expect(logged).toContain('report handed to the browser');
    expect(logged).not.toContain('Secret plan');
    expect(logged).not.toContain('private idea');
  });

  it('github with no credential: a browser that will not open is a FAILURE (#896)', async () => {
    // The dialog closes on success, so reporting ok here would close it on
    // words that went nowhere.
    const h = harness({ issue: { ok: false, url: null, number: null, problem: 'no-token' } });
    h.openExternal.mockImplementationOnce(() => Promise.reject(new Error('no handler')));
    const r = await h.submit({ subject: 's', description: 'd', destination: 'github' });
    expect(r.ok).toBe(false);
    expect(r.problem).toBe('browser-failed');
    // and the zip is still on disk and shown — the fail-open half
    expect(h.showItemInFolder).toHaveBeenCalled();
  });

  it('github with no credential: a description too long for a link is NOT cut, and opens nothing', async () => {
    const h = harness({ issue: { ok: false, url: null, number: null, problem: 'no-token' } });
    const r = await h.submit({ subject: 's', description: 'word '.repeat(3000), destination: 'github' });
    expect(r.ok).toBe(false);
    expect(r.problem).toBe('too-long');
    expect(h.openExternal).not.toHaveBeenCalled();
    expect(r.bundle.path).not.toBeNull();
  });

  it('zip: builds and reveals, and calls nothing out', async () => {
    const h = harness();
    const r = await h.submit({ subject: 's', description: 'd', destination: 'zip' });
    expect(r.ok).toBe(true);
    expect(h.fileIssue).not.toHaveBeenCalled();
    expect(h.openExternal).not.toHaveBeenCalled();
  });

  it.each(['nonsense', 'email'])(
    'the %s destination falls back to zip rather than guessing github',
    async (destination) => {
      // It arrives over IPC, so it is untrusted input; the safe default is the
      // one that sends nothing anywhere. `'email'` is what a renderer from
      // before #1494 may still send — no mail app opens for it any more.
      const h = harness();
      const r = await h.submit({ subject: 's', description: 'd', destination });
      expect(r.destination).toBe('zip');
      expect(r.ok).toBe(true);
      expect(h.fileIssue).not.toHaveBeenCalled();
      expect(h.openExternal).not.toHaveBeenCalled();
    }
  );
});

describe('diag:submit: the programs running on the computer (issue 2448)', () => {
  it('the number and the most common names are in the ticket, an unknown name replaced', async () => {
    const h = harness({
      ghToken: 't',
      programs: () => Promise.resolve({ sysProcs: 812, sysEnumMs: 180, sysTop: { 'node.exe': 122, 'Malarkey.exe': 9 } }),
    });
    await h.submit({ subject: 's', description: 'd', destination: 'github' });
    const body = h.fileIssue.mock.calls[0][0].body;
    expect(body).toContain('programs:      812 running, counted in 180 ms; most common: node.exe 122, program 1 9');
    expect(body).not.toContain('Malarkey');
  });

  it('a list that did not come in time is said, and the report goes out', async () => {
    const h = harness({ ghToken: 't', programs: () => Promise.resolve({ sysEnumPendingMs: 10_004 }) });
    const r = await h.submit({ subject: 's', description: 'd', destination: 'github' });
    expect(r.ok).toBe(true);
    expect(h.fileIssue.mock.calls[0][0].body).toContain('programs:      not counted: the list did not come within 10 s');
  });

  it('is not asked for a report without a subject', async () => {
    const programs = vi.fn(() => Promise.resolve({}));
    await harness({ programs }).submit({ subject: ' ', description: 'd', destination: 'zip' });
    expect(programs).not.toHaveBeenCalled();
  });
});

describe('diag:cancel: what is not out yet stays in (issue 2448)', () => {
  const draft = { subject: 's', description: 'd', destination: 'github' };

  it('⭐ cancelled while the list is being made: nothing is built, shown or sent', async () => {
    let listed!: (f: Record<string, unknown>) => void;
    const h = harness({ ghToken: 't', programs: () => new Promise((resolve) => (listed = resolve)) });
    const sent = h.submit(draft);
    h.cancel();
    listed({ sysProcs: 3 });
    expect(await sent).toMatchObject({ ok: false, url: null, bundle: { path: null } });
    expect(h.fileIssue).not.toHaveBeenCalled();
    expect(h.openExternal).not.toHaveBeenCalled();
    expect(h.showItemInFolder).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(h.root, 'out'))).toBe(false);
  });

  it('cancelled while the zip is being made: nothing is shown or sent', async () => {
    const h = harness({ ghToken: 't' });
    const sent = h.submit(draft);
    await Promise.resolve(); // past the list, into the zip
    h.cancel();
    await sent;
    expect(h.fileIssue).not.toHaveBeenCalled();
    expect(h.showItemInFolder).not.toHaveBeenCalled();
  });

  it('cancelled while a GitHub sign-in is looked for: no browser opens', async () => {
    const h = harness();
    h.fileIssue.mockImplementation((d) => {
      h.cancel();
      expect(d.mayPost?.()).toBe(false);
      return Promise.resolve({ ok: false, url: null, number: null, problem: 'no-token' });
    });
    expect((await h.submit(draft)).ok).toBe(false);
    expect(h.openExternal).not.toHaveBeenCalled();
  });

  it('too late: an issue that was filed is told, so that it can be closed', async () => {
    const h = harness({ ghToken: 't' });
    h.fileIssue.mockImplementation(() => {
      h.cancel();
      return Promise.resolve({ ok: true, url: 'https://github.com/o/r/issues/9', number: 9 });
    });
    expect(await h.submit(draft)).toMatchObject({ ok: true, number: 9 });
  });

  /** the post leaves, the user cancels, and then `problem` is all there is */
  const leftThenCancelled = async (problem: ReportProblem) => {
    const h = harness({ ghToken: 't' });
    h.fileIssue.mockImplementation((d) => {
      expect(d.mayPost?.()).toBe(true);
      h.cancel();
      return Promise.resolve({ ok: false, url: null, number: null, problem });
    });
    const result = await h.submit(draft);
    const said = [...h.info.mock.calls, ...h.warn.mock.calls].map((c) => String(c[0]));
    return { result, said };
  };

  it('⭐ too late, and GitHub did not answer: never says that nothing was sent', async () => {
    for (const problem of ['network', 'refused'] as const) {
      const { result, said } = await leftThenCancelled(problem);
      expect(said).toContain('report cancelled too late, it is not known whether github has it');
      expect(said).not.toContain('report cancelled, nothing was sent');
      expect(result).toMatchObject({ ok: false, problem });
      expect(mayHaveBeenFiled(result.problem)).toBe(true);
    }
  });

  it('too late, and GitHub did not let it in: there is no issue, and the log says why', async () => {
    const { result, said } = await leftThenCancelled('auth');
    expect(said).toContain('report cancelled, github had refused it');
    expect(mayHaveBeenFiled(result.problem)).toBe(false);
  });

  it('does not wait for a slow list once it is cancelled', async () => {
    const h = harness({ programs: () => new Promise(() => {}) });
    const sent = h.submit(draft);
    h.cancel();
    expect((await sent).ok).toBe(false);
    expect(h.info).toHaveBeenCalledWith('report cancelled, nothing was sent');
  });

  it('a cancel with nothing on its way, or an earlier one, does not stop the next report', async () => {
    const h = harness({ ghToken: 't' });
    h.cancel();
    const first = h.submit(draft);
    h.cancel();
    const second = h.submit(draft);
    expect((await first).ok).toBe(false);
    expect((await second).ok).toBe(true);
    expect(h.fileIssue).toHaveBeenCalledTimes(1);
  });
});

describe('quitting while a report is being sent (issue 2448)', () => {
  const draft = { subject: 's', description: 'd', destination: 'github' };
  const said = (h: ReturnType<typeof harness>): string[] =>
    [...h.info.mock.calls, ...h.warn.mock.calls].map((c) => String(c[0])).filter((m) => /quit|closed|cancelled/.test(m));

  it('⭐ says once that it was not sent, and nothing goes out after that', async () => {
    let listed!: (f: Record<string, unknown>) => void;
    const h = harness({ ghToken: 't', programs: () => new Promise((resolve) => (listed = resolve)) });
    const sent = h.submit(draft);
    h.quitting();
    h.quitting(); // a Windows shutdown, and then the quit
    listed({ sysProcs: 3 });
    await sent;
    expect(said(h)).toEqual(['the app was closed while a report was being sent, it was not sent']);
    expect(h.fileIssue).not.toHaveBeenCalled();
  });

  it('says that it is not known, once the report has left', async () => {
    const h = harness({ ghToken: 't' });
    h.fileIssue.mockImplementation((d) => {
      d.mayPost?.();
      h.quitting();
      return Promise.resolve({ ok: false, url: null, number: null, problem: 'network' });
    });
    await h.submit(draft);
    expect(said(h)).toEqual(['the app was closed while a report was being sent, it is not known whether it went out']);
  });

  it('says nothing when no report is on its way', async () => {
    const h = harness({ ghToken: 't' });
    h.quitting();
    await h.submit(draft);
    h.quitting();
    expect(said(h)).toEqual([]);
  });
});

describe('the credential channels', () => {
  it('stores a token and reports it, without ever answering with a value', async () => {
    const h = harness();
    const r = await h.setToken('  ghp_secret  ');
    expect(h.setSecret).toHaveBeenCalledWith('github.token', 'ghp_secret');
    expect(r.ok).toBe(true);
    // true because the write really happened — the fake store is stateful, so
    // this fails if `set` is never called
    expect(r.status.tokenStored).toBe(true);
    expect(JSON.stringify(r)).not.toContain('ghp_secret');
  });

  it('reports a REFUSED write instead of letting it read as success', async () => {
    // A machine with no keyring, an over-long paste, a failed encrypt: the
    // store answers false, and the user must not be left believing otherwise.
    const h = harness({ writeOk: false });
    const r = await h.setToken('ghp_secret');
    expect(r.ok).toBe(false);
    expect(r.status.tokenStored).toBe(false);
  });

  it('an empty string FORGETS the token, matching push:setSecret', async () => {
    const h = harness({ ghToken: 'ghp_old' });
    const r = await h.setToken('   ');
    expect(h.clearSecret).toHaveBeenCalledWith('github.token');
    expect(h.setSecret).not.toHaveBeenCalled();
    expect(r.status.tokenStored).toBe(false);
  });

  it('reportStatus says a token is resolvable when the store holds one', async () => {
    const h = harness({ ghToken: 'ghp_from_store' });
    const s = await h.status();
    expect(s.canFileIssue).toBe(true);
    expect(s.tokenStored).toBe(true);
  });

  it('reportStatus says NO when nothing can supply one', async () => {
    // The inverse case, which could not exist while the chain fell through to
    // the real `gh`: on a machine where it is signed in, this would have been
    // green no matter what the credential store did.
    const h = harness({ tokenSources: () => [] });
    expect((await h.status()).canFileIssue).toBe(false);
  });

  it('a token source that throws is a source with no token, not a crash', async () => {
    const h = harness({
      tokenSources: () => [
        {
          id: 'broken',
          resolve: () => Promise.reject(new Error('keyring exploded')),
        },
      ],
    });
    expect((await h.status()).canFileIssue).toBe(false);
  });

  it('reportStatus reports a machine that cannot keep secrets at all', async () => {
    const h = harness({ storeAvailable: false });
    expect((await h.status()).storeAvailable).toBe(false);
  });
});
