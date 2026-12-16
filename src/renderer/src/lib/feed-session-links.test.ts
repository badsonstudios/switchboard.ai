// @vitest-environment jsdom
// Issue 1693: another session's name in an AI reply becomes a link to it.
//
// Through `decorateFeedMarkdown` and `renderMarkdown`, the only way production
// reaches the pass, so the guard that takes the feed's namespace back first is
// part of what is claimed. Which card a name means is `session-link.ts`
// (`session-link.test.ts`); what a click does is the block's
// (`extensibility/feed-blocks.session-links.test.tsx`).
import { describe, it, expect } from 'vitest';
import { decorateFeedMarkdown } from './feed-markdown';
import { renderMarkdown } from './markdown';
import {
  FEED_PATH_ATTR,
  FEED_SESSION_ATTR,
  FEED_SESSION_HINT_ATTR,
  FEED_SESSION_STATE_ATTR,
  MAX_SESSION_LINKS_PER_REPLY,
  feedSessionTitle,
  feedSessionsKey,
  refreshFeedSessionTitle,
  type FeedLinkableSession,
  type FeedSessionLabels,
} from './feed-paths';
import { FEED_STOP_SELECTOR } from './feed-keys';

const CODE = { copy: 'Copy', copied: 'Copied', copyCode: 'Copy code' };
const LABELS: FeedSessionLabels = {
  title: (name, folder, state) => (folder ? `Go to ${name} (${state}). Folder: ${folder}` : `Go to ${name} (${state}).`),
  state: (status) => status ?? 'calm',
  exited: 'exited',
};

const TRADING: FeedLinkableSession = {
  id: 'card-trading',
  title: 'TradingApp',
  accent: 'var(--accent-teal)',
  status: 'working',
  liveId: 'live-t',
  folder: 'C:\\work\\trading',
};
const BRAIN: FeedLinkableSession = { id: 'card-brain', title: 'BrainHarbor', status: 'idle', liveId: 'live-b' };
const SELF: FeedLinkableSession = { id: 'card-self', title: 'Switchboard', status: 'working', liveId: 'live-s' };
const ENDED: FeedLinkableSession = { id: 'card-ended', title: 'OldWork', status: 'ended' };
const SPACED: FeedLinkableSession = { id: 'card-spaced', title: "Dan's App", status: 'idle', liveId: 'live-d' };
const ALL = [TRADING, BRAIN, SELF, ENDED, SPACED];

function pass(
  markdown: string,
  opts: { sessions?: readonly FeedLinkableSession[]; self?: string; streaming?: boolean; html?: boolean; known?: Record<string, 'file' | 'dir'> } = {}
): HTMLElement {
  const html = opts.html ? markdown : renderMarkdown(markdown);
  const known = opts.known;
  const out = decorateFeedMarkdown(html, CODE, {
    streaming: opts.streaming,
    // `named` too: without it the path pass does not run (its result is the call's argument)
    ...(known
      ? { paths: { folder: 'C:\\work\\app', labels: PATH_LABELS, known: (abs: string) => known[abs], named: () => {} } }
      : {}),
    sessions: { sessions: opts.sessions ?? ALL, self: opts.self ?? SELF.id, labels: LABELS },
  });
  const host = document.createElement('div');
  host.innerHTML = out;
  return host;
}
const PATH_LABELS = {
  open: (n: string) => `Open ${n}`,
  openInViewer: (n: string) => `Open ${n} in the document viewer`,
  openFolder: (n: string) => `Open the folder ${n}`,
  showInFolder: (n: string) => `Show ${n} in its folder`,
  openAtLine: (n: string, l: number) => `Open ${n} at line ${l}`,
};
const links = (host: HTMLElement): HTMLElement[] => [...host.querySelectorAll<HTMLElement>(`[${FEED_SESSION_ATTR}]`)];
const linked = (host: HTMLElement): Array<[string, string]> =>
  links(host).map((l) => [l.textContent ?? '', l.getAttribute(FEED_SESSION_ATTR) ?? '']);

describe('decorateFeedSessions: the three shapes that are linked (issue 1693)', () => {
  it('@Name in prose: the @ and the name are the link, the rest of the sentence is not', () => {
    const host = pass("@TradingApp's fix is in. Ask @BrainHarbor next.");
    expect(linked(host)).toEqual([
      ['@TradingApp', 'card-trading'],
      ['@BrainHarbor', 'card-brain'],
    ]);
    expect(host.textContent?.trim()).toBe("@TradingApp's fix is in. Ask @BrainHarbor next.");
  });

  it('a name with a space and an apostrophe, found the way the composer finds it at send', () => {
    expect(linked(pass("ask @Dan's App about it"))).toEqual([["@Dan's App", 'card-spaced']]);
  });

  it('"Name" (session), the form the composer sends: the name inside the quotes is the link', () => {
    const host = pass('Take "TradingApp" (session) and compare.');
    expect(linked(host)).toEqual([['TradingApp', 'card-trading']]);
    expect(host.textContent?.trim()).toBe('Take "TradingApp" (session) and compare.');
  });

  it('the composer form with typographic quotes too', () => {
    const open = String.fromCodePoint(0x201c);
    const close = String.fromCodePoint(0x201d);
    expect(linked(pass(`Take ${open}BrainHarbor${close} (session).`))).toEqual([['BrainHarbor', 'card-brain']]);
  });

  it('a name alone in code type: the code span is wrapped, its text untouched', () => {
    const host = pass('The question is waiting in `TradingApp`.');
    const [link] = links(host);
    expect(link.getAttribute(FEED_SESSION_ATTR)).toBe('card-trading');
    expect(link.querySelector('code')?.textContent).toBe('TradingApp');
  });
});

describe('decorateFeedSessions: only an exact, single match (issue 1693)', () => {
  it('an UNKNOWN name stays plain text in every shape', () => {
    const host = pass('Ask @Nobody, or "Nobody" (session), or `Nobody`.');
    expect(links(host)).toHaveLength(0);
    expect(host.textContent?.trim()).toBe('Ask @Nobody, or "Nobody" (session), or `Nobody`.'.replace(/`/g, ''));
  });

  it('an AMBIGUOUS name (two open cards called that) stays plain text in every shape', () => {
    const twin: FeedLinkableSession = { id: 'card-trading-2', title: 'TradingApp', status: 'idle', liveId: 'live-t2' };
    const host = pass('Ask @TradingApp, "TradingApp" (session) or `TradingApp`.', { sessions: [...ALL, twin] });
    expect(links(host)).toHaveLength(0);
  });

  it('ambiguous by case alone is still ambiguous: two cards, API and api', () => {
    const a: FeedLinkableSession = { id: 'card-A', title: 'API', status: 'idle', liveId: 'la' };
    const b: FeedLinkableSession = { id: 'card-b', title: 'api', status: 'idle', liveId: 'lb' };
    expect(links(pass('Ask @API or `api`.', { sessions: [a, b] }))).toHaveLength(0);
  });

  it('a code span must spell the name EXACTLY, case included; a mention may differ in case, as at send', () => {
    expect(links(pass('`tradingapp` and `TradingApp2`'))).toHaveLength(0);
    expect(linked(pass('@tradingapp'))).toEqual([['@tradingapp', 'card-trading']]);
  });

  it('a name in a plain sentence is not linked: names are often ordinary words', () => {
    expect(links(pass('TradingApp finished and BrainHarbor is idle.'))).toHaveLength(0);
  });

  it('@Name followed by more word characters is another word', () => {
    expect(links(pass('@TradingAppX and mail@TradingApp'))).toHaveLength(0);
  });

  it('the session the reply is in is never linked', () => {
    expect(links(pass('I am @Switchboard, see `Switchboard`.'))).toHaveLength(0);
  });

  it('nothing in a fence, a link, or a code span with more than the name', () => {
    const host = pass('```\n@TradingApp\n```\n\n[@TradingApp](https://example.com) and `cd TradingApp`');
    expect(links(host)).toHaveLength(0);
  });
});

describe('decorateFeedSessions: what a link carries (issue 1693)', () => {
  it('a running session: open, its colour, the hover says name, state and folder', () => {
    const [link] = links(pass('@TradingApp'));
    expect(link.getAttribute(FEED_SESSION_STATE_ATTR)).toBe('open');
    expect(link.hasAttribute(FEED_SESSION_HINT_ATTR)).toBe(false);
    expect(link.style.getPropertyValue('--feed-session-accent')).toBe('var(--accent-teal)');
    expect(link.getAttribute('title')).toBe('Go to TradingApp (working). Folder: C:\\work\\trading');
    expect(link.getAttribute('role')).toBe('link');
    expect(link.getAttribute('tabindex')).toBe('-1');
    // one of the arrow keys' stops
    expect(link.matches(FEED_STOP_SELECTOR)).toBe(true);
  });

  it('an EXITED session: still a link (the card is there to go to), with the exited hint, as the @ list says it', () => {
    const [link] = links(pass('@OldWork'));
    expect(link.getAttribute(FEED_SESSION_ATTR)).toBe('card-ended');
    expect(link.getAttribute(FEED_SESSION_STATE_ATTR)).toBe('exited');
    expect(link.getAttribute(FEED_SESSION_HINT_ATTR)).toBe('exited');
    expect(link.getAttribute('title')).toBe('Go to OldWork (exited).');
    // the hint is drawn by CSS: find and copy see only the reply's words
    expect(link.textContent).toBe('@OldWork');
  });

  it('a colour that is not one of a card colour shapes is not written into the style', () => {
    const odd: FeedLinkableSession = { ...BRAIN, accent: 'red; background: url(x)' };
    const [link] = links(pass('@BrainHarbor', { sessions: [odd] }));
    expect(link.hasAttribute('style')).toBe(false);
  });

  it('a forged link in the reply is taken back by the guard before the pass runs', () => {
    const host = pass(
      '<span data-feed-session="card-trading" class="feed-session-link" role="link">click</span>',
      { html: true }
    );
    expect(links(host)).toHaveLength(0);
  });

  it('while streaming, nothing is linked', () => {
    expect(links(pass('@TradingApp', { streaming: true }))).toHaveLength(0);
  });

  it('a code span that is a real path stays the path link', () => {
    // a card named like a file in the session's folder: the file is what the code span is
    const notes: FeedLinkableSession = { id: 'card-notes', title: 'notes.md', status: 'idle', liveId: 'ln' };
    const host = pass('`notes.md`', { sessions: [notes], known: { 'C:\\work\\app\\notes.md': 'file' } });
    expect(links(host)).toHaveLength(0);
    expect(host.querySelector(`[${FEED_PATH_ATTR}]`)).not.toBeNull();
  });

  it('no open sessions: the reply is exactly as it was', () => {
    const md = 'Ask @TradingApp and `TradingApp`.';
    const plain = decorateFeedMarkdown(renderMarkdown(md), CODE, {});
    const host = pass(md, { sessions: [] });
    expect(host.innerHTML).toBe(plain);
  });

  it(`at most ${MAX_SESSION_LINKS_PER_REPLY} links in one reply`, () => {
    const many = Array.from({ length: MAX_SESSION_LINKS_PER_REPLY + 20 }, () => '@TradingApp').join(' ');
    expect(links(pass(many))).toHaveLength(MAX_SESSION_LINKS_PER_REPLY);
  });
});

describe('the hover, read from the list as it is now (issue 1693)', () => {
  it('refreshFeedSessionTitle rewrites the state', () => {
    const [link] = links(pass('@TradingApp'));
    expect(refreshFeedSessionTitle(link, [{ ...TRADING, status: 'done' }], LABELS)).toBe(true);
    expect(link.getAttribute('title')).toBe('Go to TradingApp (done). Folder: C:\\work\\trading');
  });

  it('a card closed since: the hover is left alone and the answer is false', () => {
    const [link] = links(pass('@TradingApp'));
    expect(refreshFeedSessionTitle(link, [BRAIN], LABELS)).toBe(false);
  });

  it('feedSessionTitle says exited for a card whose session is not running', () => {
    expect(feedSessionTitle({ ...TRADING, status: 'suspended' }, LABELS)).toBe(
      'Go to TradingApp (exited). Folder: C:\\work\\trading'
    );
  });
});

describe('feedSessionsKey: when a reply is drawn again (issue 1693)', () => {
  it('empty when the reply spells no card name, so nothing is ever re-drawn for it', () => {
    expect(feedSessionsKey('nothing here', ALL)).toBe('');
  });

  it('moves when a named card opens, exits or is recoloured; not when it only changes state', () => {
    const text = 'Ask @TradingApp';
    const base = feedSessionsKey(text, [TRADING]);
    expect(base).not.toBe('');
    expect(feedSessionsKey(text, [])).not.toBe(base);
    expect(feedSessionsKey(text, [{ ...TRADING, status: 'ended' }])).not.toBe(base);
    expect(feedSessionsKey(text, [{ ...TRADING, accent: 'var(--accent-rose)' }])).not.toBe(base);
    expect(feedSessionsKey(text, [{ ...TRADING, status: 'done' }])).toBe(base);
    // a card the reply does not name changes nothing
    expect(feedSessionsKey(text, [TRADING, BRAIN])).toBe(base);
  });

  it('a name only in a plain sentence does not count: a card called docs does not re-draw every reply saying "docs"', () => {
    const docs: FeedLinkableSession = { id: 'card-docs', title: 'docs', status: 'idle', liveId: 'ld' };
    expect(feedSessionsKey('Read the docs first, then the docs folder.', [docs])).toBe('');
    // each linked shape does count
    expect(feedSessionsKey('ask @docs', [docs])).not.toBe('');
    expect(feedSessionsKey('see `docs`', [docs])).not.toBe('');
    expect(feedSessionsKey('see "docs" (session)', [docs])).not.toBe('');
    expect(feedSessionsKey(`see ${String.fromCodePoint(0x201c)}docs${String.fromCodePoint(0x201d)} (session)`, [docs])).not.toBe('');
  });

  it('a second card with the same name moves it: the name just became ambiguous', () => {
    const text = 'Ask @TradingApp';
    expect(feedSessionsKey(text, [TRADING, { ...TRADING, id: 'card-2' }])).not.toBe(feedSessionsKey(text, [TRADING]));
  });
});
