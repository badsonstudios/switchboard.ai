// @vitest-environment jsdom
//
// #1663 — the three conversation-text-size commands: their chords, that they
// cannot collide with window zoom's, that they move the stored size, and that a
// press at a bound is refused with a reason rather than in silence.
//
// A file of its own rather than more of `command-set.test.ts`: these need the
// ui blob (jsdom + a bridge), which the seed-set tests deliberately do not.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { buildCommands, type CommandDeps } from './command-set';
import { matchesBinding, type Command, type CommandContext } from './commands';
import {
  CONVERSATION_TEXT_SIZE_KEY,
  MAX_CONVERSATION_TEXT_SIZE,
  MIN_CONVERSATION_TEXT_SIZE,
  getConversationTextSize,
  setConversationTextSize,
} from './conversation-text-size';
import { loadUiState, uiGet } from './ui-state';
import en from '../../../shared/i18n/locales/en.json';

/** Every dep a mock; these commands use none of them, which is the point. */
const deps = new Proxy({} as CommandDeps, {
  get: (_t, key) => (key === 'dispatchTemplates' ? [] : vi.fn(() => true)),
});

const ctx: CommandContext = { sessions: [], activeCardId: null, activeGroupId: null, attentionCount: 0 };
const byId = (id: string): Command => buildCommands(deps).find((c) => c.id === id)!;

beforeEach(async () => {
  (window as unknown as { switchboard: unknown }).switchboard = {
    workspace: { getUi: () => Promise.resolve({}), setUi: () => undefined },
  };
  await loadUiState();
  setConversationTextSize(100);
});

describe('conversation text size commands (#1663)', () => {
  it('Bigger, Smaller and Reset are View commands on Ctrl+Alt+= / - / 0', () => {
    expect(byId('view.conversationText.bigger').binding).toBe('Mod+Alt+=');
    expect(byId('view.conversationText.smaller').binding).toBe('Mod+Alt+-');
    expect(byId('view.conversationText.reset').binding).toBe('Mod+Alt+0');
    for (const a of ['bigger', 'smaller', 'reset']) {
      const c = byId(`view.conversationText.${a}`);
      expect(c.categoryKey, a).toBe('commands.category.view');
      // never while typing: AltGr is Ctrl+Alt, and AltGr+0 types `}` or `@`
      expect(c.scope, a).toBe('app');
    }
  });

  it('their chords are not window zoom’s, and window zoom’s are not theirs', () => {
    const press = (key: string, code: string) => ({
      key,
      code,
      ctrlKey: true,
      metaKey: false,
      shiftKey: false,
      altKey: true,
    });
    const chords = [press('=', 'Equal'), press('-', 'Minus'), press('0', 'Digit0')];
    const ids = ['bigger', 'smaller', 'reset'];
    chords.forEach((e, i) => {
      expect(matchesBinding(e, byId(`view.conversationText.${ids[i]}`).binding!, 'other')).toBe(true);
    });
    // …and plain Ctrl+= / - / 0 (window zoom's, claimed in main) are not
    // text-size chords. The other direction — main's zoom matcher refusing any
    // chord with Alt — is pinned in `main/window-zoom.test.ts`.
    chords.forEach((e, i) => {
      const plain = { ...e, altKey: false };
      expect(matchesBinding(plain, byId(`view.conversationText.${ids[i]}`).binding!, 'other')).toBe(false);
    });
  });

  it('a press moves the stored size one step, and Reset brings it back', () => {
    byId('view.conversationText.bigger').run(ctx);
    expect(getConversationTextSize()).toBe(110);
    expect(uiGet(CONVERSATION_TEXT_SIZE_KEY, undefined)).toBe(110);
    byId('view.conversationText.bigger').run(ctx);
    expect(getConversationTextSize()).toBe(125);
    byId('view.conversationText.reset').run(ctx);
    expect(getConversationTextSize()).toBe(100);
    byId('view.conversationText.smaller').run(ctx);
    expect(getConversationTextSize()).toBe(90);
  });

  it('at a bound the command is disabled, with a reason that resolves', () => {
    const reason = (id: string): string | undefined => {
      const key = byId(id).disabledReasonKey!.replace('commands.disabled.', '');
      return (en.commands.disabled as Record<string, string>)[key];
    };
    // at the default, only Reset has nothing to do
    expect(byId('view.conversationText.reset').enabled?.(ctx)).toBe(false);
    expect(reason('view.conversationText.reset')).toBeTruthy();
    expect(byId('view.conversationText.bigger').enabled?.(ctx)).toBe(true);
    expect(byId('view.conversationText.smaller').enabled?.(ctx)).toBe(true);

    setConversationTextSize(MAX_CONVERSATION_TEXT_SIZE);
    expect(byId('view.conversationText.bigger').enabled?.(ctx)).toBe(false);
    expect(reason('view.conversationText.bigger')).toBeTruthy();

    setConversationTextSize(MIN_CONVERSATION_TEXT_SIZE);
    expect(byId('view.conversationText.smaller').enabled?.(ctx)).toBe(false);
    expect(reason('view.conversationText.smaller')).toBeTruthy();
  });
});
