// @vitest-environment jsdom
// The MCP Manager pane (#632, §5.17) — PR 1, read-only.
//
// The scope MODEL is `main/providers/claude-mcp-config.ts`'s and is tested there on real file
// fixtures; the health PARSER is `main/providers/claude-mcp-health.ts`'s. This file owns what
// only a mounted dialog can answer:
//
//   • the two-call shape — draw from the config, fill the status in after —
//     which is the whole reason `mcp:list` and `mcp:health` are separate
//     channels rather than one;
//   • the precedence between approval and health in the status column;
//   • that a scope we could not READ is said out loud beside the ones we could,
//     instead of looking like "you have none";
//   • and that a slow answer for the session you just LEFT never paints.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react';
import {
  McpManagerDialog,
  approvalSpeaks,
  authControls,
  failureMessage,
  rowStatus,
  runtimeStatus,
  toolPreview,
  controlFailure,
} from './McpManagerDialog';
import { initI18nForTests } from '../i18n/test-i18n';
import type {
  McpHealthWire,
  McpInventoryWire,
  McpMutationResult,
  McpReconnectResult,
  McpRuntimeServer,
  McpServerWire,
  McpStatusWire,
} from '../../../shared/mcp';
import type { ControlVerdict } from '../../../shared/control';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let host: HTMLDivElement;
let root: Root;

const server = (over: Partial<McpServerWire> & { name: string }): McpServerWire => ({
  scope: 'user',
  transport: 'stdio',
  approval: 'n/a',
  target: 'node',
  args: [],
  envKeys: [],
  headerKeys: [],
  source: 'C:/Users/x/.claude.json',
  ...over,
});

/** what the two channels answer, per test */
let listAnswer: (folder: string) => McpInventoryWire;
let healthAnswer: (folder: string) => McpHealthWire;
/**
 * What `mcp:status` answers (#729) — `null` means the channel is ABSENT.
 *
 * NULL IS THE DEFAULT ON PURPOSE. Every #632/#714 test above was written
 * against a pane that had only the config files, and that path still exists for
 * real (a suspended card, a Terminal session). Leaving the channel off by
 * default keeps those tests testing what they were written to test, and makes
 * every runtime-path test opt in visibly.
 */
let statusAnswer: ((folder: string, liveId: string) => McpStatusWire) | null;
/** how many times the pane asked — the assertion for the settle poll, kept out
 *  of `calls` so it cannot perturb the older order assertions */
let statusCalls: Array<{ folder: string; liveId: string }>;
/** resolves the health call by hand, so "before it lands" is a real state */
let releaseHealth: (() => void) | null = null;

/** every write call the pane made, in order — the assertion for "what did that
 *  button actually run" */
let calls: Array<{ channel: string; args: unknown[] }>;
/** what each write channel answers, per test */
let addAnswer: McpMutationResult;
let removeAnswer: McpMutationResult;
let resetAnswer: McpMutationResult;
let reconnectAnswer: McpReconnectResult;
/** what `mcp:toggle` answers (#729 PR 2) — a ControlVerdict, not a mutation
 *  result: the control channel has its own failure vocabulary */
let toggleAnswer: ControlVerdict;
/** a FUNCTION, so a test can answer differently per call — which is what the
 *  "how many failed" assertion on the global Reconnect needs */
let reconnectServerAnswer: () => ControlVerdict;
/** what the two auth verbs answer (#734). Both are `ControlVerdict`s, and the
 *  SUCCESS shape is deliberately `{}` — the real payload has never been seen,
 *  because no claude.ai connector exists on the machine this was built on. */
let authAnswer: ControlVerdict;
/** when set, the sign-in answer is HELD until the test resolves it (#1425) */
let authHold: Promise<ControlVerdict> | null;
let clearAuthAnswer: ControlVerdict;

function installBridge(): void {
  const record =
    <T,>(channel: string, answer: () => T) =>
    (...args: unknown[]): Promise<T> => {
      calls.push({ channel, args });
      return Promise.resolve(answer());
    };
  (window as unknown as { switchboard: unknown }).switchboard = {
    mcp: {
      list: (folder: string) => {
        calls.push({ channel: 'list', args: [folder] });
        return Promise.resolve(listAnswer(folder));
      },
      health: (folder: string) => {
        calls.push({ channel: 'health', args: [folder] });
        return new Promise((resolve) => {
          const fire = (): void => resolve(healthAnswer(folder));
          if (releaseHealth === null) fire();
          else releaseHealth = fire;
        });
      },
      // Registered only when a test asked for it, so the absent-channel case —
      // which is what a broken preload bridge looks like — stays reachable.
      ...(statusAnswer
        ? {
            status: (folder: string, liveId: string) => {
              statusCalls.push({ folder, liveId });
              return Promise.resolve(statusAnswer!(folder, liveId));
            },
          }
        : {}),
      toggle: record('toggle', () => toggleAnswer),
      reconnectServer: record('reconnectServer', () => reconnectServerAnswer()),
      authenticate: record('authenticate', () => authHold ?? authAnswer),
      clearAuth: record('clearAuth', () => clearAuthAnswer),
      add: record('add', () => addAnswer),
      remove: record('remove', () => removeAnswer),
      resetApprovals: record('resetApprovals', () => resetAnswer),
      reconnect: record('reconnect', () => reconnectAnswer),
    },
  };
}

async function mount(
  folder: string | null = 'C:/p/acme',
  liveId: string | null = 'L1'
): Promise<void> {
  await act(async () => {
    root.render(
      <McpManagerDialog open onClose={() => {}} folder={folder} liveId={liveId} />
    );
  });
  // the list await
  await act(async () => {
    await Promise.resolve();
  });
}

/** click, then let the mutation's promise chain and the re-list settle */
async function click(el: Element | null): Promise<void> {
  expect(el, 'element to click').not.toBeNull();
  await act(async () => {
    (el as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

/** the first button whose visible text is exactly this */
const button = (label: string): HTMLButtonElement | null =>
  Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === label) ?? null;

const setInput = async (selector: string, value: string): Promise<void> => {
  const el = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
  expect(el, selector).not.toBeNull();
  await act(async () => {
    const proto =
      el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    // React installs its own value setter on the element; going through the
    // prototype's is what makes `input` carry the new value to onChange.
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el!.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

const select = async (selector: string, value: string): Promise<void> => {
  const el = host.querySelector<HTMLSelectElement>(selector);
  expect(el, selector).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(el, value);
    el!.dispatchEvent(new Event('change', { bubbles: true }));
  });
};

const rows = (): HTMLElement[] => Array.from(host.querySelectorAll<HTMLElement>('[data-mcp-server]'));
const rowFor = (name: string): HTMLElement =>
  host.querySelector<HTMLElement>(`[data-mcp-server="${name}"]`)!;
const text = (): string => host.textContent ?? '';

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});

beforeEach(() => {
  releaseHealth = null;
  calls = [];
  addAnswer = { ok: true };
  removeAnswer = { ok: true };
  resetAnswer = { ok: true };
  reconnectAnswer = { outcome: 'typed' };
  toggleAnswer = { ok: true, response: {} };
  // what main answers once it has opened the browser (#1420)
  authAnswer = { ok: true, response: { signIn: 'opened' } };
  authHold = null;
  clearAuthAnswer = { ok: true, response: {} };
  reconnectServerAnswer = () => ({ ok: true, response: {} });
  listAnswer = (folder) => ({ folder, servers: [], unreadable: [] });
  healthAnswer = (folder) => ({ folder, states: {}, ok: true });
  statusAnswer = null;
  statusCalls = [];
  installBridge();
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe('rowStatus — approval beats health, and that is the decision', () => {
  // An unapproved `.mcp.json` server is one the CLI has DELIBERATELY not
  // connected to. Reporting "not connecting" for it would be true and useless:
  // it describes the symptom and hides the cause, and the user would go looking
  // for a network problem that is not there.
  it('says pending even when the health check has no verdict', () => {
    const s = server({ name: 'x', scope: 'project', approval: 'pending' });
    expect(rowStatus(s, 'unknown').token).toBe('pending');
    expect(rowStatus(s, 'failed').token).toBe('pending');
    // …but NOT over `connected` (#1500): `claude mcp list` answers a pending
    // server without connecting it, so connected proves it was approved.
    expect(rowStatus(s, 'connected').token).toBe('connected');
  });

  it('says disabled over any health answer that does not prove it running', () => {
    const s = server({ name: 'x', scope: 'project', approval: 'disabled' });
    expect(rowStatus(s, 'failed').token).toBe('disabled');
    expect(rowStatus(s, 'unknown').token).toBe('disabled');
  });

  it('lets health speak once approval has nothing to say', () => {
    const s = server({ name: 'x', approval: 'n/a' });
    expect(rowStatus(s, 'connected').token).toBe('connected');
    expect(rowStatus(s, 'failed').token).toBe('failed');
    expect(rowStatus(s, 'unknown').token).toBe('unknown');
  });
});

describe('the two-call shape', () => {
  it('draws the servers BEFORE the health check has answered', async () => {
    // THE POINT OF SPLITTING THE CHANNELS. A health check connects to every
    // configured server and can take seconds behind a dead VPN; a manager that
    // waited for it would hang on exactly the condition it exists to diagnose.
    releaseHealth = () => {};
    listAnswer = (folder) => ({
      folder,
      servers: [server({ name: 'sentry', transport: 'http', target: 'https://mcp.sentry.dev' })],
      unreadable: [],
    });
    healthAnswer = (folder) => ({ folder, states: { sentry: 'connected' }, ok: true });

    await mount();

    // painted, with an honest "we do not know yet" rather than a guess
    expect(rows()).toHaveLength(1);
    expect(rowFor('sentry').dataset.mcpState).toBe('unknown');

    await act(async () => {
      releaseHealth?.();
      await Promise.resolve();
    });
    expect(rowFor('sentry').dataset.mcpState).toBe('connected');
  });

  it('drops an answer for a folder the user has already left', async () => {
    // Both channels echo the folder they were asked about precisely so a slow
    // answer cannot paint onto the session you switched to. Without the echo
    // check this test paints another session's servers.
    listAnswer = () => ({
      folder: 'C:/p/SOMEWHERE-ELSE',
      servers: [server({ name: 'ghost' })],
      unreadable: [],
    });
    await mount('C:/p/acme');
    expect(rows()).toHaveLength(0);
    // ...AND IS NOT STILL CLAIMING TO BE LOADING. Review caught that the
    // assertion above passed while the pane sat on "Reading your
    // configuration…" for ever: `setLoading(false)` was after the guards, so
    // every early return stranded it with no way out but close-and-reopen.
    expect(text()).not.toContain('Reading your configuration');
  });

  it('does not strand the pane when the bridge is missing entirely', () => {
    // `App.tsx`'s shim exists because a broken preload must degrade rather than
    // blank the window; an unguarded `window.switchboard.mcp.list` here would
    // be a TypeError inside the effect's IIFE — an unhandled rejection AND a
    // permanent loading state.
    return (async () => {
      delete (window as unknown as { switchboard?: unknown }).switchboard;
      await mount();
      expect(text()).not.toContain('Reading your configuration');
      expect(rows()).toHaveLength(0);
    })();
  });
});

describe('what it says when there is nothing to say', () => {
  it('asks for a session rather than claiming there are no servers', async () => {
    await mount(null);
    expect(text()).toContain('Open a session');
    expect(rows()).toHaveLength(0);
  });

  it('says the session has none, which is a different sentence', async () => {
    await mount();
    expect(text()).toContain('No MCP servers are configured');
  });

  it('an AI with no MCP list says THAT, and offers nothing to add or reset (#1288)', async () => {
    listAnswer = (folder) => ({ folder, servers: [], unreadable: [], unsupported: true });
    await mount();
    expect(text()).toContain('This AI has no MCP server list');
    expect(text()).not.toContain('No MCP servers are configured');
    expect(text()).not.toContain('Add server');
    expect(document.querySelector('[data-mcp-unsupported]')).not.toBeNull();
    // ...and none of the Claude-shaped footers: no "only what its config files
    // say", no "Adding and removing run Claude Code's own commands"
    expect(document.querySelector('[data-mcp-configured-only]')).toBeNull();
    expect(text()).not.toContain('Claude Code');
  });
});

describe('a file that could not be read (P6)', () => {
  it('is reported BESIDE the servers that read fine', async () => {
    // A `.mcp.json` with a trailing comma in it must not blank the user-scope
    // servers that are perfectly readable — and a silently empty section would
    // read as "you have none" rather than "we could not look".
    listAnswer = (folder) => ({
      folder,
      servers: [server({ name: 'mine', scope: 'user' })],
      unreadable: [{ source: 'C:/p/acme/.mcp.json', scopes: ['project'] }],
    });
    await mount();
    expect(rows().map((r) => r.dataset.mcpServer)).toEqual(['mine']);
    expect(text()).toContain('Could not read');
    expect(text()).toContain('C:/p/acme/.mcp.json');
  });

  it('says it ONCE for a file that backs two scopes, and names both (#714)', async () => {
    // `~/.claude.json` is the local scope AND the user scope, so the old
    // per-scope rendering put two identical complaints on screen for one broken
    // file — which reads as two problems and sends you hunting for the second.
    listAnswer = (folder) => ({
      folder,
      servers: [],
      unreadable: [{ source: 'C:/Users/x/.claude.json', scopes: ['local', 'user'] }],
    });
    await mount();
    expect(host.querySelectorAll('[data-mcp-unreadable]')).toHaveLength(1);
    // ...and both scopes are still named, so nothing is hidden by saying it once
    expect(text()).toContain('This project (just you)');
    expect(text()).toContain('All your projects');
  });

  it('does not claim the session has no servers when a file simply would not parse', async () => {
    listAnswer = (folder) => ({
      folder,
      servers: [],
      unreadable: [{ source: 'C:/p/acme/.mcp.json', scopes: ['project'] }],
    });
    await mount();
    expect(text()).not.toContain('No MCP servers are configured');
  });
});

describe('secrets', () => {
  it('names the keys a server carries and shows no value — there is none to show', async () => {
    // The wire shape has no field that can hold a value (`shared/mcp.ts`), so
    // this is belt-and-braces at the last surface before a screen-share.
    listAnswer = (folder) => ({
      folder,
      servers: [
        server({
          name: 'sentry',
          transport: 'http',
          target: 'https://mcp.sentry.dev',
          envKeys: ['API_KEY'],
          headerKeys: ['Authorization'],
        }),
      ],
      unreadable: [],
    });
    await mount();
    expect(text()).toContain('API_KEY');
    expect(text()).toContain('Authorization');
    expect(text()).toContain('https://mcp.sentry.dev');
  });
});

// ── The write half (#714) ───────────────────────────────────────────────────

describe('failureMessage', () => {
  // the key itself, plus `at` when there is one — so the assertions below are
  // about WHICH string was chosen, not about how English words it
  const t = (key: string, vars?: Record<string, unknown>): string => {
    const at = typeof vars?.at === 'string' ? vars.at : '';
    return at ? `${key}:${at}` : key;
  };

  it('passes the CLI’s own words through untouched', () => {
    // "MCP server sentry already exists in .mcp.json" names the exact file and
    // is a better sentence than anything we would write.
    expect(
      failureMessage({ ok: false, reason: 'cli-failed', detail: 'already exists in .mcp.json' }, t)
    ).toBe('already exists in .mcp.json');
  });

  it('has a sentence of its own for the failures the CLI never got to explain', () => {
    expect(failureMessage({ ok: false, reason: 'no-cli' }, t)).toBe('mcp.error.noCli');
    expect(failureMessage({ ok: false, reason: 'timeout' }, t)).toBe('mcp.error.timeout');
    expect(failureMessage({ ok: false, reason: 'refused' }, t)).toBe('mcp.error.refused');
  });

  it('points a validation failure at its own field’s wording', () => {
    expect(
      failureMessage(
        { ok: false, reason: 'invalid', error: { field: 'env', code: 'format', at: 'A B' } },
        t
      )
    ).toBe('mcp.form.error.format:A B');
  });
});

describe('adding a server', () => {
  const openForm = async (): Promise<void> => {
    await mount();
    await click(button('Add server…'));
  };

  it('builds the request from the form and re-lists afterwards', async () => {
    await openForm();
    await setInput('[data-mcp-field="name"]', 'sentry');
    await setInput('[data-mcp-field="target"]', 'npx');
    // ONE ARGUMENT PER LINE, so `--dir "C:\\Program Files\\x"` needs no quoting
    // rules and no shell parser (`parseArgLines`).
    await setInput('[data-mcp-field="args"]', '-y\n@some/mcp-server');
    await click(button('Add server'));

    expect(calls.filter((c) => c.channel === 'add')).toHaveLength(1);
    const added = calls.filter((c) => c.channel === 'add')[0];
    expect(added.args[0]).toBe('C:/p/acme');
    expect(added.args[1]).toEqual({
      name: 'sentry',
      scope: 'local',
      transport: 'stdio',
      target: 'npx',
      args: ['-y', '@some/mcp-server'],
      env: [],
    });
    // the form closed, and the pane re-read the config rather than guessing
    expect(host.querySelector('[data-testid="mcp-add-form"]')).toBeNull();
    expect(text()).toContain('Added sentry');
  });

  it('REFUSES BEFORE THE ROUND TRIP what main would refuse anyway', async () => {
    // Same `validateAdd` on both sides (`shared/mcp-args.ts`). A form that
    // accepted what main rejects reads on screen as a button that does nothing.
    await openForm();
    await setInput('[data-mcp-field="name"]', '--help');
    await setInput('[data-mcp-field="target"]', 'npx');
    await click(button('Add server'));
    expect(calls.filter((c) => c.channel === 'add')).toHaveLength(0);
    expect(host.querySelector('[data-mcp-form-error="name"]')).not.toBeNull();
  });

  it('does not scold you for a name you have not finished typing', async () => {
    await openForm();
    await setInput('[data-mcp-field="name"]', 'se');
    expect(host.querySelector('[data-mcp-form-error]')).toBeNull();
  });

  it('sends headers for a remote server and env for a local one, never both', async () => {
    await openForm();
    await setInput('[data-mcp-field="name"]', 'sentry');
    await select('[data-mcp-field="transport"]', 'http');
    await setInput('[data-mcp-field="target"]', 'https://mcp.sentry.dev/mcp');
    await click(button('Add a header'));
    await setInput('[data-mcp-pair-key="0"]', 'Authorization');
    await setInput('[data-mcp-pair-value="0"]', 'Bearer tok');
    await click(button('Add server'));

    expect(calls.filter((c) => c.channel === 'add')[0].args[1]).toEqual({
      name: 'sentry',
      scope: 'local',
      transport: 'http',
      target: 'https://mcp.sentry.dev/mcp',
      headers: [{ key: 'Authorization', value: 'Bearer tok' }],
    });
  });

  it('clears the pairs when the kind changes, so headers cannot ship as env vars', async () => {
    await openForm();
    await click(button('Add a variable'));
    await setInput('[data-mcp-pair-key="0"]', 'API_KEY');
    await select('[data-mcp-field="transport"]', 'http');
    expect(host.querySelector('[data-mcp-pair-key="0"]')).toBeNull();
  });

  it('types a credential into a PASSWORD field — the screen-share case', async () => {
    await openForm();
    await click(button('Add a variable'));
    expect(
      host.querySelector<HTMLInputElement>('[data-mcp-pair-value="0"]')?.type
    ).toBe('password');
  });

  it('tells the user where a key belongs, at the moment they are deciding', async () => {
    // #632 left `args` unredacted as a stated limit, because guessing which of
    // an arbitrary program's flags are secrets is wrong in both directions. The
    // fix is not detection — it is giving the key a home and saying so here.
    await openForm();
    expect(text()).toContain('Do not put an API key here');
  });

  it('shows the CLI’s own refusal and keeps the form open to fix it', async () => {
    addAnswer = {
      ok: false,
      reason: 'cli-failed',
      detail: 'MCP server sentry already exists in .mcp.json',
    };
    await openForm();
    await setInput('[data-mcp-field="name"]', 'sentry');
    await setInput('[data-mcp-field="target"]', 'npx');
    await click(button('Add server'));
    expect(text()).toContain('already exists in .mcp.json');
    expect(host.querySelector('[data-testid="mcp-add-form"]')).not.toBeNull();
  });

  // #1747: a quote in a value goes privately (JSON on stdin) with a Claude
  // Code new enough, so the form lets it through and main decides by route
  it('lets a double quote through in a variable’s value, and sends it as typed', async () => {
    await openForm();
    await setInput('[data-mcp-field="name"]', 'sentry');
    await setInput('[data-mcp-field="target"]', 'npx');
    await click(button('Add a variable'));
    await setInput('[data-mcp-pair-key="0"]', 'API_KEY');
    await setInput('[data-mcp-pair-value="0"]', 'a"b');
    await click(button('Add server'));
    expect(host.querySelector('[data-mcp-form-error]')).toBeNull();
    const added = calls.filter((c) => c.channel === 'add');
    expect(added).toHaveLength(1);
    expect((added[0].args[1] as { env: unknown }).env).toEqual([{ key: 'API_KEY', value: 'a"b' }]);
  });

  it('still refuses one in the command, before the round trip', async () => {
    await openForm();
    await setInput('[data-mcp-field="name"]', 'sentry');
    await setInput('[data-mcp-field="target"]', 'np"x');
    await click(button('Add server'));
    expect(calls.filter((c) => c.channel === 'add')).toHaveLength(0);
    expect(host.querySelector('[data-mcp-form-error="target"]')).not.toBeNull();
  });

  it('says why, when an older Claude Code means the value would go on its command line', async () => {
    addAnswer = {
      ok: false,
      reason: 'invalid',
      error: { field: 'env', code: 'double-quote-old-cli', at: 'API_KEY' },
    };
    await openForm();
    await setInput('[data-mcp-field="name"]', 'sentry');
    await setInput('[data-mcp-field="target"]', 'npx');
    await click(button('Add a variable'));
    await setInput('[data-mcp-pair-key="0"]', 'API_KEY');
    await setInput('[data-mcp-pair-value="0"]', 'a"b');
    await click(button('Add server'));
    expect(text()).toContain('API_KEY has a double quote in it');
    expect(text()).toContain('2.1.327 or newer');
    expect(host.querySelector('[data-testid="mcp-add-form"]')).not.toBeNull();
  });
});

describe('removing a server', () => {
  const withServer = async (over: Partial<McpServerWire> = {}): Promise<void> => {
    listAnswer = (folder) => ({
      folder,
      servers: [server({ name: 'sentry', scope: 'local', ...over })],
      unreadable: [],
    });
    await mount();
  };

  it('asks first, then passes the ROW’S OWN SCOPE', async () => {
    // The CLI's scopeless remove deletes from "whichever scope has it", and
    // this pane deliberately lists one name twice when two scopes define it —
    // so "whichever" would be the wrong row about half the time.
    await withServer({ scope: 'project' });
    await click(button('Remove'));
    expect(calls.filter((c) => c.channel === 'remove')).toHaveLength(0);
    await click(button('Remove it'));
    expect(calls.filter((c) => c.channel === 'remove')[0].args).toEqual([
      'C:/p/acme',
      'sentry',
      'project',
    ]);
    expect(text()).toContain('Removed sentry');
  });

  it('can be backed out of', async () => {
    await withServer();
    await click(button('Remove'));
    await click(button('Cancel'));
    expect(calls.filter((c) => c.channel === 'remove')).toHaveLength(0);
    expect(button('Remove')).not.toBeNull();
  });

  it('re-lists even when the removal FAILED, so the list and the error agree', async () => {
    removeAnswer = { ok: false, reason: 'cli-failed', detail: 'No MCP server named "sentry"' };
    await withServer();
    const before = calls.filter((c) => c.channel === 'list').length;
    await click(button('Remove'));
    await click(button('Remove it'));
    expect(text()).toContain('No MCP server named');
    // the config is re-read: a stale list beside "there is no such server" is
    // the pane telling the user two contradictory things
    expect(calls.filter((c) => c.channel === 'list').length).toBeGreaterThan(before);
  });
});

describe('reconnect — the pane does not decide what it means', () => {
  // "Reports that /mcp was typed into a terminal session" went with the channel
  // (#952). `mcp:reconnect` typed `/mcp` into a live session on the one transport
  // where that meant anything; on the other it sent nothing and answered
  // `restart-required`, which is the only answer left — so the dialog says it
  // itself and there is no round trip to assert.

  it('SAYS RESTART for a Direct session rather than pretending it worked', async () => {
    // Main used to send nothing on the stream transport — `/mcp` there opened a
    // picker with no terminal to draw it in, which is the dead end this dialog
    // exists to remove — and answered `restart-required`. Since #952 that is the
    // only possible answer, so the dialog says it WITHOUT asking main: same
    // sentence, one source instead of two.
    await mount();
    await click(button('Reconnect'));
    expect(text()).toContain('restart it to pick up changes');
  });

  // The `no-session` outcome came back over the same dead channel (#952). The
  // case it covered is still covered by the test directly below, which reaches it
  // the way a user actually does: a card with no live id at all.

  it('does not call main at all when there is no live id to send', async () => {
    await mount('C:/p/acme', null);
    await click(button('Reconnect'));
    expect(calls.filter((c) => c.channel === 'reconnect')).toHaveLength(0);
    expect(text()).toContain('not running');
  });

  it('is not what a project server with no yes or no waits for: a session starts it with the rest', async () => {
    listAnswer = (folder) => ({
      folder,
      servers: [server({ name: 'shared', scope: 'project', approval: 'pending' })],
      unreadable: [],
    });
    await mount();
    expect(text()).not.toContain('use Reconnect below');
    expect(text()).toContain("A session here starts it once you use this project's own settings.");
  });
});

describe('resetting project approvals', () => {
  const withProject = async (approval: McpServerWire['approval'] = 'pending'): Promise<void> => {
    listAnswer = (folder) => ({
      folder,
      servers: [server({ name: 'shared', scope: 'project', approval })],
      unreadable: [],
    });
    await mount();
  };

  it('is not offered when nothing is project-scoped — nothing to reset', async () => {
    // a reset button with nothing to reset invites a pointless question about
    // a blunt, project-wide verb
    await mount();
    expect(button('Reset approvals')).toBeNull();
  });

  it('is offered when there is a project-scope server', async () => {
    await withProject();
    expect(button('Reset approvals')).not.toBeNull();
  });

  it('warns what it does before doing it — it is project-wide and blunt', async () => {
    await withProject();
    await click(button('Reset approvals'));
    expect(text()).toContain('clears every yes and no you gave');
    expect(calls.filter((c) => c.channel === 'resetApprovals')).toHaveLength(0);
    await click(button('Reset them'));
    expect(calls.filter((c) => c.channel === 'resetApprovals')[0].args).toEqual(['C:/p/acme']);
    expect(text()).toContain('Approvals reset');
  });
});

describe('what this list is NOT (#723)', () => {
  // The report that opened #723 was a screenshot of this pane showing 3 servers
  // beside the CLI's own picker showing 16. Nothing was broken: connectors and
  // plugin servers live in no config file, so the file read cannot reach them.
  // The bug was that a short list read as a complete one. These pin the saying.
  it('says the list is only the config files, with servers on screen', async () => {
    listAnswer = (folder) => ({
      folder,
      servers: [server({ name: 'a' })],
      unreadable: [],
    });
    await mount();
    expect(rows()).toHaveLength(1); // the list it qualifies really rendered
    expect(host.querySelectorAll('[data-mcp-configured-only]')).toHaveLength(1);
    expect(text()).toContain('/mcp');
  });

  it('says it in the EMPTY case too — the one where silence misleads most', async () => {
    // "No MCP servers are configured" beside a CLI picker listing eleven
    // account connectors is the exact reading that produced the bug report, so
    // the qualifier has to survive the branch that has no rows to qualify.
    await mount();
    expect(rows()).toHaveLength(0);
    // the pairing is the point: the empty line AND the qualifier, together
    expect(text()).toContain('No MCP servers are configured');
    expect(host.querySelector('[data-mcp-configured-only]')).not.toBeNull();
  });

  it('stays quiet when there is no session — nothing is being claimed yet', async () => {
    await mount(null);
    expect(host.querySelector('[data-mcp-configured-only]')).toBeNull();
  });
});

describe('when the health check never ran (#714)', () => {
  it('says so ONCE instead of stamping every row "status unknown"', async () => {
    // An absent name used to mean two different things at once: "the CLI has
    // never heard of that server" and "the CLI never answered". `ok` splits them.
    healthAnswer = (folder) => ({ folder, states: {}, ok: false });
    listAnswer = (folder) => ({
      folder,
      servers: [server({ name: 'a' }), server({ name: 'b' })],
      unreadable: [],
    });
    await mount();
    expect(host.querySelectorAll('[data-mcp-health-unavailable]')).toHaveLength(1);
  });

  it('stays quiet when there are no rows it would have had an opinion about', async () => {
    healthAnswer = (folder) => ({ folder, states: {}, ok: false });
    await mount();
    expect(host.querySelector('[data-mcp-health-unavailable]')).toBeNull();
  });

  it('says so when the health channel is REFUSED, not just when ok is false', async () => {
    // A refusal yields `undefined` through `answered`, so the effect returns
    // early. If `healthRan` is not cleared, every row reads "status unknown"
    // and nothing explains why — the exact ambiguity `ok` was added to remove,
    // reintroduced through a different door.
    (
      window as unknown as { switchboard: { mcp: Record<string, unknown> } }
    ).switchboard.mcp.health = () => Promise.resolve(undefined);
    listAnswer = (folder) => ({ folder, servers: [server({ name: 'a' })], unreadable: [] });
    await mount();
    expect(host.querySelector('[data-mcp-health-unavailable]')).not.toBeNull();
  });

  it('does not re-run the expensive check after every mutation', async () => {
    // The listing is two file reads; the health check spawns the CLI and
    // connects to every server, with a 20s ceiling. Three removals must not be
    // three of those.
    listAnswer = (folder) => ({ folder, servers: [server({ name: 'a' })], unreadable: [] });
    await mount();
    const healthCalls = calls.filter((c) => c.channel === 'health').length;
    await click(button('Remove'));
    await click(button('Remove it'));
    expect(calls.filter((c) => c.channel === 'list').length).toBeGreaterThan(1);
    expect(calls.filter((c) => c.channel === 'health')).toHaveLength(healthCalls);
  });
});

describe('a mutation that outlives its sitting says nothing', () => {
  // `runMcp`'s timeout is ten seconds and the dialog is closable throughout, so
  // a Remove started on one session can resolve after the user has closed it
  // and reopened it on ANOTHER. Without an epoch guard its `setNotice` paints
  // "Removed sentry." over a project that has no sentry. Reproduced in review.
  const openOn = async (folder: string): Promise<void> => {
    await act(async () => {
      root.render(<McpManagerDialog open onClose={() => {}} folder={folder} liveId="L1" />);
    });
    await act(async () => {
      await Promise.resolve();
    });
  };

  it('does not paint a notice for the folder the user has left', async () => {
    let settle: (() => void) | null = null;
    (window as unknown as { switchboard: { mcp: Record<string, unknown> } }).switchboard.mcp.remove =
      () =>
        new Promise((resolve) => {
          settle = () => resolve({ ok: true });
        });
    listAnswer = (folder) => ({ folder, servers: [server({ name: 'sentry' })], unreadable: [] });

    await openOn('C:/proj-A');
    // start the removal, but do NOT let it settle
    await click(button('Remove'));
    await click(button('Remove it'));

    // the user closes and reopens on a different session
    await act(async () => {
      root.render(<McpManagerDialog open={false} onClose={() => {}} folder="C:/proj-A" />);
    });
    await openOn('C:/proj-B');

    // ...and only now does the first call come back
    await act(async () => {
      settle?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(text()).not.toContain('Removed sentry');
    expect(host.querySelector('[data-mcp-notice]')).toBeNull();
  });
});

describe('a refused or missing write channel is not silence', () => {
  it('says something rather than leaving an unchanged list looking like success', async () => {
    // `answered` degrades a refused channel to `undefined`, which without the
    // explicit check reads exactly like `{ ok: true }` and leaves the user
    // staring at a list that did not change.
    (window as unknown as { switchboard: { mcp: Record<string, unknown> } }).switchboard.mcp.remove =
      () => Promise.resolve(undefined);
    listAnswer = (folder) => ({ folder, servers: [server({ name: 'sentry' })], unreadable: [] });
    await mount();
    await click(button('Remove'));
    await click(button('Remove it'));
    expect(text()).toContain('could not run that');
  });
});

describe('two scopes defining one name', () => {
  it('draws BOTH rows — the collision is what the pane is for', async () => {
    // `config.ts` deliberately does not deduplicate across scopes. A name-only
    // React key would collapse the two real rows into one and hide exactly the
    // situation the user opened the manager to understand.
    listAnswer = (folder) => ({
      folder,
      servers: [
        server({ name: 'github', scope: 'project', approval: 'approved' }),
        server({ name: 'github', scope: 'user' }),
      ],
      unreadable: [],
    });
    await mount();
    expect(rows()).toHaveLength(2);
    expect(rows().map((r) => r.dataset.mcpScope)).toEqual(['project', 'user']);
  });
});

// ── The runtime inventory (#729) ─────────────────────────────────────────────
//
// Everything above this line is the CONFIG path, and it still exists: a
// suspended card and a Terminal-transport session have no control channel and
// get exactly the behaviour those tests describe. What follows is the path a
// LIVE Direct session takes, which is nearly every session.

/** turn the `mcp:status` channel on for one test, and re-install the bridge */
const useStatus = (answer: (folder: string, liveId: string) => McpStatusWire): void => {
  statusAnswer = answer;
  installBridge();
};

const runtimeServer = (over: Partial<McpRuntimeServer> & { name: string }): McpRuntimeServer => ({
  scope: 'local',
  status: 'connected',
  target: 'npx',
  // stdio by default, so the existing rows keep their existing buttons: #734's
  // sign-in controls are REMOTE-ONLY, and a default of anything else would add
  // two buttons to every row every other test in this file asserts against.
  transport: 'stdio',
  tools: [],
  readOnly: true,
  envKeys: [],
  headerKeys: [],
  ...over,
});

const ok =
  (servers: McpRuntimeServer[], notLoaded: McpServerWire[] = []) =>
  (_f: string, liveId: string): McpStatusWire => ({
    sessionId: liveId,
    servers,
    notLoaded,
    reason: 'ok',
  });

describe('the runtime list replaces the config list when the session answers', () => {
  it('draws what the SESSION has, not what the files hold', async () => {
    // The #723 gap, closed: the config read finds one server, the session has
    // three — the other two being a connector and a plugin's, which live in no
    // file and could not previously be shown at all.
    listAnswer = (folder) => ({ folder, servers: [server({ name: 'sentry' })], unreadable: [] });
    useStatus(
      ok([
        runtimeServer({ name: 'sentry', scope: 'local' }),
        runtimeServer({ name: 'Slack', scope: 'dynamic' }),
        runtimeServer({ name: 'Linear', scope: 'dynamic' }),
      ])
    );
    await mount();
    expect(rows().map((r) => r.dataset.mcpServer)).toEqual(['sentry', 'Slack', 'Linear']);
  });

  it('does NOT draw both lists — the runtime one is a superset', async () => {
    // Rendering the config rows beside the runtime rows would show `sentry`
    // twice and make the duplicate look like the two-scopes collision.
    listAnswer = (folder) => ({ folder, servers: [server({ name: 'sentry' })], unreadable: [] });
    useStatus(ok([runtimeServer({ name: 'sentry' })]));
    await mount();
    expect(rows()).toHaveLength(1);
  });

  it('does not spawn the health CLI at all when the session answered', async () => {
    // THE SAVING. `mcp:health` connects to every configured server and is
    // allowed twenty seconds; the control channel answered the same question in
    // milliseconds, with a status per server that did not have to be scraped
    // out of prose and matched on glyphs.
    useStatus(ok([runtimeServer({ name: 'sentry' })]));
    await mount();
    expect(calls.map((c) => c.channel)).not.toContain('health');
  });

  it('retires the configured-only footer once the list is no longer a subset', async () => {
    useStatus(ok([runtimeServer({ name: 'sentry' })]));
    await mount();
    expect(host.querySelectorAll('[data-mcp-configured-only]')).toHaveLength(0);
  });

  it('shows the tool names — the fact no config file holds', async () => {
    useStatus(
      ok([runtimeServer({ name: 'DeepWiki', tools: ['ask_question', 'read_wiki_structure'] })])
    );
    await mount();
    expect(text()).toContain('ask_question');
  });
});

describe('a row we cannot mutate says so, rather than offering a button that fails', () => {
  it('renders a read-only marker and NO Remove button for a connector', async () => {
    // #729's own acceptance criterion. You cannot `claude mcp remove` a
    // claude.ai connector — it is in no file, so there is nothing for the
    // subcommand to edit — and a greyed-out button would say "not right now"
    // where the truth is "not ever".
    useStatus(ok([runtimeServer({ name: 'Slack', scope: 'dynamic', readOnly: true })]));
    await mount();
    expect(rowFor('Slack').dataset.mcpReadonly).toBe('');
    expect(text()).toContain('read-only');
    // NO **REMOVE** BUTTON — the assertion is deliberately about that one label
    // rather than about buttons in general, and it got more specific in PR 2.
    // `readOnly` means "no config file declares this, so `claude mcp remove`
    // has nothing to edit". It does NOT mean the row is inert: `mcp_toggle` and
    // `mcp_reconnect` work by NAME, not through a file, so a connector still
    // gets Turn off and Reconnect. A blanket "no buttons" assertion would have
    // locked in the wrong idea.
    const labels = Array.from(rowFor('Slack').querySelectorAll('button')).map((b) =>
      b.textContent?.trim()
    );
    expect(labels).not.toContain('Remove');
    expect(labels).toContain('Turn off');
  });

  it('offers Remove for a row a config file vouches for', async () => {
    useStatus(ok([runtimeServer({ name: 'sentry', readOnly: false, removeScope: 'local' })]));
    await mount();
    expect(button('Remove')).not.toBeNull();
  });

  it('removes with the CONFIG scope, never the runtime one', async () => {
    // `claude mcp remove -s dynamic` is not a call that means anything. Main
    // carries the write-side scope across so the renderer never has to narrow
    // one vocabulary into the other.
    useStatus(
      ok([runtimeServer({ name: 'sentry', scope: 'dynamic', readOnly: false, removeScope: 'user' })])
    );
    await mount();
    await click(button('Remove'));
    await click(button('Remove it'));
    expect(calls.find((c) => c.channel === 'remove')?.args).toEqual(['C:/p/acme', 'sentry', 'user']);
  });
});

describe('the measured settle — pending is an answer, not a spinner (#729)', () => {
  it('draws a pending server rather than hiding it', async () => {
    // Measured: every server on a freshly spawned session reports `pending`
    // with no tools for ~5 seconds. Hiding those rows would blink the whole
    // list out of existence on every fresh card.
    useStatus(ok([runtimeServer({ name: 'DeepWiki', status: 'pending' })]));
    await mount();
    expect(rows()).toHaveLength(1);
    expect(rowFor('DeepWiki').dataset.mcpState).toBe('pending');
    expect(text()).toContain('connecting');
  });

  it('asks AGAIN while a row is pending, and stops once it connects', async () => {
    vi.useFakeTimers();
    try {
      let answer = ok([runtimeServer({ name: 'DeepWiki', status: 'pending' })]);
      useStatus((f, id) => answer(f, id));
      await mount();
      expect(statusCalls).toHaveLength(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(statusCalls).toHaveLength(2);

      // it settles — and the poll must STOP, not keep asking for ever
      answer = ok([runtimeServer({ name: 'DeepWiki', status: 'connected' })]);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(statusCalls).toHaveLength(3);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000);
      });
      expect(statusCalls).toHaveLength(3);
      expect(rowFor('DeepWiki').dataset.mcpState).toBe('connected');
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives up on a server that never settles, instead of polling for ever', async () => {
    vi.useFakeTimers();
    try {
      useStatus(ok([runtimeServer({ name: 'stuck', status: 'pending' })]));
      await mount();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(120_000);
      });
      // bounded by STATUS_POLL_LIMIT — the first ask plus seven retries
      expect(statusCalls).toHaveLength(8);
      // ...and the row still says `pending`, which by now is the truth rather
      // than a stale first look
      expect(rowFor('stuck').dataset.mcpState).toBe('pending');
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not poll a list with nothing pending', async () => {
    vi.useFakeTimers();
    try {
      useStatus(ok([runtimeServer({ name: 'DeepWiki', status: 'connected' })]));
      await mount();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(statusCalls).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('when the session cannot answer, the pane says WHICH reason', () => {
  it.each([
    // `not-stream` names a missing control channel since #952, not a transport
    ['not-stream', 'no live connection'],
    ['unavailable', 'answer'],
    ['no-session', 'Start this session'],
    // #1288: the AI has no live MCP at all — said as that, not as "didn't answer"
    ['unsupported', 'This AI has no MCP list that switchboard can ask it for'],
  ])('falls back to the config list and explains `%s`', async (reason, phrase) => {
    // #723 exists because "no servers configured" was rendered for a case that
    // meant "we cannot see them". An empty list with no reason would bring that
    // back one layer in.
    listAnswer = (folder) => ({ folder, servers: [server({ name: 'sentry' })], unreadable: [] });
    useStatus((_f, liveId) => ({
      sessionId: liveId,
      servers: [],
      notLoaded: [],
      reason: reason as McpStatusWire['reason'],
    }));
    await mount();
    expect(rows()).toHaveLength(1); // the config list, as before
    const footer = host.querySelector<HTMLElement>('[data-mcp-configured-only]');
    expect(footer).not.toBeNull();
    expect(footer!.dataset.mcpStatusReason).toBe(reason);
    expect(text()).toContain(phrase);
  });

  it('says `no-session` for a suspended card without asking at all', async () => {
    useStatus(ok([runtimeServer({ name: 'never' })]));
    await mount('C:/p/acme', null);
    expect(statusCalls).toHaveLength(0);
    expect(
      host.querySelector<HTMLElement>('[data-mcp-configured-only]')!.dataset.mcpStatusReason
    ).toBe('no-session');
  });

  it('treats a MISSING channel as unavailable, not as an empty session', async () => {
    // The broken-preload case. Without this the pane would draw "no servers"
    // for a session that has sixteen.
    listAnswer = (folder) => ({ folder, servers: [server({ name: 'sentry' })], unreadable: [] });
    await mount(); // statusAnswer stays null — no `status` on the bridge
    expect(rows()).toHaveLength(1);
    expect(
      host.querySelector<HTMLElement>('[data-mcp-configured-only]')!.dataset.mcpStatusReason
    ).toBe('unavailable');
  });

  it('discards an answer for the session the user has already left', async () => {
    // The session echo, same rule as the list effect's folder echo: a slow
    // answer for another card must not paint this one.
    useStatus(() => ({
      sessionId: 'SOMEONE-ELSE',
      servers: [runtimeServer({ name: 'ghost' })],
      notLoaded: [],
      reason: 'ok',
    }));
    await mount();
    expect(rows().map((r) => r.dataset.mcpServer)).not.toContain('ghost');
  });
});

describe('servers the session has NOT loaded (#729, found in review)', () => {
  // MEASURED (`spike/probes/721/probe-mcp-add-live.mjs`): `mcp_status` is
  // frozen at session start. A runtime-only pane therefore answered Add with a
  // list that did not change, and Remove by leaving the row on screen — a
  // regression against #714 that these four tests exist to prevent recurring.
  it('draws them under their own heading, with a working Remove', async () => {
    useStatus(ok([runtimeServer({ name: 'loaded' })], [server({ name: 'justAdded', scope: 'local' })]));
    await mount();
    expect(rows().map((r) => r.dataset.mcpServer)).toEqual(['loaded', 'justAdded']);
    expect(host.querySelector('[data-mcp-section="not-loaded"]')).not.toBeNull();
    expect(rowFor('justAdded').querySelector('button')).not.toBeNull();
  });

  it('says WHY they are listed separately, rather than looking like a duplicate', async () => {
    useStatus(ok([], [server({ name: 'justAdded' })]));
    await mount();
    expect(text()).toContain('Reconnect');
  });

  it('removes one with its own config scope', async () => {
    useStatus(ok([], [server({ name: 'justAdded', scope: 'project' })]));
    await mount();
    await click(button('Remove'));
    await click(button('Remove it'));
    expect(calls.find((c) => c.channel === 'remove')?.args).toEqual([
      'C:/p/acme',
      'justAdded',
      'project',
    ]);
  });

  it('is not "nothing to show" when the session loaded nothing but a file declares one', async () => {
    useStatus(ok([], [server({ name: 'justAdded' })]));
    await mount();
    expect(text()).not.toContain('no MCP servers');
    expect(rows()).toHaveLength(1);
  });
});

describe('the health CLI must not be spawned on a folder whose session answers', () => {
  it('does not spawn it on a folder SWITCH from a suspended card to a live one', async () => {
    // THE STALE-CLOSURE RACE, found in review. Both effects run in one passive
    // flush, so a bare `statusReason` still held the previous render's value
    // ('no-session' from the suspended card) and spawned a 20-second CLI on the
    // new folder — whose session was about to answer anyway. Pairing the reason
    // with its folder+session key makes the stale read unrepresentable.
    useStatus(ok([runtimeServer({ name: 'DeepWiki' })]));
    await act(async () => {
      root.render(<McpManagerDialog open onClose={() => {}} folder="C:/p/a" liveId={null} />);
    });
    await act(async () => {
      await Promise.resolve();
    });
    calls.length = 0;
    await act(async () => {
      root.render(<McpManagerDialog open onClose={() => {}} folder="C:/p/b" liveId="L2" />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(calls.map((c) => c.channel)).not.toContain('health');
  });
});

describe('a transient poll failure does not throw away a good list', () => {
  it('keeps the servers already on screen when one tick fails', async () => {
    vi.useFakeTimers();
    try {
      let fail = false;
      statusAnswer = (_f, liveId) =>
        fail
          ? { sessionId: liveId, servers: [], notLoaded: [], reason: 'unavailable' }
          : { sessionId: liveId, servers: [runtimeServer({ name: 'DeepWiki', status: 'pending' })], notLoaded: [], reason: 'ok' };
      installBridge();
      await mount();
      expect(rows()).toHaveLength(1);

      // the channel blips — ten seconds is the control timeout, so this is one
      // slow answer, not a session that has gone
      fail = true;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      // THE ROW SURVIVES. Clearing it would swap sixteen rows the user is
      // reading for the three-row config subset and put the #723 footer back,
      // all for a blip that said nothing about the servers.
      expect(rows().map((r) => r.dataset.mcpServer)).toEqual(['DeepWiki']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('survives a bridge that THROWS rather than resolving', async () => {
    // `mutate` guards its await and this did not, so a throwing bridge left the
    // status at null for ever — which since the restructure also permanently
    // blocks the health fallback.
    statusAnswer = () => {
      throw new Error('preload exploded');
    };
    installBridge();
    listAnswer = (folder) => ({ folder, servers: [server({ name: 'sentry' })], unreadable: [] });
    await mount();
    expect(
      host.querySelector<HTMLElement>('[data-mcp-configured-only]')!.dataset.mcpStatusReason
    ).toBe('unavailable');
  });
});

describe('a server with no yes or no is what the session says it is', () => {
  it.each([['pending', 'connecting…'], ['failed', 'not connecting']] as const)('%s reads "%s", and nobody is waited for', async (status, word) => {
    // Measured on 2.1.358: a session lists a project's server only when it uses the
    // project's settings, and then it starts it.
    useStatus(ok([runtimeServer({ name: 'shared', scope: 'project', status, approval: 'pending' })]));
    await mount();
    expect(rowFor('shared').textContent).toContain(word);
    expect(text()).not.toContain('no yes or no from you');
  });

  it('with no session to ask, the row says that there is no answer yet, and what a session does then', async () => {
    listAnswer = (folder) => ({ folder, servers: [server({ name: 'shared', scope: 'project', approval: 'pending' })], unreadable: [] });
    await mount();
    expect(rowFor('shared').textContent).toContain('no yes or no from you yet');
    expect(rowFor('shared').textContent).toContain("A session here starts it once you use this project's own settings. A session that leaves them out does not.");
  });
});

describe('a live status beats a pending approval guess (#1500)', () => {
  it('THE ASHENFALL ROW: connected with tools reads "connected", not "no yes or no yet"', async () => {
    // Dan's `ado`: approved in `.claude/settings.local.json`, 34 tools live,
    // and the row said it was waiting for him through every Reconnect.
    useStatus(
      ok([
        runtimeServer({
          name: 'ado',
          scope: 'project',
          status: 'connected',
          approval: 'pending',
          tools: ['core_list_projects'],
        }),
      ])
    );
    await mount();
    expect(rowFor('ado').dataset.mcpState).toBe('connected');
    expect(text()).not.toContain('no yes or no from you');
    // and, being a working row, it gets its ordinary switch back
    expect(button('Turn off')).not.toBeNull();
  });

  it.each([
    ['connected', 'connected', 'off'],
    // `failed` is not proof the CLI started it (see `provenRunning`)
    ['failed', 'failed', 'none'],
    ['needs-auth', 'pending', 'off'],
    ['pending', 'pending', 'none'],
    ['unknown', 'unknown', 'none'],
  ])('a pending approval with status %s reads as %s (switch %s)', (status, token, toggle) => {
    const r = runtimeStatus(runtimeServer({ name: 'x', approval: 'pending', status: status as never }));
    expect(r.token).toBe(token);
    expect(r.toggle).toBe(toggle);
    expect(approvalSpeaks(runtimeServer({ name: 'x', approval: 'pending', status: status as never }))).toBe(
      toggle === 'none'
    );
  });

  it('a REJECTED server reads as turned off — until the session shows it running', () => {
    const at = (status: McpRuntimeServer['status']) =>
      runtimeStatus(runtimeServer({ name: 'x', approval: 'disabled', status }));
    expect(at('pending')).toMatchObject({ labelKey: 'mcp.stateDisabled', toggle: 'none' });
    expect(at('failed')).toMatchObject({ labelKey: 'mcp.stateDisabled', toggle: 'none' });
    // a stale legacy rejection beside a later yes: the CLI never starts a
    // rejected server, so a connected one was not rejected
    expect(at('connected')).toMatchObject({ labelKey: 'mcp.stateConnected', toggle: 'off' });
  });

  it('the no-session path follows the same rule: `claude mcp list` saw it connected', () => {
    const s = (approval: 'pending' | 'disabled') => ({
      name: 'ado',
      scope: 'project' as const,
      transport: 'stdio' as const,
      approval,
      target: 'cmd',
      args: [],
      envKeys: [],
      headerKeys: [],
      source: '.mcp.json',
    });
    expect(rowStatus(s('pending'), 'connected').token).toBe('connected');
    expect(rowStatus(s('pending'), 'failed').token).toBe('pending');
    expect(rowStatus(s('pending'), 'unknown').token).toBe('pending');
    expect(rowStatus(s('disabled'), 'unknown').token).toBe('disabled');
  });
});

describe('toolPreview — a 40-tool server must not become a paragraph', () => {
  it('spells out a short list in full', () => {
    expect(toolPreview(['a', 'b', 'c'])).toBe('a, b, c');
  });

  it('bounds a long one with a count for the rest', () => {
    // The GitHub MCP server exposes 40+ tools, on exactly the sixteen-server
    // machine this item exists for.
    expect(toolPreview(['a', 'b', 'c', 'd', 'e', 'f', 'g'])).toBe('a, b, c, d, e +2');
  });

  it('does not truncate at exactly the limit', () => {
    expect(toolPreview(['a', 'b', 'c', 'd', 'e'])).toBe('a, b, c, d, e');
  });
});

describe('the empty case says the right thing for its source', () => {
  it('does not blame the FILES when the files are what we did not read', async () => {
    // A smaller version of the #723 shape: a sentence about our source
    // presented as a fact about the user's setup — and on this path the footer
    // that used to correct it is deliberately gone.
    useStatus(ok([]));
    await mount();
    expect(text()).toContain('This session has no MCP servers');
    expect(text()).not.toContain("session's files");
  });

  it('still blames the files on the config path, where that is true', async () => {
    await mount('C:/p/acme', null);
    expect(text()).toContain("session's files");
  });
});

describe('turning a server off and on (#729 PR 2)', () => {
  it('sends `enabled: false` as a LITERAL, never a dropped field', async () => {
    // ⚠️ THE MEASURED HAZARD. `mcp_toggle` with a valid serverName and NO
    // `enabled` answers success and DISABLES the server — worse than the
    // `set_model` no-op, because it acts. Anywhere a `boolean | undefined`
    // could reach the wire is a place a server gets silently switched off.
    useStatus(ok([runtimeServer({ name: 'DeepWiki', status: 'connected' })]));
    await mount();
    await click(button('Turn off'));
    const call = calls.find((c) => c.channel === 'toggle');
    expect(call?.args).toEqual(['C:/p/acme', 'L1', 'DeepWiki', false]);
    expect(typeof call?.args[3]).toBe('boolean');
  });

  it('offers "Turn on" for a row the CLI reports as disabled, and sends true', async () => {
    useStatus(ok([runtimeServer({ name: 'DeepWiki', status: 'disabled' })]));
    await mount();
    expect(rowFor('DeepWiki').dataset.mcpState).toBe('disabled');
    await click(button('Turn on'));
    expect(calls.find((c) => c.channel === 'toggle')?.args[3]).toBe(true);
  });

  it('does NOT say "for this session" — the toggle persists', async () => {
    // Measured: it writes `disabledMcpServers` to ~/.claude.json and survives a
    // restart. Saying otherwise would be a lie the user discovers tomorrow.
    useStatus(ok([runtimeServer({ name: 'DeepWiki' })]));
    await mount();
    await click(button('Turn off'));
    expect(text()).toContain('stays off for this project');
    expect(text()).not.toContain('for this session');
  });

  it('shows the CLI\u2019s own sentence when it refuses', async () => {
    useStatus(ok([runtimeServer({ name: 'DeepWiki' })]));
    toggleAnswer = { ok: false, reason: 'refused', message: 'Server not found: DeepWiki' };
    await mount();
    await click(button('Turn off'));
    expect(text()).toContain('Server not found: DeepWiki');
  });

  it('offers the control on a READ-ONLY row too', async () => {
    // `readOnly` is about Remove — whether a config file declares it. Toggling
    // works by NAME, so there is no reason it should not reach a connector.
    // UNMEASURED for real connectors (none on the dev machine), so the button
    // is offered and a refusal is rendered rather than the row being inert.
    useStatus(ok([runtimeServer({ name: 'Slack', scope: 'dynamic', readOnly: true })]));
    await mount();
    expect(button('Turn off')).not.toBeNull();
  });
});

describe('a long server name never runs under the status word (#1420)', () => {
  // Dan's screenshot: the red "connecting" painted ON TOP OF
  // `plugin:atlassian:atlassian`. A name with no spaces cannot wrap, and the
  // name line had no clip, so it overflowed its (shrinkable) flex cell. jsdom
  // has no layout, so this pins the STRUCTURE that makes overlap impossible:
  // the name clips with an ellipsis and carries its full text as a title, and
  // the status word is a separate, non-shrinking cell AFTER it.
  const LONG = 'plugin:atlassian:atlassian-with-a-much-longer-namespaced-suffix';

  function check(row: HTMLElement): void {
    const name = row.querySelector<HTMLElement>('[data-mcp-name]');
    expect(name).not.toBeNull();
    expect(name!.title).toBe(LONG);
    expect(name!.style.overflow).toBe('hidden');
    expect(name!.style.textOverflow).toBe('ellipsis');
    expect(name!.style.whiteSpace).toBe('nowrap');
    // the cell holding the name may shrink below its content…
    const cell = name!.parentElement!;
    expect(cell.style.minInlineSize === '0' || cell.style.minInlineSize === '0px').toBe(true);
    // …and the status word is the NEXT cell in the row, which may not shrink
    const status = cell.nextElementSibling as HTMLElement;
    expect(status.parentElement).toBe(row);
    expect(status.style.flexShrink).toBe('0');
  }

  it('on a live row', async () => {
    useStatus(ok([runtimeServer({ name: LONG, scope: 'dynamic', status: 'pending', transport: 'unknown' })]));
    await mount();
    const row = rows().find((r) => r.dataset.mcpServer === LONG)!;
    expect(row).toBeDefined();
    check(row);
    expect(row.textContent).toContain('connecting');
  });

  it('on a configured row', async () => {
    listAnswer = (folder) => ({ folder, servers: [server({ name: LONG })], unreadable: [] });
    await mount('C:/p/acme', null);
    const row = rows().find((r) => r.dataset.mcpServer === LONG)!;
    expect(row).toBeDefined();
    check(row);
  });
});

describe('signing in and out of a connector (#734)', () => {
  it('a row that needs signing in finally offers a way to do it', async () => {
    // THE BUG THIS TICKET IS. #729 PR 2 shipped this exact row state — the
    // label said "needs sign-in" and there was no button behind it. Invisible
    // on the dev machine, which has no connectors; live on one that does.
    useStatus(
      ok([
        runtimeServer({
          name: 'Slack',
          scope: 'dynamic',
          status: 'needs-auth',
          transport: 'unknown',
          readOnly: true,
        }),
      ])
    );
    await mount();
    expect(text()).toContain('needs sign-in');
    await click(button('Sign in'));
    expect(calls.find((c) => c.channel === 'authenticate')?.args).toEqual([
      'C:/p/acme',
      'L1',
      'Slack',
    ]);
  });

  it('says a browser WAS opened, and still does NOT claim the user is signed in (#1420)', async () => {
    // ⚠️ THE FAIL-OPEN RULE. Main opened the browser at the address Claude Code
    // handed back (#1420) — that is the START of the flow, not its end. The
    // human finishes it there, and the row's own status is what gets to say
    // whether it worked.
    useStatus(ok([runtimeServer({ name: 'Slack', status: 'needs-auth', transport: 'unknown' })]));
    await mount();
    await click(button('Sign in'));
    expect(text()).not.toContain('Signed in.');
    expect(text()).toContain('a browser window was opened');
    expect(text()).not.toContain('If a browser window opens');
  });

  it('already signed in: says so, and says no browser was needed (#1420)', async () => {
    useStatus(ok([runtimeServer({ name: 'Slack', status: 'needs-auth', transport: 'http' })]));
    authAnswer = { ok: true, response: { signIn: 'already-signed-in' } };
    await mount();
    await click(button('Sign in'));
    expect(text()).toContain('is already signed in');
    expect(text()).not.toContain('a browser window was opened');
  });

  it.each([
    ['no-url', { signIn: 'no-url' }],
    // an answer without the outcome reads the same way: never claim a browser
    ['no outcome at all', {}],
  ])('%s: says plainly that no browser was opened (#1420)', async (_label, response) => {
    useStatus(ok([runtimeServer({ name: 'Slack', status: 'needs-auth', transport: 'http' })]));
    authAnswer = { ok: true, response };
    await mount();
    await click(button('Sign in'));
    expect(text()).toContain('gave no web address to open');
    expect(text()).not.toContain('a browser window was opened');
  });

  it('open-failed: says the computer would not open a browser (#1420)', async () => {
    useStatus(ok([runtimeServer({ name: 'Slack', status: 'needs-auth', transport: 'http' })]));
    authAnswer = { ok: true, response: { signIn: 'open-failed' } };
    await mount();
    await click(button('Sign in'));
    expect(text()).toContain('would not open a browser');
  });

  it('offers sign-out, and claims only that it ASKED', async () => {
    // `mcp_clear_auth`'s success payload has never been observed either — only
    // its stdio refusal is measured. An earlier draft said "Claude Code has
    // forgotten your sign-in", which is the same unearned certainty the sign-in
    // sentence is so careful to avoid. Found in review: the asymmetry was never
    // argued, it was just missed.
    useStatus(ok([runtimeServer({ name: 'Slack', status: 'needs-auth', transport: 'http' })]));
    await mount();
    await click(button('Sign out'));
    expect(calls.find((c) => c.channel === 'clearAuth')?.args).toEqual([
      'C:/p/acme',
      'L1',
      'Slack',
    ]);
    expect(text()).toContain('has been asked to forget');
    expect(text()).not.toContain('has forgotten your sign-in for');
  });

  it('says honestly that nothing opened when the request times out (#1425)', async () => {
    // The HOST opens the browser from the answer (#1420), and an answer after
    // the timeout is dropped — so a timed-out sign-in is one no browser can
    // have opened. The old sentence ("if a browser window opened, finish
    // signing in there") could not be true; the generic "busy or stuck" would
    // misdescribe a slow authorisation server.
    useStatus(ok([runtimeServer({ name: 'Slack', status: 'needs-auth', transport: 'http' })]));
    authAnswer = { ok: false, reason: 'timed-out', message: '' };
    await mount();
    await click(button('Sign in'));
    expect(text()).not.toContain('busy or stuck');
    expect(text()).not.toContain('finish signing in there');
    expect(text()).toContain('took too long to hand back a sign-in page');
    expect(text()).toContain('Try again');
  });

  // NOT TESTED HERE: the in-flight "Working…" label and the sibling-button lock.
  // Both come from `busy`, which is `controlMutate`'s shared machinery already
  // exercised by the toggle and reconnect paths — and this file has no way to
  // hold a control-channel call open (only `mcp:health` has a release hook in
  // the bridge). A version of that test was written and withdrawn: it had to
  // monkey-patch the installed bridge, which corrupted it for every test that
  // ran afterwards. Harness surgery for an already-covered shared path is a
  // worse trade than the gap.

  it('shows the CLI\u2019s own sentence when it refuses', async () => {
    // The refusals ARE measured, and they are the shapes a real user is most
    // likely to see first. The CLI's wording beats ours.
    useStatus(ok([runtimeServer({ name: 'local-thing', status: 'failed', transport: 'http' })]));
    authAnswer = {
      ok: false,
      reason: 'refused',
      message: 'Server type "stdio" does not support OAuth authentication',
    };
    await mount();
    await click(button('Sign in'));
    expect(text()).toContain('does not support OAuth authentication');
  });

  it('KEEPS WATCHING after a sign-in, on a row that is not `pending`', async () => {
    // ⚠️ THE REGRESSION TEST FOR A PROMISE THE APP COULD NOT KEEP. Found in
    // review: the success sentence said "this list updates", but `tick`
    // re-schedules only while some row reports `pending`. A sign-in leaves the
    // row on `needs-auth` and sends the user to a BROWSER — so under that rule
    // the pane asked exactly once, before they had clicked anything, and never
    // again. Unlike the unmeasurable claims this feature is careful about, that
    // was a false claim about OUR OWN behaviour, and it was measurable.
    vi.useFakeTimers();
    try {
      useStatus(ok([runtimeServer({ name: 'Slack', status: 'needs-auth', transport: 'http' })]));
      await mount();
      const before = statusCalls.length;
      await click(button('Sign in'));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      // Polling every 2s for 30s of a 60s window — the exact count is the
      // machinery's business, but "more than the one ask the old rule allowed"
      // is the whole fix.
      expect(statusCalls.length).toBeGreaterThan(before + 5);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops watching once the window closes, rather than polling for ever', async () => {
    // BOUNDED, because a flow the user abandoned must not leave the pane asking
    // for the rest of the session. The honest fallback is reopening the panel,
    // and the success sentence says so.
    vi.useFakeTimers();
    try {
      useStatus(ok([runtimeServer({ name: 'Slack', status: 'needs-auth', transport: 'http' })]));
      await mount();
      await click(button('Sign in'));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(90_000);
      });
      const settled = statusCalls.length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(120_000);
      });
      expect(statusCalls).toHaveLength(settled);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does NOT start watching when the CLI refused the sign-in', async () => {
    // Nothing was started, so there is nothing to watch for. A refusal that left
    // the window open would spend a minute of round trips re-asking about a
    // request the CLI declined. (A timeout is the same since #1425 — see below.)
    vi.useFakeTimers();
    try {
      useStatus(ok([runtimeServer({ name: 'Slack', status: 'needs-auth', transport: 'http' })]));
      authAnswer = { ok: false, reason: 'refused', message: 'Server not found: Slack' };
      await mount();
      await click(button('Sign in'));
      const after = statusCalls.length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(statusCalls).toHaveLength(after);
    } finally {
      vi.useRealTimers();
    }
  });

  it('watches for a minute from the ANSWER, not the click, when the answer is slow (#1425)', async () => {
    // The answer may now take up to thirty seconds. Counted from the click, a
    // 20-second answer would leave the "keeps checking for about a minute" the
    // sentence promises at forty.
    vi.useFakeTimers();
    try {
      useStatus(ok([runtimeServer({ name: 'Slack', status: 'needs-auth', transport: 'http' })]));
      let release: (v: ControlVerdict) => void = () => {};
      authHold = new Promise<ControlVerdict>((r) => {
        release = r;
      });
      await mount();
      await click(button('Sign in'));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000);
      });
      await act(async () => {
        release({ ok: true, response: { signIn: 'opened' } });
        await vi.advanceTimersByTimeAsync(42_000);
      });
      // 62 s after the click: a window counted from the click has closed
      const late = statusCalls.length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_000);
      });
      expect(statusCalls.length).toBeGreaterThan(late);
      // and it is still bounded
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      const settled = statusCalls.length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(statusCalls).toHaveLength(settled);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does NOT keep watching after a timed-out sign-in (#1425)', async () => {
    // #734 kept watching on a timeout, on the theory that the CLI blocks for the
    // whole browser flow. It does not (#1420): no answer means no browser, so
    // there is no sign-in on this side to wait for.
    vi.useFakeTimers();
    try {
      useStatus(ok([runtimeServer({ name: 'Slack', status: 'needs-auth', transport: 'http' })]));
      authAnswer = { ok: false, reason: 'timed-out', message: '' };
      await mount();
      await click(button('Sign in'));
      const after = statusCalls.length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(statusCalls).toHaveLength(after);
    } finally {
      vi.useRealTimers();
    }
  });

  it('offers NEITHER control on a stdio row', async () => {
    // Refused by TYPE, measured. The rest of this file's rows default to stdio,
    // so this is also the assertion that #734 added no buttons anywhere else.
    useStatus(ok([runtimeServer({ name: 'DeepWiki', status: 'needs-auth', transport: 'stdio' })]));
    await mount();
    const labels = Array.from(rowFor('DeepWiki').querySelectorAll('button')).map((b) =>
      b.textContent?.trim()
    );
    expect(labels).not.toContain('Sign in');
    expect(labels).not.toContain('Sign out');
  });

  it('offers sign-in on a READ-ONLY connector row', async () => {
    // `readOnly` is about Remove — whether a config file declares the server.
    // A connector is read-only BY DEFINITION and is exactly what needs signing
    // in, so the two must not be coupled.
    useStatus(
      ok([
        runtimeServer({
          name: 'Slack',
          scope: 'dynamic',
          status: 'needs-auth',
          transport: 'unknown',
          readOnly: true,
        }),
      ])
    );
    await mount();
    expect(button('Sign in')).not.toBeNull();
  });
});

describe('the two off-switches must not be confused (found in review)', () => {
  // THERE ARE TWO INDEPENDENT LOCKS AND THEY SHARE THE WORD "turned off":
  // `disabledMcpjsonServers` is APPROVAL (undone by Reset approvals or the
  // CLI's picker) and `disabledMcpServers` is this PR's toggle (undone by Turn
  // on). A draft read the label from one and the button from the other.
  it('offers NO toggle on a row that approval turned off — the infinite loop', async () => {
    // The dead end: label said "turned off" (from approval), button said "Turn
    // off" (from status), so Turn on never appeared. Pressing it added a second
    // unrelated lock; pressing again cleared only that one and the approval
    // label reasserted itself — round and round, server never coming back.
    useStatus(
      ok([runtimeServer({ name: 'shared', scope: 'project', approval: 'disabled', status: 'disabled' })])
    );
    await mount();
    const labels = Array.from(rowFor('shared').querySelectorAll('button')).map((b) =>
      b.textContent?.trim()
    );
    expect(labels).not.toContain('Turn off');
    expect(labels).not.toContain('Turn on');
  });

  it('offers NO toggle on a row with no yes or no, until it runs', async () => {
    // Pressing Turn off here writes a persistent entry that Reset approvals will
    // NOT undo — a second lock closing with no feedback at all.
    useStatus(ok([runtimeServer({ name: 'shared', scope: 'project', approval: 'pending', status: 'pending' })]));
    await mount();
    const labels = Array.from(rowFor('shared').querySelectorAll('button')).map((b) =>
      b.textContent?.trim()
    );
    expect(labels).not.toContain('Turn off');
    expect(text()).toContain('connecting…');
  });

  it('DOES offer it once approval has nothing to say', async () => {
    // The control must not disappear for ordinary rows — that would be the
    // over-correction.
    useStatus(ok([runtimeServer({ name: 'ok', approval: 'n/a', status: 'connected' })]));
    await mount();
    expect(button('Turn off')).not.toBeNull();
  });

  it('runtimeStatus decides the label and the switch together', () => {
    // The invariant: one function, so they cannot drift apart again.
    expect(runtimeStatus(runtimeServer({ name: 'x', approval: 'disabled', status: 'disabled' })).toggle).toBe('none');
    expect(runtimeStatus(runtimeServer({ name: 'x', approval: 'pending', status: 'pending' })).toggle).toBe('none');
    expect(runtimeStatus(runtimeServer({ name: 'x', status: 'disabled' })).toggle).toBe('on');
    expect(runtimeStatus(runtimeServer({ name: 'x', status: 'connected' })).toggle).toBe('off');
    expect(runtimeStatus(runtimeServer({ name: 'x', status: 'failed' })).toggle).toBe('off');
  });
});

describe('reconnecting one server — no terminal, no restart (#729 PR 2)', () => {
  it('reconnects a single runtime row by name', async () => {
    useStatus(ok([runtimeServer({ name: 'DeepWiki', status: 'failed' })]));
    await mount();
    await click(button('Reconnect'));
    expect(calls.find((c) => c.channel === 'reconnectServer')?.args).toEqual([
      'C:/p/acme',
      'L1',
      'DeepWiki',
    ]);
  });

  it('gives the NOT-LOADED group a working button instead of advice', async () => {
    // THE Q3 FINDING. `mcp_status` is frozen at spawn, so PR 1 could only tell
    // the user to restart. `mcp_reconnect` was then measured to pull in a
    // server the session had never loaded — so the row that says "not loaded"
    // can now fix itself.
    useStatus(ok([], [server({ name: 'justAdded', scope: 'local' })]));
    await mount();
    await click(button('Load it now'));
    expect(calls.find((c) => c.channel === 'reconnectServer')?.args).toEqual([
      'C:/p/acme',
      'L1',
      'justAdded',
    ]);
  });

  it('re-asks for the list afterwards, so the row moves out of not-loaded', async () => {
    useStatus(ok([], [server({ name: 'justAdded' })]));
    await mount();
    const before = statusCalls.length;
    await click(button('Load it now'));
    expect(statusCalls.length).toBeGreaterThan(before);
  });
});

describe('the global Reconnect stops saying "restart the session" (#729 PR 2)', () => {
  it('reconnects every server it knows about when there is a control channel', async () => {
    // #714 answered `restart-required` for a Direct session because nothing
    // could reach into it. That is no longer true, so the button must not say
    // it — and the old channel must not even be called.
    useStatus(
      ok(
        [runtimeServer({ name: 'a' }), runtimeServer({ name: 'b' })],
        [server({ name: 'c', scope: 'local' })]
      )
    );
    await mount();
    await click(button('Reconnect all'));
    const names = calls.filter((c) => c.channel === 'reconnectServer').map((c) => c.args[2]);
    expect(names).toEqual(['a', 'b', 'c']);
    expect(calls.map((c) => c.channel)).not.toContain('reconnect');
  });

  // A suspended card, or one whose control channel is not up: there is nothing to
  // send a control request TO, so the pane must not pretend. It used to fall back
  // to `mcp:reconnect` — typing `/mcp` into a PTY, the only thing that worked
  // there — and since #952 there is no fallback channel at all, so the claim is
  // that it reaches for NEITHER verb and says restart instead.
  it('asks main for nothing when there is no control channel', async () => {
    listAnswer = (folder) => ({ folder, servers: [server({ name: 'sentry' })], unreadable: [] });
    await mount(); // no status channel at all
    await click(button('Reconnect'));
    expect(calls.map((c) => c.channel)).not.toContain('reconnectServer');
    expect(text()).toContain('restart it to pick up changes');
  });

  it('SKIPS servers the user turned off — reconnect would silently re-enable them', async () => {
    // MEASURED (`probe-toggle-reconnect-interaction.mjs`): `mcp_reconnect`
    // against a disabled server takes it from `disabled` back to `connected`.
    // So an unfiltered Reconnect all undoes every toggle in the pane in one
    // press — the exact inverse of the persistence this PR exists to honour.
    useStatus(
      ok([
        runtimeServer({ name: 'on', status: 'connected' }),
        runtimeServer({ name: 'off', status: 'disabled' }),
        runtimeServer({ name: 'declined', scope: 'project', approval: 'disabled' }),
      ])
    );
    await mount();
    await click(button('Reconnect all'));
    const names = calls.filter((c) => c.channel === 'reconnectServer').map((c) => c.args[2]);
    expect(names).toEqual(['on']);
  });

  it('does not offer per-row Reconnect on a disabled row either', async () => {
    // Same measurement, row scale: the way back on is Turn on, which says what
    // it does, not Reconnect, which would do it as a side effect.
    useStatus(ok([runtimeServer({ name: 'off', status: 'disabled' })]));
    await mount();
    const labels = Array.from(rowFor('off').querySelectorAll('button')).map((b) =>
      b.textContent?.trim()
    );
    expect(labels).not.toContain('Reconnect');
    expect(labels).toContain('Turn on');
  });

  it('reconnects one name once, even when two scopes declare it', async () => {
    // `config.ts` deliberately does not dedupe across scopes, so the same name
    // is two rows — but it is one server to reconnect, and counting it twice
    // would inflate the total the notice reports.
    useStatus(
      ok([
        runtimeServer({ name: 'dup', scope: 'project' }),
        runtimeServer({ name: 'dup', scope: 'user' }),
      ])
    );
    await mount();
    await click(button('Reconnect all'));
    expect(calls.filter((c) => c.channel === 'reconnectServer')).toHaveLength(1);
  });

  it('reports how many failed rather than claiming success', async () => {
    let n = 0;
    statusAnswer = (_f, liveId) => ({
      sessionId: liveId,
      servers: [runtimeServer({ name: 'a' }), runtimeServer({ name: 'b' })],
      notLoaded: [],
      reason: 'ok',
    });
    reconnectServerAnswer = () =>
      ++n === 1 ? { ok: true, response: {} } : { ok: false, reason: 'refused', message: 'nope' };
    installBridge();
    await mount();
    await click(button('Reconnect all'));
    // THE COUNT IS THE SUCCESSES, not the total. Review caught it reporting the
    // total: "Reconnected 2 servers, but 1 didn't come back" argues with
    // itself, and the all-failed case read "Reconnected 3, but 3 didn't".
    expect(text()).toContain('Reconnected 1 server');
    expect(text()).toContain("1 didn't come back");
    expect(text()).not.toContain('Reconnected 2 servers');
  });

  it('says "none of them" rather than "Reconnected 0 servers" when all fail', async () => {
    statusAnswer = (_f, liveId) => ({
      sessionId: liveId,
      servers: [runtimeServer({ name: 'a' })],
      notLoaded: [],
      reason: 'ok',
    });
    reconnectServerAnswer = () => ({ ok: false, reason: 'timed-out', message: 'x' });
    installBridge();
    await mount();
    await click(button('Reconnect all'));
    expect(text()).toContain('none of them');
  });

  it('clears the spinner when the folder changes mid-loop', async () => {
    // Every in-flight action bails on an epoch mismatch WITHOUT clearing
    // `busy` — correct, but only the open/close effect was clearing it. A
    // folder switch mid-reconnect therefore froze every button in the pane
    // until close-and-reopen, and Reconnect all makes that window N × 10s.
    useStatus(ok([runtimeServer({ name: 'a' }), runtimeServer({ name: 'b' })]));
    await mount();
    await act(async () => {
      root.render(<McpManagerDialog open onClose={() => {}} folder="C:/p/other" liveId="L1" />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    // nothing is disabled — the pane is usable again
    const disabled = Array.from(host.querySelectorAll('button')).filter((b) => b.disabled);
    expect(disabled).toHaveLength(0);
  });
});

describe('controlFailure — the control channel speaks a different vocabulary', () => {
  const t = (k: string): string => k;
  it("passes the CLI's own sentence through on a refusal", () => {
    expect(controlFailure({ ok: false, reason: 'refused', message: 'Server not found: x' }, t)).toBe(
      'Server not found: x'
    );
  });

  it.each([
    ['not-stream', 'mcp.control.notStream'],
    ['session-gone', 'mcp.reconnect.no-session'],
    ['timed-out', 'mcp.control.timedOut'],
    ['invalid', 'mcp.error.refused'],
    // #1288: an AI with no live MCP controls is neither a refusal nor a fault
    ['unsupported', 'mcp.control.unsupported'],
  ])('maps %s to its own sentence', (reason, key) => {
    // NOT `failureMessage`'s vocabulary. "Claude Code isn't installed" and
    // "this session can't be asked" are different problems and read differently.
    expect(controlFailure({ ok: false, reason, message: '' } as never, t)).toBe(key);
  });
});

describe('runtimeStatus — the word for one row', () => {
  it.each([
    ['connected', 'connected'],
    ['pending', 'pending'],
    ['failed', 'failed'],
    ['needs-auth', 'pending'],
    ['unknown', 'unknown'],
  ])('maps %s to the %s token', (status, token) => {
    // `pending` reuses the needs-input hue rather than the failure one: a server
    // mid-handshake is a "wait", not a "wrong", and it is on screen for five
    // seconds of every fresh session.
    expect(runtimeStatus(runtimeServer({ name: 'x', status: status as never })).token).toBe(token);
  });
});

/**
 * Who may sign in, and who may sign out (#734).
 *
 * The table IS the feature. #729 PR 2 shipped a `needs-auth` label with nothing
 * behind it, and the rule that fixes it has two deliberate widenings past the
 * obvious one — both asserted here so a later tidy-up cannot quietly undo them.
 */
describe('authControls — the sign-in rule', () => {
  const at = (over: Partial<McpRuntimeServer>): ReturnType<typeof authControls> =>
    authControls(runtimeServer({ name: 'x', ...over }));

  it.each([['needs-auth' as const], ['connected' as const], ['failed' as const]])(
    'offers nothing on a stdio row (%s)',
    (status) => {
      // REFUSED BY TYPE, measured: `Server type "stdio" does not support OAuth
      // authentication`, and `Cannot clear auth for server type "stdio"`. A
      // button that cannot work is worse than no button.
      expect(at({ status, transport: 'stdio' })).toEqual({ signIn: false, signOut: false });
    }
  );

  it('offers BOTH on a row that says it needs signing in', () => {
    // Sign out as well as in, because the success path of `mcp_authenticate` has
    // never been observed — no connector exists on the build machine. If a
    // sign-in half-completes on a real one, sign-out-then-in is the only
    // recovery that does not involve the CLI's credential store by hand.
    expect(at({ status: 'needs-auth', transport: 'http' })).toEqual({
      signIn: true,
      signOut: true,
    });
  });

  it.each([['failed' as const], ['unknown' as const]])(
    'offers both on a remote %s row, not only on `needs-auth`',
    (status) => {
      // THE WIDENING THAT MATTERS. `needs-auth` is mapped SPECULATIVELY in
      // `status.ts` — no connector has ever produced that word for us — so
      // gating this ticket's only fix on it risks shipping a button nothing can
      // reach, which is indistinguishable from the bug being fixed.
      expect(at({ status, transport: 'unknown' })).toEqual({ signIn: true, signOut: true });
    }
  );

  it('offers NOTHING on a connected remote row — the button that broke things', () => {
    // FOUND IN REVIEW. An earlier draft gave every connected non-stdio row a
    // Sign out button, on the reasoning that it must be "signed in and working".
    // It cannot know that: an http server authenticated by an Authorization
    // header is connected and holds no OAuth credential, and a builtin reports
    // no `config` at all so it reads as `unknown`. On the sixteen-server machine
    // this feature exists for, that was a Sign out button on nearly every row —
    // each one able to break a working server, with a repair path (sign-in) that
    // nobody has ever seen succeed.
    expect(at({ status: 'connected', transport: 'http' })).toEqual({
      signIn: false,
      signOut: false,
    });
    expect(at({ status: 'connected', transport: 'unknown' })).toEqual({
      signIn: false,
      signOut: false,
    });
  });

  it.each([['pending' as const], ['disabled' as const]])('offers nothing on a %s row', (status) => {
    // `pending` is mid-handshake — five seconds of every fresh session, not a
    // problem to act on. `disabled` is the user's own switch, and the way back
    // is Turn on; a second control there is how `runtimeStatus` describes
    // building a loop nobody can escape.
    expect(at({ status, transport: 'http' })).toEqual({ signIn: false, signOut: false });
  });

  it.each([['pending' as const], ['disabled' as const]])(
    'offers nothing when APPROVAL decided the row (%s)',
    (approval) => {
      // Approval is a different lock and this is not its key — the same
      // precedence the toggle already respects. `unknown`: a server the session
      // has not shown running, so the approval word still stands (#1500).
      expect(at({ status: 'unknown', transport: 'http', approval })).toEqual({
        signIn: false,
        signOut: false,
      });
    }
  );

  it('offers sign-in on a needs-auth row even if the approval guess says pending (#1500)', () => {
    // The CLI only asks a server it STARTED for a sign-in, so it was approved.
    expect(at({ status: 'needs-auth', transport: 'http', approval: 'pending' })).toEqual({
      signIn: true,
      signOut: true,
    });
  });

  it('a REJECTED row that is not running offers nothing', () => {
      expect(at({ status: 'failed', transport: 'http', approval: 'disabled' })).toEqual({
        signIn: false,
        signOut: false,
      });
    }
  );
});

describe('it can be resized, and nothing in it clips (#1630)', () => {
  it('draws the shared resize handles, starts at its usual size, and scrolls only its body', async () => {
    useStatus(ok([runtimeServer({ name: 'sentry' })]));
    await mount();
    const dialog = host.querySelector<HTMLElement>('[data-testid="mcp-manager"]')!;
    for (const edge of ['right', 'bottom', 'corner']) {
      expect(dialog.querySelector(`[data-dialog-resize="${edge}"]`), edge).not.toBeNull();
    }
    expect(dialog.style.inlineSize).toBe('min(560px, 94vw)');
    expect(dialog.style.maxBlockSize).toBe('80vh');
    const body = dialog.querySelector<HTMLElement>('[data-mcp-body]')!;
    expect(body.style.overflow).toBe('auto');
    // the rows scroll; the header and the action bar do not
    expect(body.querySelector('[data-mcp-server="sentry"]')).not.toBeNull();
    const add = button('Add server…');
    expect(add).not.toBeNull();
    expect(body.contains(add)).toBe(false);
    expect(dialog.querySelector('[data-mcp-footer]')).not.toBeNull();
  });

  it("a row's buttons sit in one wrapping group after the status word, which stays the name block's neighbour", async () => {
    useStatus(
      ok([runtimeServer({ name: 'linear', transport: 'http', status: 'needs-auth', readOnly: false })])
    );
    await mount();
    const row = host.querySelector<HTMLElement>('[data-mcp-server="linear"]')!;
    expect(row.style.flexWrap).toBe('wrap');
    const nameBlock = row.querySelector('[data-mcp-name]')!.parentElement!;
    const status = nameBlock.nextElementSibling as HTMLElement;
    expect(status.textContent).toBe('needs sign-in');
    const actions = row.querySelector<HTMLElement>('[data-mcp-actions]')!;
    expect(status.nextElementSibling).toBe(actions);
    expect(actions.style.flexWrap).toBe('wrap');
    expect(Array.from(actions.querySelectorAll('button')).map((b) => b.textContent)).toContain('Sign in');
  });

  it('the scroll keys reach the body while the dialog itself has focus, and only then', async () => {
    useStatus(ok([runtimeServer({ name: 'sentry' })]));
    await mount();
    const dialog = host.querySelector<HTMLElement>('[data-testid="mcp-manager"]')!;
    const key = (target: HTMLElement, k: string): boolean => {
      const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
      act(() => {
        target.dispatchEvent(ev);
      });
      return ev.defaultPrevented;
    };
    expect(key(dialog, 'PageDown')).toBe(true);
    expect(key(dialog, 'End')).toBe(true);
    expect(key(dialog, 'a')).toBe(false);
    // from a button, the keys keep their own meaning
    expect(key(button('Add server…')!, 'ArrowDown')).toBe(false);
  });

  it('puts the whole command line in a tooltip, since the row clips it to one line', async () => {
    const args = ['-y', '@modelcontextprotocol/server-filesystem', 'C:/a/very/long/path/that/will/not/fit'];
    listAnswer = (folder) => ({
      folder,
      servers: [server({ name: 'files', target: 'npx', args })],
      unreadable: [],
    });
    await mount('C:/p/acme', null);
    const row = host.querySelector<HTMLElement>('[data-mcp-server="files"]')!;
    const full = ['npx', ...args].join(' ');
    const line = Array.from(row.querySelectorAll<HTMLElement>('div')).find((d) => d.textContent === full)!;
    expect(line.title).toBe(full);
  });
});
