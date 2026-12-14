// @vitest-environment jsdom
// The `/` popup labels a skill an MCP server serves with THAT SERVER'S NAME,
// finds it by that name, and says when such skills are not listed yet
// (issue 1662; Dan, 2026-12-14: "a skill that comes from an MCP server carries
// a small label naming that server").
//
// Mounted through the REAL panel contribution, with the same bridge stub as
// `FeedView.slash-notice.test.tsx`.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { sessionPanels } from '../extensibility/panels';
import { PanelContext } from '../extensibility/contributions';
import { loadUiState } from '../lib/ui-state';
import type { SlashCommand, SlashHint } from '../../../shared/slash-commands';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

if (typeof Element.prototype.scrollIntoView !== 'function') {
  Element.prototype.scrollIntoView = () => {};
}

const COMMANDS: SlashCommand[] = [
  { name: 'claude_ai_Gmail:triage', description: 'Sort the inbox', source: 'mcp', server: 'claude.ai Gmail' },
  { name: 'clear', description: 'Clear the conversation', source: 'builtin' },
  { name: 'code-review:review', description: 'Review a PR', source: 'builtin' },
  { name: 'DeepWiki:ask', description: 'Ask about a repo', source: 'mcp', server: 'DeepWiki' },
  { name: 'startup', description: 'Load project context', source: 'project-skill' },
];

const roots: Root[] = [];

function stubBridge(hints: SlashHint[]): void {
  (window as unknown as { switchboard: unknown }).switchboard = {
    transcripts: { blocks: () => Promise.resolve([]), onBlock: () => () => {}, onReset: () => () => {} },
    pty: { input: () => {} },
    workspace: { getUi: () => Promise.resolve({}), setUi: () => {} },
    sessions: {
      slashCommands: () => Promise.resolve(COMMANDS),
      slashHints: () => Promise.resolve(hints),
      summaries: () => Promise.resolve([]),
      resolveMentions: (_id: string, text: string) => Promise.resolve({ ok: true, prompt: text }),
      submitPrompt: vi.fn(() => Promise.resolve(true)),
    },
  };
}

const feedPanel = sessionPanels.find((p) => p.id === 'feed')!;

async function mount(): Promise<HTMLElement> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  const ctx: PanelContext = {
    sessionId: 'live-t',
    cardId: 'card-t',
    title: 'Trading',
    visible: true,
    dockEpoch: 0,
    theme: 'nordic',
    colorScheme: 'dark',
    changed: 0,
    transport: 'stream',
    controlsLock: null,
    setView: () => {},
  };
  await act(async () => {
    root.render(feedPanel.render(ctx));
  });
  return host;
}

const boxOf = (host: HTMLElement): HTMLTextAreaElement => host.querySelector('textarea')!;
const noticeOf = (host: HTMLElement): HTMLElement | null => host.querySelector('[data-slash-notice]');
/** each option as `label | badge` */
const rowsOf = (host: HTMLElement): string[] =>
  [...host.querySelectorAll<HTMLElement>('[data-completion-list] [role="option"]')].map(
    (o) =>
      `${o.querySelector('[data-completion-label]')!.textContent} | ${o.querySelector('[data-completion-badge]')!.textContent}`
  );
const badgeOf = (host: HTMLElement, label: string): HTMLElement =>
  [...host.querySelectorAll<HTMLElement>('[data-completion-list] [role="option"]')]
    .find((o) => o.querySelector('[data-completion-label]')!.textContent === label)!
    .querySelector<HTMLElement>('[data-completion-badge]')!;

async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 4; i++) await Promise.resolve();
  });
}

async function type(host: HTMLElement, text: string): Promise<void> {
  const box = boxOf(host);
  const valueProp = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!;
  await act(async () => {
    valueProp.set!.call(box, text);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await flush();
}

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  );
  await initI18nForTests();
  await loadUiState();
});

afterEach(async () => {
  while (roots.length) {
    const r = roots.pop()!;
    await act(async () => r.unmount());
  }
  vi.unstubAllGlobals();
});

describe('the slash popup names the MCP server a skill comes from (issue 1662)', () => {
  it("tags a server's skill with the server's name; every other row reads as before", async () => {
    stubBridge([]);
    const host = await mount();
    await type(host, '/');
    expect(rowsOf(host)).toEqual([
      '/claude_ai_Gmail:triage | claude.ai Gmail',
      '/clear | CLI',
      '/code-review:review | CLI',
      '/DeepWiki:ask | DeepWiki',
      '/startup | skill',
    ]);
    // what the tag means, for the person who hovers
    expect(badgeOf(host, '/DeepWiki:ask').title).toBe('A skill from the MCP server DeepWiki');
    expect(badgeOf(host, '/clear').title).toBe('');
  });

  it("typing the server's name narrows the list to that server's skills", async () => {
    stubBridge([]);
    const host = await mount();
    await type(host, '/deepwiki');
    expect(rowsOf(host)).toEqual(['/DeepWiki:ask | DeepWiki']);
    // `claude.ai` is in no command name — the CLI wrote `claude_ai_` — only in the server's
    await type(host, '/claude.ai');
    expect(rowsOf(host)).toEqual(['/claude_ai_Gmail:triage | claude.ai Gmail']);
  });

  it('says in one line that MCP server skills are not listed yet, when main says so', async () => {
    stubBridge([{ kind: 'mcp-skills-later' }]);
    const host = await mount();
    await type(host, '/c');
    const line = noticeOf(host)!.querySelector<HTMLElement>('[data-slash-mcp-later]')!;
    expect(line.textContent).toBe(
      'Skills from your MCP servers are added to this list after your first message, when Claude Code sends its own list.'
    );
    expect(noticeOf(host)!.querySelector('[data-slash-misplaced]')).toBeNull();
  });

  it('and says nothing of the kind when main does not', async () => {
    stubBridge([]);
    const host = await mount();
    await type(host, '/c');
    expect(noticeOf(host)).toBeNull();
  });
});
