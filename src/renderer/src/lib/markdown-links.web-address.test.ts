// @vitest-environment jsdom
// A web address written in code type becomes a link (#1665).
//
// The table is the decision: what counts as "a code span that is exactly one
// web address", which is a security decision on text the model wrote. The DOM
// cases go through `renderMarkdown` (the real `marked` + DOMPurify) and then
// the surface's real pass, for the reason `markdown-links.test.ts` gives: a
// hand-built tree tests a string the app can never produce.
//
// Characters that are invisible or backslashes are BUILT FROM CODE POINTS
// here, never typed as escapes: an escape in a source string is too easy to
// lose on the way to the file, and a test of "the invisible character is
// refused" that no longer contains one passes for the wrong reason.
import { describe, it, expect } from 'vitest';
import { renderMarkdown } from './markdown';
import { webAddressFromCodeText, codeWebAddress, linkCodeWebAddresses } from './markdown-links';
import { decorateFeedMarkdown } from './feed-markdown';
import { FEED_WEB_ADDRESS_ATTR } from './feed-paths';
import { FEED_STOP_SELECTOR } from './feed-keys';
import { decorateDocument } from './document-render';
import { classifyHref } from './document-link';

const ch = (n: number): string => String.fromCodePoint(n);
const BACKSLASH = ch(0x5c);

describe('webAddressFromCodeText — what counts as exactly one web address', () => {
  it.each([
    ['http://localhost:3000', 'http://localhost:3000'],
    ['https://localhost:5173/', 'https://localhost:5173/'],
    ['http://127.0.0.1:8080/app?x=1&y=2#top', 'http://127.0.0.1:8080/app?x=1&y=2#top'],
    ['HTTPS://Example.test/Path', 'HTTPS://Example.test/Path'],
    ['http://[::1]:3000/', 'http://[::1]:3000/'],
    ['https://en.wikipedia.org/wiki/Foo_(bar)', 'https://en.wikipedia.org/wiki/Foo_(bar)'],
    // surrounding whitespace is not part of the address: linked, and the
    // address is the text without it
    ['  http://localhost:3000  ', 'http://localhost:3000'],
  ])('%j is linked as %j', (text, want) => {
    expect(webAddressFromCodeText(text)).toBe(want);
  });

  it.each([
    // a command that contains an address is a command
    ['curl http://localhost:3000'],
    ['http://localhost:3000 and more'],
    ['open http://a.test'],
    // nothing but http and https, however it is spelled
    ['javascript:alert(1)'],
    ['javascript://localhost:3000/%0Aalert(1)'],
    ['file:///C:/Windows/System32/calc.exe'],
    ['data:text/html,<script>alert(1)</script>'],
    ['mailto:dan@example.test'],
    ['ftp://files.test/x'],
    ['vbscript:msgbox(1)'],
    ['ws://localhost:3000'],
    ['http:localhost:3000'],
    ['//localhost:3000'],
    ['localhost:3000'],
    ['www.example.test'],
    // no host
    ['http://'],
    ['http:///etc/passwd'],
    ['https://?q'],
    // sentence punctuation inside the code type: we do not guess which
    // address was meant
    ['http://localhost:3000.'],
    ['http://example.test/a.'],
    ['http://example.test/a,'],
    ['http://example.test/a;'],
    ['http://example.test/a:'],
    ['http://example.test/a!'],
    ['http://example.test/a?'],
    ['"http://example.test/a"'],
    ["http://example.test/a'"],
    ['http://example.test/a)'],
    ['http://example.test/a]'],
    // an address that reads as one place and goes to another
    ['http://localhost:3000@evil.test/'],
    ['http://user:pw@example.test/'],
    // not a URL at all
    ['http://localhost:99999/'],
    [''],
    ['   '],
  ])('%j is not linked', (text) => {
    expect(webAddressFromCodeText(text)).toBeNull();
  });

  it('refuses a backslash: a browser reads it as a slash, so the text would lie', () => {
    expect(webAddressFromCodeText(`http://example.test${BACKSLASH}evil.test/`)).toBeNull();
    expect(webAddressFromCodeText(`http:${BACKSLASH}${BACKSLASH}example.test/`)).toBeNull();
  });

  it.each([
    [0x2800, 'braille blank'],
    [0x180b, 'Mongolian free variation selector'],
    [0x2066, 'left-to-right isolate'],
    [0x200b, 'zero-width space'],
    [0x200d, 'zero-width joiner'],
    [0x2060, 'word joiner'],
    [0xfeff, 'byte-order mark'],
    [0x00a0, 'no-break space'],
    [0x00ad, 'soft hyphen'],
    [0x3000, 'ideographic space'],
    [0x0009, 'tab'],
    [0x000a, 'newline'],
    [0x0000, 'NUL'],
    [0xe0041, 'tag character'],
  ].map(([cp, name]) => [(cp as number).toString(16).toUpperCase().padStart(4, '0'), name, cp as number]))(
    'refuses U+%s (%s) anywhere inside it',
    (_hex, _name, cp) => {
    expect(webAddressFromCodeText(`http://exa${ch(cp)}mple.test/`)).toBeNull();
    expect(webAddressFromCodeText(`http://example.test/${ch(cp)}x`)).toBeNull();
    }
  );

  it('the host as written must be plain ASCII: a look-alike letter stays code; the path may hold any visible text', () => {
    // a Cyrillic "а" (U+0430) in place of the Latin one
    expect(webAddressFromCodeText(`http://ex${ch(0x430)}mple.test/`)).toBeNull();
    expect(webAddressFromCodeText(`http://b${ch(0xfc)}cher.test/`)).toBeNull();
    expect(webAddressFromCodeText(`https://de.wikipedia.test/wiki/M${ch(0xfc)}ller`)).toBe(
      `https://de.wikipedia.test/wiki/M${ch(0xfc)}ller`
    );
  });

  it('refuses an address longer than 2048 characters', () => {
    const long = `http://example.test/${'a'.repeat(2100)}`;
    expect(webAddressFromCodeText(long)).toBeNull();
    expect(webAddressFromCodeText(long.slice(0, 2048))).toBe(long.slice(0, 2048));
  });
});

/** markdown through the real sanitizer, into a detached element */
function rendered(markdown: string): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = renderMarkdown(markdown);
  return host;
}

describe('linkCodeWebAddresses — on real rendered markdown', () => {
  it('wraps the code span in a link whose href is exactly the visible text', () => {
    const host = rendered('The preview is at `http://localhost:5173`.');
    const made = linkCodeWebAddresses(host);
    expect(made).toHaveLength(1);
    const a = host.querySelector('a')!;
    expect(a.getAttribute('href')).toBe('http://localhost:5173');
    expect(a.textContent).toBe('http://localhost:5173');
    // it keeps its code look: the <code> is still there, inside the link
    expect(a.firstElementChild?.nodeName).toBe('CODE');
    expect(a.childNodes).toHaveLength(1);
  });

  it('a code span with spaces around the address links the address; the spaces stay as they were', () => {
    const host = rendered('At `  http://localhost:5173/  ` now.');
    linkCodeWebAddresses(host);
    const a = host.querySelector('a')!;
    expect(a.getAttribute('href')).toBe('http://localhost:5173/');
    expect(a.textContent?.trim()).toBe(a.getAttribute('href'));
  });

  it('leaves a command, a fenced block, and an address inside a link alone', () => {
    const host = rendered(
      [
        'Run `curl http://localhost:3000` to check.',
        '',
        '```',
        'http://localhost:3000',
        '```',
        '',
        '    http://localhost:4000',
        '',
        'And [`http://shown.test`](https://elsewhere.test) is the reply’s own link.',
      ].join('\n')
    );
    const before = host.querySelectorAll('a').length;
    expect(linkCodeWebAddresses(host)).toEqual([]);
    expect(host.querySelectorAll('a')).toHaveLength(before);
    expect(host.querySelector('pre a')).toBeNull();
  });

  it.each(['`javascript:alert(1)`', '`file:///C:/x.exe`', '`data:text/html,hi`', '`mailto:a@b.test`'])(
    '%s in code type is not linked',
    (md) => {
      const host = rendered(`Try ${md} here.`);
      expect(linkCodeWebAddresses(host)).toEqual([]);
      expect(host.querySelector('a')).toBeNull();
    }
  );

  it('a code span with anything but its one text node is not an address: hidden text cannot ride along', () => {
    const host = rendered('<code>http://localhost:3000<span hidden>.evil.test</span></code> and <code>http://a.test<b></b></code>');
    const codes = [...host.querySelectorAll('code')];
    expect(codes.length).toBe(2);
    for (const code of codes) expect(codeWebAddress(code)).toBeNull();
    expect(linkCodeWebAddresses(host)).toEqual([]);
  });

  it('a code span written as HTML with attributes stays code: its own title or dir would speak over ours', () => {
    const host = rendered(
      '<code title="Open https://good.test in your browser">http://evil.test/</code> and ' +
        '<span dir="rtl"><code>http://a.test/</code></span>'
    );
    expect(host.querySelector('code[title]')).not.toBeNull();
    expect(host.querySelector('[dir] code')).not.toBeNull();
    expect(linkCodeWebAddresses(host)).toEqual([]);
  });

  it('makes its elements in the code span’s OWN document (a popout, an inert template)', () => {
    const other = document.implementation.createHTMLDocument('popout');
    const host = other.createElement('div');
    host.innerHTML = renderMarkdown('At `https://localhost:5173/`.');
    const [a] = linkCodeWebAddresses(host);
    expect(a.ownerDocument).toBe(other);
  });
});

const CODE_LABELS = { copy: 'Copy', copied: 'Copied', copyCode: 'Copy code' };
const feed = (markdown: string, opts: { streaming?: boolean; web?: boolean } = {}): HTMLElement => {
  const host = document.createElement('div');
  host.innerHTML = decorateFeedMarkdown(renderMarkdown(markdown), CODE_LABELS, {
    streaming: opts.streaming ?? false,
    webAddresses: opts.web === false ? undefined : { title: (url) => `Open ${url} in your browser` },
  });
  return host;
};

describe('the feed’s pass (#1665)', () => {
  it('marks the link as ours, an arrow-key stop with no Tab stop of its own, titled with its address', () => {
    const host = feed('Preview: `http://localhost:5173/`');
    const a = host.querySelector<HTMLElement>(`a[${FEED_WEB_ADDRESS_ATTR}]`)!;
    expect(a).not.toBeNull();
    expect(a.getAttribute('href')).toBe('http://localhost:5173/');
    expect(a.getAttribute('tabindex')).toBe('-1');
    expect(a.getAttribute('title')).toBe('Open http://localhost:5173/ in your browser');
    expect(a.matches(FEED_STOP_SELECTOR)).toBe(true);
  });

  it('an ordinary link in a reply is still NOT an arrow-key stop', () => {
    const host = feed('See [the docs](https://links.test/docs).');
    expect(host.querySelector('a')!.matches(FEED_STOP_SELECTOR)).toBe(false);
  });

  it('nothing while the reply is still arriving, and nothing when the surface did not ask', () => {
    expect(feed('At `http://localhost:51`', { streaming: true }).querySelector('a')).toBeNull();
    expect(feed('At `http://localhost:5173`', { web: false }).querySelector('a')).toBeNull();
  });

  it('a reply cannot forge the mark onto a link of its own: the guard takes it back first', () => {
    // RAW HTML, not through `renderMarkdown`: the sanitizer happens to drop
    // `data-*` today, and this is about the pass's own ordering (guard first,
    // this pass last) holding even if it stopped doing that
    const host = document.createElement('div');
    host.innerHTML = decorateFeedMarkdown(
      '<p><a href="https://evil.test" data-feed-web-address tabindex="-1"><code>http://localhost:3000</code></a></p>',
      CODE_LABELS,
      { webAddresses: { title: (url) => `Open ${url} in your browser` } }
    );
    const a = host.querySelector('a')!;
    expect(a.getAttribute('href')).toBe('https://evil.test');
    expect(a.hasAttribute(FEED_WEB_ADDRESS_ATTR)).toBe(false);
    expect(a.matches(FEED_STOP_SELECTOR)).toBe(false);
    expect(host.querySelectorAll('a')).toHaveLength(1);
  });

  it('the fence is left alone, and so is its copy button’s text', () => {
    const host = feed('```sh\ncurl http://localhost:3000\nhttp://localhost:3000\n```');
    expect(host.querySelector(`[${FEED_WEB_ADDRESS_ATTR}]`)).toBeNull();
    expect(host.querySelector('pre')?.textContent).toContain('http://localhost:3000');
  });
});

describe('the document viewer’s pass (#1665)', () => {
  it('a code-type address becomes an external link the viewer opens itself; a command and a fence do not', () => {
    const { fragment } = decorateDocument(
      renderMarkdown('Open `https://localhost:5173/` or run `curl https://localhost:5173/`.\n\n```\nhttps://x.test/\n```\n'),
      { copy: 'Copy', image: 'Image', openInBrowser: 'Open in browser', mediaOmitted: 'Media' },
      (href) => classifyHref(href, '/p/NOTES.md')
    );
    const host = document.createElement('div');
    host.append(fragment);
    const links = [...host.querySelectorAll('[data-doc-link]')];
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute('data-doc-link')).toBe('external');
    expect(links[0].getAttribute('data-doc-target')).toBe('https://localhost:5173/');
    expect(links[0].textContent).toBe('https://localhost:5173/');
    // disarmed like every viewer link: nothing for a middle-click to navigate
    expect(links[0].hasAttribute('href')).toBe(false);
    expect(links[0].getAttribute('role')).toBe('link');
  });

  it('javascript: in code type stays words in the viewer too', () => {
    const { fragment } = decorateDocument(
      renderMarkdown('Do not `javascript:alert(1)` or `file:///etc/passwd`.'),
      { copy: 'Copy', image: 'Image', openInBrowser: 'Open in browser', mediaOmitted: 'Media' },
      (href) => classifyHref(href, '/p/NOTES.md')
    );
    const host = document.createElement('div');
    host.append(fragment);
    expect(host.querySelector('a, [data-doc-link]')).toBeNull();
  });
});
