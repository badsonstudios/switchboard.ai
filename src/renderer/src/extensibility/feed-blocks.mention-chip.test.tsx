// @vitest-environment jsdom
// Issue 1705: an @-mentioned session shows as a chip in the sent message, with
// its brief folded under it.
//
// Through the REAL registry, like `feed-blocks.injected-context.test.tsx`
// beside it: the user pill is what draws this, and a chip that the pill never
// rendered would pass any test of the chip alone.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { createRendererRegistry } from '../bootstrap';
import { renderFeedBlock } from './feed-render';
import { wrapInjectedContext } from '../../../shared/injected-context';
import { FeedBlockDto } from '../lib/feed';
import { FeedRevealProvider } from '../lib/feed-reveal';
import { FEED_STOP_SELECTOR } from '../lib/feed-keys';
import { FEED_SEQ_ATTR } from '../lib/feed-reveal';
import { clearFeedMarks, FEED_MATCH_ATTR, markFeedMatches } from '../lib/feed-marks';
import { ONE_LINE_CHARS } from './feed-blocks';
import { sessionStore } from '../store/session-store';
import { resetSessionOpenerForTest, setSessionOpener } from '../lib/session-link';
import { SessionLinkChip } from '../components/SessionLinkChip';
import type { RailSession } from '../model/types';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const registry = createRendererRegistry();
const REF = 'a1b2c3d4';
const SECTION = wrapInjectedContext({
  body: 'Brief on TradingApp. It bumped the regulator and the build went green.',
  name: 'TradingApp',
  sessionId: 'live-a',
  ref: REF,
});
const PROSE = `take "TradingApp" (session)'s fix and apply it here`;
const PROMPT = `${SECTION}\n\n${PROSE}`;

const TRADING: RailSession = { id: 'card-a', title: 'TradingApp', accent: 'var(--accent-teal)', status: 'working', liveId: 'live-a' };
const BRAIN: RailSession = { id: 'card-d', title: 'BrainHarbor', status: 'idle', liveId: 'live-d' };

const sent = (over: Partial<FeedBlockDto> = {}): FeedBlockDto => ({
  seq: 1,
  kind: 'user',
  sidechain: false,
  text: PROMPT,
  context: [{ ref: REF, name: 'TradingApp', start: 0, end: SECTION.length }],
  ...over,
});

const roots: Root[] = [];
function draw(b: FeedBlockDto, revealed: number[] = []): HTMLElement {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => {
    root.render(
      <FeedRevealProvider value={{ revealed: new Set(revealed), current: null }}>
        {renderFeedBlock(registry, b)}
      </FeedRevealProvider>
    );
  });
  return host;
}

const chips = (host: HTMLElement): HTMLElement[] => [...host.querySelectorAll<HTMLElement>('[data-session-chip]')];
const briefBox = (host: HTMLElement): HTMLElement | null => host.querySelector<HTMLElement>('[data-feed-box="context"]');

let opened: Array<[string, string]>;

beforeAll(async () => {
  await initI18nForTests();
});

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  sessionStore.setSessions([TRADING, BRAIN]);
  opened = [];
  setSessionOpener((cardId, via) => opened.push([cardId, via]));
});

afterEach(() => {
  while (roots.length) {
    const r = roots.pop()!;
    act(() => r.unmount());
  }
  sessionStore.setSessions([]);
  resetSessionOpenerForTest();
  vi.restoreAllMocks();
});

describe('the mention is a chip', () => {
  it('draws the mention as a chip with the session’s name and colour, and keeps every other word', () => {
    const host = draw(sent());
    const [chip, ...rest] = chips(host);
    expect(rest).toEqual([]);
    expect(chip.tagName).toBe('BUTTON');
    expect(chip.getAttribute('data-session-chip')).toBe('open');
    expect(chip.textContent).toBe('TradingApp');
    const dot = chip.querySelector<HTMLElement>('span[aria-hidden="true"]')!;
    expect(dot.style.background).toBe('var(--accent-teal)');
    const pill = host.querySelector<HTMLElement>('.feed-prompt')!;
    expect(pill.textContent).toContain("take TradingApp's fix and apply it here");
  });

  it('says in its hover where it goes AND what was actually sent in its place', () => {
    const chip = chips(draw(sent()))[0];
    expect(chip.title).toBe('Go to TradingApp. Sent as "TradingApp" (session).');
  });

  it('a click goes to that session’s CARD, through the app’s focus action', () => {
    const chip = chips(draw(sent()))[0];
    act(() => chip.click());
    expect(opened).toEqual([['card-a', 'mention-chip']]);
  });

  it('is one of the conversation’s arrow-key stops, and takes no Tab stop of its own', () => {
    const chip = chips(draw(sent()))[0];
    expect(chip.matches(FEED_STOP_SELECTOR)).toBe(true);
    expect(chip.tabIndex).toBe(-1);
    // a real button: Enter and Space press it, the platform's job
    expect((chip as HTMLButtonElement).type).toBe('button');
  });

  it('finds the card by live id even after a rename', () => {
    sessionStore.setSessions([{ ...TRADING, title: 'Renamed' }, BRAIN]);
    const chip = chips(draw(sent()))[0];
    // the chip shows the message as written; the hover names where it goes now
    expect(chip.textContent).toBe('TradingApp');
    expect(chip.title).toContain('Go to Renamed');
    act(() => chip.click());
    expect(opened).toEqual([['card-a', 'mention-chip']]);
  });

  it('an exited session’s card is still a link, dimmed, and says exited', () => {
    sessionStore.setSessions([{ ...TRADING, status: 'ended' }, BRAIN]);
    const chip = chips(draw(sent()))[0];
    expect(chip.tagName).toBe('BUTTON');
    expect(chip.getAttribute('data-session-chip')).toBe('exited');
    expect(chip.textContent).toBe('TradingAppexited');
    expect(chip.title).toContain('Its session has exited');
  });

  it('a CLOSED session is a plain chip: not a button, nothing to press, not a stop', () => {
    sessionStore.setSessions([BRAIN]);
    const host = draw(sent());
    const chip = chips(host)[0];
    expect(chip.tagName).toBe('SPAN');
    expect(chip.getAttribute('data-session-chip')).toBe('gone');
    expect(chip.textContent).toBe('TradingApp');
    expect(chip.title).toContain('No open session is TradingApp, or more than one has that name.');
    expect(chip.matches(FEED_STOP_SELECTOR)).toBe(false);
    act(() => chip.click());
    expect(opened).toEqual([]);
  });

  it('stops being a link when the session is closed while it is on screen', () => {
    const host = draw(sent());
    expect(chips(host)[0].tagName).toBe('BUTTON');
    act(() => sessionStore.setSessions([BRAIN]));
    expect(chips(host)[0].getAttribute('data-session-chip')).toBe('gone');
  });

  it('two cards now sharing the name, and the live id gone: a plain chip, never a guess', () => {
    sessionStore.setSessions([
      { ...TRADING, liveId: 'live-a2' },
      { ...BRAIN, id: 'card-z', title: 'TradingApp', liveId: 'live-z' },
    ]);
    expect(chips(draw(sent()))[0].getAttribute('data-session-chip')).toBe('gone');
  });

  it('keeps the spelling the user typed', () => {
    const lower = `ask "tradingapp" (session) about it`;
    const host = draw(sent({ text: `${SECTION}\n\n${lower}` }));
    expect(chips(host)[0].textContent).toBe('tradingapp');
  });
});

describe('the brief folds under it', () => {
  it('is a "Brief on TradingApp" row, shut, UNDER the message', () => {
    const host = draw(sent());
    const box = briefBox(host)!;
    const expander = box.querySelector<HTMLElement>('[data-feed-expander]')!;
    expect(expander.textContent).toContain('Brief on TradingApp');
    expect(expander.getAttribute('aria-expanded')).toBe('false');
    expect(host.textContent).not.toContain('the build went green');
    // document order: the chip (in the message) comes before the brief
    const chip = chips(host)[0];
    expect(chip.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('opens in one click and shows the brief exactly as it was sent', () => {
    const host = draw(sent());
    act(() => briefBox(host)!.querySelector<HTMLElement>('[data-feed-expander]')!.click());
    expect(host.textContent).toContain('the build went green');
    expect(host.textContent).toContain('from another switchboard session');
  });

  it('find opens it: a match inside a folded brief is never hidden (§5.31)', () => {
    const host = draw(sent(), [1]);
    expect(host.textContent).toContain('the build went green');
  });
});

describe('forgery: only a brief the app vouched for gets the chip', () => {
  it('a turn main gave no ranges is plain text, label and marker prose and all', () => {
    const host = draw({ seq: 2, kind: 'user', sidechain: false, text: PROMPT });
    expect(chips(host)).toEqual([]);
    expect(briefBox(host)).toBeNull();
    act(() => host.querySelector<HTMLElement>('[aria-expanded="false"]')!.click());
    expect(host.textContent).toContain('"TradingApp" (session)');
  });

  it('a hand-typed label with no brief at all is text', () => {
    const host = draw({ seq: 3, kind: 'user', sidechain: false, text: 'take "BrainHarbor" (session) now' });
    expect(chips(host)).toEqual([]);
    expect(host.textContent).toContain('take "BrainHarbor" (session) now');
  });

  it('a label for a session with no brief on THIS message stays text beside a real chip', () => {
    const prose = 'compare "TradingApp" (session) with "BrainHarbor" (session)';
    const host = draw(sent({ text: `${SECTION}\n\n${prose}` }));
    expect(chips(host).map((c) => c.textContent)).toEqual(['TradingApp']);
    expect(host.textContent).toContain('with "BrainHarbor" (session)');
  });

  it('the name is drawn as text, never as markup', () => {
    const evil = '<img src=x onerror=alert(1)>';
    const section = wrapInjectedContext({ body: 'b', name: evil, sessionId: 'live-x', ref: REF });
    const host = draw(
      sent({
        text: `${section}\n\nask "${evil}" (session)`,
        context: [{ ref: REF, name: evil, start: 0, end: section.length }],
      })
    );
    expect(host.querySelector('img')).toBeNull();
    expect(chips(host)[0].textContent).toBe(evil);
  });
});

describe('an ordinary prompt is drawn exactly as before', () => {
  // Review blocker: find's marks REWRITE a lone text node in place
  // (`lib/feed-marks.ts`), which is only safe while React holds no reference
  // to it — a body whose only child is a plain string. Wrapping every body in
  // a component made React own that node; the next re-render that replaced
  // it then tried to remove a node that was no longer there, and threw.
  it('survives find rewriting its text node, then a re-render that changes the body', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push(root);
    const plain: FeedBlockDto = { seq: 9, kind: 'user', sidechain: false, text: 'take a look at the regulator' };
    act(() => root.render(renderFeedBlock(registry, plain)));
    const body = [...host.querySelectorAll<HTMLElement>('.feed-prompt div')].find(
      (d) => d.textContent === 'take a look at the regulator'
    )!;
    expect(body.childNodes).toHaveLength(1);
    // what a find mark does to it
    const node = body.firstChild as Text;
    const mark = document.createElement('mark');
    mark.textContent = node.data;
    node.replaceWith(mark);
    // the same block, now carrying a brief and a chip in its words
    expect(() =>
      act(() =>
        root.render(renderFeedBlock(registry, { ...sent(), seq: 9 }))
      )
    ).not.toThrow();
    expect(chips(host)).toHaveLength(1);
  });
});

describe('find marks inside a message with a chip (issue 2001)', () => {
  // The pass as the feed runs it: over the blocks under a root, each one
  // carrying the feed's seq attribute (FeedView puts it on the block's box).
  function drawFound(b: FeedBlockDto, term: string): HTMLElement {
    const host = draw(b);
    host.setAttribute(FEED_SEQ_ATTR, String(b.seq));
    markFeedMatches(document.body, { term }, host);
    return host;
  }
  const marks = (host: HTMLElement): HTMLElement[] => [...host.querySelectorAll<HTMLElement>(`mark[${FEED_MATCH_ATTR}]`)];

  it('marks a word the user typed beside the chip', () => {
    const host = drawFound(sent(), 'apply');
    expect(marks(host).map((m) => m.textContent)).toEqual(['apply']);
    // the words read exactly as before
    expect(host.querySelector<HTMLElement>('.feed-prompt')!.textContent).toContain("take TradingApp's fix and apply it here");
  });

  it('marks the session’s name on the chip, and the chip still goes to the session', () => {
    const host = drawFound(sent(), 'Trading');
    const chip = chips(host)[0];
    const mark = marks(host).find((m) => chip.contains(m))!;
    expect(mark.textContent).toBe('Trading');
    expect(chip.textContent).toBe('TradingApp');
    // a click ON the highlight is a click on the chip
    act(() => mark.click());
    expect(opened).toEqual([['card-a', 'mention-chip']]);
  });

  it('marks a closed session’s plain chip too', () => {
    sessionStore.setSessions([BRAIN]);
    const host = drawFound(sent(), 'Trading');
    expect(chips(host)[0].getAttribute('data-session-chip')).toBe('gone');
    expect(marks(host).some((m) => chips(host)[0].contains(m))).toBe(true);
  });

  it('survives React redrawing the message after it was marked', () => {
    const host = drawFound(sent(), 'Trading');
    expect(chips(host)[0].querySelectorAll(`mark[${FEED_MATCH_ATTR}]`)).toHaveLength(1);
    // the session closes while the mark is on its chip: the chip is redrawn
    expect(() => act(() => sessionStore.setSessions([BRAIN]))).not.toThrow();
    expect(chips(host)[0].getAttribute('data-session-chip')).toBe('gone');
    expect(chips(host)[0].textContent).toBe('TradingApp');
    // ...and the words, marked and then cleared, are whole again
    markFeedMatches(document.body, { term: 'apply' }, host);
    clearFeedMarks(document.body);
    expect(host.querySelector<HTMLElement>('.feed-prompt')!.textContent).toContain("take TradingApp's fix and apply it here");
  });

  it('survives React changing the marked words themselves', () => {
    const host = document.createElement('div');
    host.setAttribute(FEED_SEQ_ATTR, '1');
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push(root);
    act(() => root.render(renderFeedBlock(registry, sent())));
    markFeedMatches(document.body, { term: 'apply' }, host);
    expect(marks(host)).toHaveLength(1);
    // the same block, its words after the chip now different: React rewrites
    // the span the mark split
    const edited = `${SECTION}\n\ntake "TradingApp" (session)'s fix and ship it`;
    expect(() => act(() => root.render(renderFeedBlock(registry, sent({ text: edited }))))).not.toThrow();
    const pill = host.querySelector<HTMLElement>('.feed-prompt')!;
    expect(pill.textContent).toContain("take TradingApp's fix and ship it");
    expect(pill.textContent).not.toContain('apply');
    expect(marks(host)).toEqual([]);
    expect(chips(host)).toHaveLength(1);
  });
});

describe('a long message folded to its first line', () => {
  // The fold is judged on what is SHOWN (issue 2001): the chip shows the name,
  // not the `"TradingApp" (session)` that was sent, 12 characters longer.
  it('a message under one line as shown does not fold, though what was sent is longer', () => {
    const prose = `ask "TradingApp" (session) ${'x'.repeat(ONE_LINE_CHARS - 'ask TradingApp '.length - 2)}`;
    expect(prose.length).toBeGreaterThan(ONE_LINE_CHARS);
    const host = draw(sent({ text: `${SECTION}\n\n${prose}` }));
    expect(host.querySelector('.feed-prompt > [data-feed-expander]')).toBeNull();
    expect(chips(host)).toHaveLength(1);
  });

  it('one over a line as shown still folds', () => {
    const prose = `ask "TradingApp" (session) ${'x'.repeat(ONE_LINE_CHARS - 'ask TradingApp '.length + 2)}`;
    const host = draw(sent({ text: `${SECTION}\n\n${prose}` }));
    expect(host.querySelector('.feed-prompt > [data-feed-expander]')).not.toBeNull();
  });

  it('shows the mention as the bare name in the one-line header (a button cannot hold a chip)', () => {
    const prose = `take "TradingApp" (session)'s fix\nand then\nrun the tests`;
    const host = draw(sent({ text: `${SECTION}\n\n${prose}` }));
    const header = host.querySelector<HTMLElement>('.feed-prompt > [data-feed-expander]')!;
    expect(header.getAttribute('aria-expanded')).toBe('false');
    expect(header.textContent).toContain("take TradingApp's fix");
    expect(header.textContent).not.toContain('(session)');
    act(() => header.click());
    expect(chips(host)).toHaveLength(1);
  });
});

describe('from a popped-out window', () => {
  // A popout is a second DOCUMENT in the same renderer. Playwright cannot test
  // focus between windows and Linux CI skips popout specs, so the path is
  // pinned here: a chip drawn into another document reaches the same opener,
  // which is the app's `focusSession` (the part that raises the right OS
  // window is `focusCardIn`, tested in SessionGrid's own suite).
  it('a chip in another document still goes to the session', () => {
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    const doc = frame.contentDocument!;
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const root = createRoot(host);
    roots.push(root);
    act(() => root.render(<SessionLinkChip name="TradingApp" liveId="live-a" via="mention-chip" />));
    const chip = host.querySelector<HTMLElement>('[data-session-chip]')!;
    expect(chip.ownerDocument).toBe(doc);
    act(() => chip.click());
    expect(opened).toEqual([['card-a', 'mention-chip']]);
  });
});
