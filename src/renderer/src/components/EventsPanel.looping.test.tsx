// @vitest-environment jsdom
// #1668: the "same failure again and again" row. Peek and Stop only (Dan,
// 2026-12-14), and the quoted error line is untrusted text.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { EventsPanel } from './EventsPanel';
import type { EventDto } from '../model/types';
import type { LoopingDto } from '../../../shared/repeated-failure';
import type { RailSession } from './SessionsRail';
import { registerPromptPort } from '../lib/prompt-port';
import { V2 } from './events-panel-test-props';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;

const interrupt = vi.fn();
const ack = vi.fn();
const onFocus = vi.fn();
const onVisit = vi.fn();

const looping = (over: Partial<LoopingDto> = {}): LoopingDto => ({
  count: 8,
  windowMinutes: 20,
  tool: 'Bash',
  line: 'FAIL src/a.test.ts > adds',
  seq: 42,
  ...over,
});

const row = (l: LoopingDto): EventDto => ({
  id: 9,
  sessionId: 'live-a',
  kind: 'looping',
  at: '2026-12-14T10:00:00.000Z',
  looping: l,
});

const session: RailSession = {
  id: 'card-a',
  title: 'Alpha',
  status: 'working',
  liveId: 'live-a',
} as unknown as RailSession;

async function render(events: readonly EventDto[]): Promise<void> {
  await act(async () => {
    root!.render(
      <EventsPanel
        sessions={[session]}
        events={events}
        queueEvents={events}
        visited={new Set<number>()}
        onFocus={onFocus}
        onVisit={onVisit}
        queueBinding="Ctrl+Space"
        {...V2}
      />
    );
  });
}

async function click(el: Element | null): Promise<void> {
  if (!el) throw new Error('nothing to click');
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  interrupt.mockReset();
  ack.mockReset();
  onFocus.mockReset();
  onVisit.mockReset();
  interrupt.mockResolvedValue(true);
  (globalThis as unknown as { window: { switchboard: unknown } }).window.switchboard = {
    sessions: { interrupt },
    events: { ack, dismiss: vi.fn() },
  };
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await initI18nForTests();
});

afterEach(async () => {
  if (root) {
    const r = root;
    root = null;
    await act(async () => r.unmount());
  }
});

describe('the looping row', () => {
  it('says how many times in how long, and quotes the line', async () => {
    await render([row(looping())]);
    expect(host.textContent).toContain('Same failure 8 times in the last 20 minutes');
    const quote = host.querySelector('[data-testid="event-looping-line"]');
    expect(quote?.textContent).toBe('FAIL src/a.test.ts > adds');
  });

  it('renders the quoted line as TEXT, never as markup', async () => {
    await render([row(looping({ line: '<img src=x onerror=alert(1)><b>bold</b>' }))]);
    const quote = host.querySelector('[data-testid="event-looping-line"]')!;
    expect(quote.querySelector('img, b')).toBeNull();
    expect(quote.textContent).toBe('<img src=x onerror=alert(1)><b>bold</b>');
  });

  it('offers exactly two actions: Peek and Stop', async () => {
    await render([row(looping())]);
    const box = host.querySelector('[data-event-looping]')!;
    expect([...box.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Peek', 'Stop']);
  });

  it('Stop is the session’s ordinary interrupt, and does not open the card', async () => {
    await render([row(looping())]);
    await click(host.querySelector('[data-event-looping-stop]'));
    expect(interrupt).toHaveBeenCalledWith('live-a');
    expect(onFocus).not.toHaveBeenCalled();
    expect(ack).not.toHaveBeenCalled();
  });

  it('Peek opens the card and jumps to the last failure’s block', async () => {
    const jump = vi.fn(() => true);
    const off = registerPromptPort('live-a', {
      prompts: () => [],
      truncated: () => false,
      jump,
      jumpToAgent: () => false,
      recall: () => {},
    });
    try {
      await render([row(looping({ seq: 77 }))]);
      await click(host.querySelector('[data-event-looping-peek]'));
      expect(onFocus).toHaveBeenCalledWith('card-a');
      expect(onVisit).toHaveBeenCalledWith(9);
      expect(jump).toHaveBeenCalledWith(77);
      expect(interrupt).not.toHaveBeenCalled();
    } finally {
      off();
    }
  });

  it('Stop is greyed, with the reason, when the session’s AI cannot be stopped from here (as the card’s own Stop)', async () => {
    (window as unknown as { switchboard: { sessions: Record<string, unknown> } }).switchboard.sessions.controls = () =>
      Promise.resolve({ ai: 'Codex', has: [] });
    await render([row(looping())]);
    await act(async () => {
      for (let i = 0; i < 4; i++) await Promise.resolve();
    });
    const stop = host.querySelector<HTMLButtonElement>('[data-event-looping-stop]')!;
    expect(stop.disabled).toBe(true);
    expect(stop.title).toContain('Codex');
    await click(stop);
    expect(interrupt).not.toHaveBeenCalled();
  });

  it('names its buttons after the session, for a screen reader', async () => {
    await render([row(looping())]);
    expect(host.querySelector('[data-event-looping-peek]')?.getAttribute('aria-label')).toBe(
      'Peek at the last failure in Alpha'
    );
    expect(host.querySelector('[data-event-looping-stop]')?.getAttribute('aria-label')).toBe('Stop Alpha');
  });
});
