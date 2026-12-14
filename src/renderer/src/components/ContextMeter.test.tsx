// @vitest-environment jsdom
// The context meter under the prompt box (#715).
//
// What it promises: the figure is the one the SESSION gave; it is asked for
// when the card appears, at both ends of a turn, when the model changes, and
// now and then while a turn runs; the three states are told apart by more than
// colour; and when the session gives no answer there is no meter, never 0%.
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeAll, beforeEach, afterEach, onTestFinished as afterTest, vi } from 'vitest';
import { initI18nForTests } from '../i18n/test-i18n';
import type { ControlVerdict } from '../../../shared/control';
import { CONTEXT_POLL_MS, CONTEXT_RETRY_MS, CONTEXT_SETTLE_MS, ContextMeter, formatCount } from './ContextMeter';
import { setDocumentOpener } from '../lib/document-open';

/** every render of the meter, counted through the one hook it calls first */
const drawn = vi.hoisted(() => ({ n: 0 }));
vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>();
  return {
    ...actual,
    useTranslation: (...args: Parameters<typeof actual.useTranslation>) => {
      drawn.n += 1;
      return actual.useTranslation(...args);
    },
  };
});

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;
/** what the "session" answers next; `null` is no answer at all */
let answer: Record<string, unknown> | null;
let calls: string[];

const USAGE = { percentage: 19, totalTokens: 38913, maxTokens: 200000, autoCompactAt: 167000 };

function installBridge(withChannel = true): void {
  (window as unknown as { switchboard: unknown }).switchboard = {
    sessions: withChannel
      ? {
          contextUsage: (id: string): Promise<ControlVerdict> => {
            calls.push(id);
            return Promise.resolve(
              answer
                ? { ok: true, response: answer }
                : { ok: false, reason: 'timed-out', message: 'no answer' }
            );
          },
        }
      : {},
  };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) await act(async () => Promise.resolve());
}

async function mount(
  props: { liveId?: string; working?: boolean; model?: string | null; refresh?: number } = {}
): Promise<void> {
  if (!root) {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  }
  await act(async () => {
    root!.render(
      <ContextMeter
        liveId={props.liveId ?? 'live-1'}
        working={props.working ?? false}
        model={'model' in props ? props.model : 'claude-opus-5-5'}
        refresh={props.refresh}
      />
    );
  });
  await settle();
}

const meter = (): HTMLElement | null =>
  host.querySelector<HTMLElement>('[data-testid="composer-context"]');

beforeAll(async () => {
  await initI18nForTests();
});

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  answer = { ...USAGE };
  calls = [];
  installBridge();
});

afterEach(async () => {
  vi.useRealTimers();
  if (root) {
    const r = root;
    root = null;
    await act(async () => r.unmount());
  }
});

describe('what the meter shows (issue 715)', () => {
  it('the figure the SESSION gave, asked for the composer’s own session', async () => {
    await mount({ liveId: 'live-7' });
    expect(calls).toEqual(['live-7']);
    expect(meter()!.textContent).toBe('context 19%');
    expect(meter()!.getAttribute('aria-valuenow')).toBe('19');
    expect(meter()!.getAttribute('role')).toBe('meter');
    expect(meter()!.getAttribute('aria-label')).toBe('Context used');
  });

  it('the bar is as long as the figure', async () => {
    await mount();
    const fill = meter()!.querySelector<HTMLElement>('.context-meter-fill')!;
    expect(fill.style.inlineSize).toBe('19%');
  });

  it('the hover gives the counts, and where Claude Code compacts on its own', async () => {
    await mount();
    const title = meter()!.getAttribute('title')!;
    expect(title).toContain('19% full');
    expect(title).toContain('38,913 of 200,000 tokens');
    expect(title).toContain('compacts the conversation on its own at about 167,000');
  });

  it('says nothing about compaction when the session gave no such point', async () => {
    answer = { ...USAGE, autoCompactAt: null };
    await mount();
    expect(meter()!.getAttribute('title')).not.toContain('compacts');
  });

  it('with no counts, the hover still says the figure and claims no more', async () => {
    answer = { percentage: 33, totalTokens: null, maxTokens: null, autoCompactAt: null };
    await mount();
    expect(meter()!.getAttribute('title')).toBe("This session's context is 33% full.");
  });
});

describe('the three states', () => {
  it('plain below 60', async () => {
    answer = { ...USAGE, percentage: 59 };
    await mount();
    expect(meter()!.dataset.contextLevel).toBe('normal');
    expect(meter()!.getAttribute('title')).not.toContain('Compact');
  });

  it('filling from 60: marked, and the hover points at Compact and Clear', async () => {
    answer = { ...USAGE, percentage: 60 };
    await mount();
    expect(meter()!.dataset.contextLevel).toBe('filling');
    expect(meter()!.getAttribute('title')).toContain('filling up: Compact or Clear');
  });

  it('nearly full from 80', async () => {
    answer = { ...USAGE, percentage: 80 };
    await mount();
    expect(meter()!.dataset.contextLevel).toBe('nearly-full');
    expect(meter()!.getAttribute('title')).toContain('nearly full');
  });

  it('the state is in the NUMBER too, never colour alone', async () => {
    answer = { ...USAGE, percentage: 86 };
    await mount();
    expect(meter()!.querySelector('.context-meter-number')!.textContent).toBe('context 86%');
    expect(meter()!.getAttribute('aria-valuetext')).toContain('86 percent');
  });
});

describe('when it asks', () => {
  it('again when a turn starts and when it ends', async () => {
    await mount({ working: false });
    await mount({ working: true });
    answer = { ...USAGE, percentage: 44 };
    await mount({ working: false });
    expect(calls).toHaveLength(3);
    expect(meter()!.textContent).toBe('context 44%');
  });

  it('now and then WHILE a turn runs, and not while nothing is running', async () => {
    vi.useFakeTimers();
    await mount({ working: true });
    expect(calls).toHaveLength(1);
    answer = { ...USAGE, percentage: 31 };
    await act(async () => void vi.advanceTimersByTime(CONTEXT_POLL_MS + 10));
    await settle();
    expect(calls).toHaveLength(2);
    expect(meter()!.textContent).toBe('context 31%');

    await mount({ working: false });
    const idle = calls.length;
    await act(async () => void vi.advanceTimersByTime(CONTEXT_POLL_MS * 3));
    await settle();
    expect(calls).toHaveLength(idle);
  });

  it('again when the model changes: the window is a different size', async () => {
    await mount({ model: 'claude-opus-5-5' });
    answer = { percentage: 18, totalTokens: 35607, maxTokens: 200000, autoCompactAt: 167000 };
    await mount({ model: 'haiku' });
    expect(calls).toHaveLength(2);
    expect(meter()!.textContent).toBe('context 18%');
  });

  it('after Compact or Clear: at once, and once more shortly after, with no turn needed', async () => {
    // the two things that EMPTY the window. The first read can beat the command
    // to the session and come back with the old figure; the second cannot.
    vi.useFakeTimers();
    answer = { ...USAGE, percentage: 91 };
    await mount({ refresh: 0 });
    expect(calls).toHaveLength(1);
    await mount({ refresh: 1 });
    expect(calls).toHaveLength(2);
    expect(meter()!.textContent).toBe('context 91%'); // too early: still the old figure
    answer = { ...USAGE, percentage: 4 };
    await act(async () => void vi.advanceTimersByTime(CONTEXT_SETTLE_MS + 10));
    await settle();
    expect(calls).toHaveLength(3);
    expect(meter()!.textContent).toBe('context 4%');
  });

  it('a bridge that THROWS instead of rejecting draws nothing and throws nothing', async () => {
    (window as unknown as { switchboard: unknown }).switchboard = {
      sessions: {
        contextUsage: () => {
          throw new Error('bridge exploded');
        },
      },
    };
    await mount();
    expect(meter()).toBeNull();
  });

  it('a different session starts from nothing, not from the last one’s figure', async () => {
    await mount({ liveId: 'live-1' });
    expect(meter()).not.toBeNull();
    answer = null;
    await mount({ liveId: 'live-2' });
    expect(meter()).toBeNull();
  });
});

describe('when there is no answer', () => {
  it('⚠️ no meter at all, never 0%', async () => {
    answer = null;
    await mount();
    expect(meter()).toBeNull();
  });

  it('an answer with no usable figure is no meter either', async () => {
    answer = { percentage: 'lots' };
    await mount();
    expect(meter()).toBeNull();
  });

  it('asks once more a little later (a session still starting), and only once', async () => {
    vi.useFakeTimers();
    answer = null;
    await mount();
    expect(calls).toHaveLength(1);
    answer = { ...USAGE };
    await act(async () => void vi.advanceTimersByTime(CONTEXT_RETRY_MS + 10));
    await settle();
    expect(calls).toHaveLength(2);
    expect(meter()!.textContent).toBe('context 19%');

    // and a session that never answers is not asked for ever
    answer = null;
    await mount({ liveId: 'live-9' });
    await act(async () => void vi.advanceTimersByTime(CONTEXT_RETRY_MS + 10));
    await settle();
    const after = calls.filter((c) => c === 'live-9').length;
    await act(async () => void vi.advanceTimersByTime(CONTEXT_RETRY_MS * 5));
    await settle();
    expect(calls.filter((c) => c === 'live-9')).toHaveLength(after);
    expect(after).toBe(2);
  });

  it('a read that fails mid-session KEEPS the last figure: the window did not empty', async () => {
    await mount({ working: false });
    answer = null;
    await mount({ working: true });
    expect(meter()!.textContent).toBe('context 19%');
  });

  it('a bridge with no such channel draws nothing and throws nothing', async () => {
    installBridge(false);
    await mount();
    expect(meter()).toBeNull();
    expect(calls).toEqual([]);
  });
});

describe('formatCount (#716)', () => {
  it('says a count the way the language does, the same as toLocaleString', () => {
    expect(formatCount(38913, 'en')).toBe((38913).toLocaleString('en'));
    expect(formatCount(200000, 'de')).toBe((200000).toLocaleString('de'));
  });

  it('a language tag the platform rejects falls back rather than throwing in render', () => {
    expect(() => formatCount(1234, 'not a tag!!')).not.toThrow();
    expect(formatCount(1234, 'not a tag!!')).toBe((1234).toLocaleString());
  });
});

describe('it does not redraw with the composer (#716)', () => {
  it('a parent render with the same four props does not render the meter again', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const draw = async (): Promise<void> => {
      await act(async () => {
        root!.render(<ContextMeter liveId="live-1" working={false} model="claude-opus-5-5" />);
      });
      await settle();
    };
    await draw();
    expect(meter()!.textContent).toBe('context 19%');
    const settled = drawn.n;
    // the composer renders on every keystroke and hands the meter the same
    // props each time: nothing about the context window changed
    await draw();
    await draw();
    expect(drawn.n).toBe(settled);
    expect(meter()!.textContent).toBe('context 19%');
  });
});

describe('the instruction files the session loaded (#1739)', () => {
  const FILES = [
    { path: 'C:/Users/u/.claude/CLAUDE.md', type: 'User', tokens: 742 },
    { path: 'C:/work/app/CLAUDE.md', type: 'Project', tokens: 1204 },
    { path: 'C:/Users/u/.claude/projects/app/memory/MEMORY.md', type: 'AutoMem', tokens: 88 },
    { path: 'C:/work/app/odd.md', type: 'Brand new scope', tokens: null },
  ];
  const popover = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-testid="context-files"]');
  const rows = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>('[data-testid="context-file"]'));
  const click = async (el: Element): Promise<void> => {
    await act(async () => {
      (el as HTMLElement).click();
    });
  };
  let opened: string[];

  beforeEach(() => {
    opened = [];
    setDocumentOpener((p) => opened.push(p));
  });
  afterEach(() => setDocumentOpener(null));

  it('with no list the meter is the plain read-out it was: no popup, no tab stop, click does nothing', async () => {
    await mount();
    expect(meter()!.hasAttribute('tabindex')).toBe(false);
    expect(meter()!.hasAttribute('aria-expanded')).toBe(false);
    expect(meter()!.hasAttribute('data-has-files')).toBe(false);
    expect(meter()!.getAttribute('title')).not.toContain('Instruction files');
    await click(meter()!);
    expect(popover()).toBeNull();
  });

  it('an EMPTY list, or one with no usable row, is no list', async () => {
    answer = { ...USAGE, instructionFiles: [] };
    await mount();
    expect(meter()!.hasAttribute('data-has-files')).toBe(false);
    answer = { ...USAGE, instructionFiles: [{ path: 3 }, null, 'x'] };
    await mount({ refresh: 1 });
    expect(meter()!.hasAttribute('data-has-files')).toBe(false);
  });

  it('the hover says how many, and a click lists each with scope, name, path and tokens', async () => {
    answer = { ...USAGE, instructionFiles: FILES };
    await mount();
    expect(meter()!.getAttribute('title')).toContain('Instruction files loaded: 4. Click to see them.');
    expect(meter()!.getAttribute('tabindex')).toBe('0');
    expect(meter()!.getAttribute('aria-expanded')).toBe('false');
    await click(meter()!);
    expect(popover()).not.toBeNull();
    expect(meter()!.getAttribute('aria-expanded')).toBe('true');
    // the meter names the list it opened
    expect(meter()!.getAttribute('aria-controls')).toBe(popover()!.id);
    expect(popover()!.getAttribute('role')).toBe('group');
    expect(popover()!.textContent).toContain('Instruction files this session loaded');
    const r = rows();
    expect(r).toHaveLength(4);
    const text = (el: HTMLElement, id: string): string | null =>
      el.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;
    expect(text(r[0], 'context-file-scope')).toBe('User');
    expect(text(r[0], 'context-file-name')).toBe('CLAUDE.md');
    expect(text(r[0], 'context-file-path')).toBe('C:/Users/u/.claude/CLAUDE.md');
    expect(text(r[0], 'context-file-tokens')).toBe('about 742 tokens');
    expect(text(r[1], 'context-file-scope')).toBe('Project');
    expect(text(r[1], 'context-file-tokens')).toBe('about 1,204 tokens');
    expect(text(r[2], 'context-file-scope')).toBe('Memory');
    expect(text(r[2], 'context-file-name')).toBe('MEMORY.md');
    // a scope word the CLI may add later is shown as the CLI wrote it; no count, no claim
    expect(text(r[3], 'context-file-scope')).toBe('Brand new scope');
    expect(text(r[3], 'context-file-tokens')).toBeNull();
  });

  it('a click on a row opens THAT file in the document viewer and closes the list', async () => {
    answer = { ...USAGE, instructionFiles: FILES };
    await mount();
    await click(meter()!);
    await click(rows()[1]);
    expect(opened).toEqual(['C:/work/app/CLAUDE.md']);
    expect(popover()).toBeNull();
  });

  it('with nowhere to open it, the list stays and says so', async () => {
    setDocumentOpener(null);
    answer = { ...USAGE, instructionFiles: FILES };
    await mount();
    await click(meter()!);
    await click(rows()[0]);
    expect(popover()).not.toBeNull();
    expect(popover()!.textContent).toContain('It cannot be opened here right now.');
  });

  it('Escape closes it and gives the keyboard back to the meter; Enter opens it again', async () => {
    answer = { ...USAGE, instructionFiles: FILES };
    await mount();
    await click(meter()!);
    expect(document.activeElement).toBe(rows()[0]);
    await act(async () => {
      popover()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(meter());
    await act(async () => {
      meter()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(popover()).not.toBeNull();
  });

  it('a click away closes it', async () => {
    answer = { ...USAGE, instructionFiles: FILES };
    await mount();
    await click(meter()!);
    const scrim = document.querySelector('[data-context-files-scrim]')!;
    await act(async () => {
      scrim.dispatchEvent(new Event('pointerdown', { bubbles: true, cancelable: true }));
    });
    expect(popover()).toBeNull();
  });

  it('says how many MORE the session listed than crossed', async () => {
    answer = { ...USAGE, instructionFiles: FILES.slice(0, 1), instructionFilesMore: 12 };
    await mount();
    expect(meter()!.getAttribute('title')).toContain('Instruction files loaded: 13.');
    await click(meter()!);
    expect(document.querySelector('[data-testid="context-files-more"]')!.textContent).toBe(
      '…and 12 more the session listed'
    );
  });

  it('a path is TEXT, never markup', async () => {
    const hostile = 'C:/x/<img src=x onerror="window.__pwned=1">.md';
    answer = { ...USAGE, instructionFiles: [{ path: hostile, type: 'Project', tokens: 1 }] };
    await mount();
    await click(meter()!);
    expect(popover()!.querySelector('img')).toBeNull();
    expect(rows()[0].querySelector('[data-testid="context-file-path"]')!.textContent).toBe(hostile);
  });

  it('a different session closes the list and starts from nothing', async () => {
    answer = { ...USAGE, instructionFiles: FILES };
    await mount({ liveId: 'live-1' });
    await click(meter()!);
    expect(popover()).not.toBeNull();
    answer = { ...USAGE };
    await mount({ liveId: 'live-2' });
    expect(popover()).toBeNull();
    expect(meter()!.hasAttribute('data-has-files')).toBe(false);
  });
});

describe('the list and the composer around it (#1739)', () => {
  it('Enter on the meter opens the list and does not reach the composer (no send)', async () => {
    answer = { ...USAGE, instructionFiles: [{ path: '/a/CLAUDE.md', type: 'User', tokens: 1 }] };
    await mount();
    // ABOVE the React root: React listens on the root itself, so a listener
    // there always hears it; anything outside the meter's own handler must not
    const heard: string[] = [];
    const hear = (e: KeyboardEvent): number => heard.push(e.key);
    document.body.addEventListener('keydown', hear);
    afterTest(() => document.body.removeEventListener('keydown', hear));
    await act(async () => {
      meter()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(document.querySelector('[data-testid="context-files"]')).not.toBeNull();
    expect(heard).toEqual([]);
  });

  it('a list that goes away closes the popover, and it does not reopen when the list comes back', async () => {
    const files = [{ path: '/a/CLAUDE.md', type: 'User', tokens: 1 }];
    answer = { ...USAGE, instructionFiles: files };
    await mount();
    await act(async () => meter()!.click());
    expect(document.querySelector('[data-testid="context-files"]')).not.toBeNull();
    answer = { ...USAGE };
    await mount({ refresh: 1 });
    expect(document.querySelector('[data-testid="context-files"]')).toBeNull();
    answer = { ...USAGE, instructionFiles: files };
    await mount({ refresh: 2 });
    expect(meter()!.getAttribute('data-has-files')).toBe('yes');
    expect(document.querySelector('[data-testid="context-files"]')).toBeNull();
  });
});
