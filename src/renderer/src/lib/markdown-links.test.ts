// @vitest-environment jsdom
// Clicking a link in a reply (#527).
//
// THE INPUT IS REAL, not hand-built HTML: every case renders its markdown
// through `renderMarkdown` — the app's actual `marked` + DOMPurify pipeline —
// and clicks the anchor that comes out. That is the only way this proves
// anything about hostile input: a test that writes `<a href="javascript:…">`
// into a div by hand is testing a string the app can never produce, and would
// stay green if the sanitizer's URI policy changed underneath it.
//
// The two halves are deliberately tested apart: what the SANITIZER leaves in
// the DOM (some hostile hrefs never survive it) and what the HANDLER does with
// whatever is there (which must not depend on the sanitizer having helped).
import { describe, it, expect, vi } from 'vitest';
import { renderMarkdown } from './markdown';
import { handleMarkdownLinkClick, type LinkClickVerdict } from './markdown-links';
import { ipcRefusal } from '../../../shared/ipc/refusal';

/** Render markdown for real, then click the nth anchor in it. */
async function clickLink(
  markdown: string,
  opts: { open?: (url: string) => Promise<unknown>; nth?: number } = {}
): Promise<{ verdict: LinkClickVerdict; prevented: boolean; warned: string[]; opened: string[] }> {
  const host = document.createElement('div');
  host.innerHTML = renderMarkdown(markdown);
  const anchor = host.querySelectorAll('a')[opts.nth ?? 0];
  if (!anchor) throw new Error(`no anchor in: ${host.innerHTML}`);
  const opened: string[] = [];
  const warned: string[] = [];
  let prevented = false;
  const verdict = await handleMarkdownLinkClick(
    { target: anchor, preventDefault: () => (prevented = true) },
    {
      openExternal: async (url) => {
        opened.push(url);
        return opts.open ? opts.open(url) : true;
      },
      warn: (m) => warned.push(m),
    }
  );
  return { verdict, prevented, warned, opened };
}

describe('a link in a reply reaches the browser', () => {
  it('an https link is handed to main, and never navigates this window', async () => {
    const r = await clickLink('See [the docs](https://example.test/a?b=1#c).');
    expect(r.verdict).toBe('opened');
    expect(r.opened).toEqual(['https://example.test/a?b=1#c']);
    // The whole bug: the default action is what main silently swallowed.
    expect(r.prevented).toBe(true);
    expect(r.warned).toEqual([]);
  });

  it('http and mailto go too — the same list main will accept', async () => {
    expect((await clickLink('[x](http://plain.test/)')).opened).toEqual(['http://plain.test/']);
    expect((await clickLink('[mail](mailto:dan@example.test)')).opened).toEqual([
      'mailto:dan@example.test',
    ]);
  });

  it('a bare autolink counts — GFM turns it into an anchor with no syntax at all', async () => {
    const r = await clickLink('read https://auto.test/page for more');
    expect(r.verdict).toBe('opened');
    expect(r.opened).toEqual(['https://auto.test/page']);
  });

  it('the click can land on something INSIDE the link and still work', async () => {
    // `closest('a')`, not `target.href`: the click target is the <code>.
    const host = document.createElement('div');
    host.innerHTML = renderMarkdown('[`npm test`](https://inner.test/x)');
    const inner = host.querySelector('code')!;
    const opened: string[] = [];
    const verdict = await handleMarkdownLinkClick(
      { target: inner, preventDefault: () => {} },
      { openExternal: async (u) => (opened.push(u), true), warn: () => {} }
    );
    expect(verdict).toBe('opened');
    expect(opened).toEqual(['https://inner.test/x']);
  });

  it('a click on ordinary prose is not a link click, and says so', async () => {
    const host = document.createElement('div');
    host.innerHTML = renderMarkdown('just some words');
    const open = vi.fn();
    const prevent = vi.fn();
    const verdict = await handleMarkdownLinkClick(
      { target: host.querySelector('p'), preventDefault: prevent },
      { openExternal: open }
    );
    // 'ignored' AND no preventDefault: the surface's other handlers — the copy
    // button, the expanders — must still get their turn.
    expect(verdict).toBe('ignored');
    expect(prevent).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });
});

describe('hostile hrefs are inert — the real payloads, through the real pipeline', () => {
  // Each of these is a string an agent could be talked into emitting. The
  // markdown form and the raw-HTML form both, because they take different
  // routes through `marked` and the raw one is the input §5.30 distrusts.
  const hostile: ReadonlyArray<readonly [string, string]> = [
    ['a javascript: link', '[click me](javascript:globalThis.__pwned=1)'],
    ['a javascript: link in raw HTML', '<a href="javascript:globalThis.__pwned=1">click me</a>'],
    ['javascript: with a newline inside the scheme', '<a href="java\nscript:alert(1)">x</a>'],
    ['a data: URL that is a whole HTML document', '<a href="data:text/html,<script>1</script>">x</a>'],
    ['a file: URL pointing at a real executable', '[open](file:///C:/Windows/System32/calc.exe)'],
    ['a UNC path as a file URL', '<a href="file://attacker.test/share/x.exe">x</a>'],
    ['vbscript:', '<a href="vbscript:msgbox(1)">x</a>'],
    ['a scheme nobody has thought of yet', '<a href="ms-settings:windowsupdate">x</a>'],
    // a `scheme://` link to another app SURVIVES now (#1658) and is asked about;
    // the hard-denied ones in that shape must still lose their href
    ['a hard-denied handler written as scheme://', '<a href="search-ms://query=x">x</a>'],
    ['a hard-denied handler in mixed case', '<a href="MS-MSDT://id/PCWDiagnostic">x</a>'],
    ['javascript as scheme://', '<a href="javascript://%0aalert(1)">x</a>'],
    ['file as scheme://, with whitespace inside', '<a href="fi le://host/x.exe">x</a>'],
  ];

  for (const [what, markdown] of hostile) {
    it(`${what} never reaches openExternal`, async () => {
      const host = document.createElement('div');
      host.innerHTML = renderMarkdown(markdown);
      const anchor = host.querySelector('a');
      // Two legitimate outcomes, and the test accepts either: the sanitizer
      // may have removed the href already, or it survived and the handler must
      // refuse it. What is NOT acceptable is a call to openExternal, or a
      // default action left un-prevented on a live hostile href.
      const opened: string[] = [];
      let prevented = false;
      const verdict = await handleMarkdownLinkClick(
        { target: anchor, preventDefault: () => (prevented = true) },
        { openExternal: async (u) => (opened.push(u), true), warn: () => {} }
      );
      expect(opened).toEqual([]);
      if (anchor?.hasAttribute('href')) {
        expect(verdict).toBe('blocked');
        expect(prevented).toBe(true);
      } else {
        // Nothing to click through to: DOMPurify dropped the attribute, so
        // this is not a link click at all. `.feed-md a:not([href])` in
        // `tokens.css` takes the link PAINT off it for the same reason — an
        // affordance with no destination behind it is the complaint #527 was
        // filed over.
        expect(verdict).toBe('ignored');
      }
    });
  }

  it('MEASURED, so nobody reads the block above as more than it is', async () => {
    // Every one of the payloads loses its href in the pipeline TODAY
    // (DOMPurify's URI regexp admits ftp/http(s)/mailto/tel/callto/sms/cid/
    // xmpp and nothing else with a scheme). Recorded as an assertion rather
    // than a comment: if a DOMPurify bump ever lets one through, this line
    // goes red and points at the tests below, which are the layer that
    // actually holds.
    for (const [what, markdown] of hostile) {
      const host = document.createElement('div');
      host.innerHTML = renderMarkdown(markdown);
      expect(host.querySelector('a')?.getAttribute('href') ?? null, what).toBeNull();
    }
  });
});

describe('the handler refuses them ON ITS OWN, without the sanitizer', () => {
  // The layer that must not depend on the layer above it (#465's lesson, and
  // `decoration-guard.test.ts`'s shape): the hrefs are FORCED onto the anchor,
  // exactly as they would arrive if DOMPurify's URI policy changed, if a
  // surface built its HTML some other way, or if a future decoration pass put
  // an href back. The handler is the last thing between these and the OS.
  const forced = [
    'javascript:globalThis.__pwned=1',
    // The classic bypasses, byte for byte: a leading newline, a tab inside the
    // scheme, and mixed case. `new URL` normalises all three to `javascript:`.
    '\njavascript:alert(1)',
    'java\tscript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
    'file:///C:/Windows/System32/calc.exe',
    'vbscript:msgbox(1)',
    'ms-settings:windowsupdate',
    'chrome://settings',
    // the hard-deny list in its `scheme://` shape (#1658): refused before main is asked
    'search-ms://query=x',
    'MS-MSDT://id',
    'javascript://%0aalert(1)',
    // `mailto` is allowed, `mailto2` must not ride in on a prefix match.
    'mailto2:dan@example.test',
    // Neither may an allowlisted scheme appearing somewhere other than the front.
    'notascheme:https://example.test/',
  ];

  for (const href of forced) {
    it(`refuses ${JSON.stringify(href.slice(0, 40))} and prevents the navigation`, async () => {
      const a = document.createElement('a');
      a.setAttribute('href', href);
      a.textContent = 'click me';
      const opened: string[] = [];
      const warned: string[] = [];
      let prevented = false;
      const verdict = await handleMarkdownLinkClick(
        { target: a, preventDefault: () => (prevented = true) },
        { openExternal: async (u) => (opened.push(u), true), warn: (m) => warned.push(m) }
      );
      expect(verdict).toBe('blocked');
      expect(opened).toEqual([]);
      // The important one: nothing navigates, whatever the scheme was.
      expect(prevented).toBe(true);
      expect(warned.join(' ')).toContain('refused');
    });
  }

  // Belt to the sanitizer's braces: none of the payloads above — rendered or
  // forced — ran while any of this was built.
  it('nothing executed on the way through', () => {
    expect((globalThis as Record<string, unknown>).__pwned).toBeUndefined();
  });

  it('an empty or whitespace href is a link to nowhere, not a call', async () => {
    const host = document.createElement('div');
    host.innerHTML = '<a href="   ">blank</a>';
    const opened: string[] = [];
    const verdict = await handleMarkdownLinkClick(
      { target: host.querySelector('a'), preventDefault: () => {} },
      { openExternal: async (u) => (opened.push(u), true), warn: () => {} }
    );
    expect(verdict).toBe('blocked');
    expect(opened).toEqual([]);
  });

  it('a RELATIVE link in a reply is not a file the conversation can open', async () => {
    // The viewer navigates these; the feed has no document to be relative TO,
    // and `./x.md` is not something to hand a browser either.
    const r = await clickLink('[the plan](./docs/plans/00-process.md)');
    expect(r.verdict).toBe('blocked');
    expect(r.opened).toEqual([]);
    expect(r.prevented).toBe(true);
  });
});

describe('an in-document #fragment', () => {
  it('is prevented and dropped — a conversation is not a document', async () => {
    const r = await clickLink('[jump](#somewhere)');
    expect(r.verdict).toBe('fragment');
    expect(r.opened).toEqual([]);
    // Prevented, because the alternative is the window navigating to
    // `app://…/#somewhere`, which main would swallow anyway — and because the
    // feed's own ids are its decoration protocol, not headings to scroll to.
    expect(r.prevented).toBe(true);
    expect(r.warned).toEqual([]);
  });
});

describe('a refusal is not a success (#440)', () => {
  it('an IpcRefusal OBJECT is refused, not read as "opened" for being truthy', async () => {
    const r = await clickLink('[x](https://example.test/)', {
      open: async () => ipcRefusal('fs:openExternal', 'capability-not-held'),
    });
    expect(r.verdict).toBe('refused');
    expect(r.warned.join(' ')).toContain('capability-not-held');
  });

  it('a plain false from main is refused too', async () => {
    const r = await clickLink('[x](https://example.test/)', { open: async () => false });
    expect(r.verdict).toBe('refused');
    expect(r.warned.join(' ')).toContain('did not open');
  });

  it('a window with NO bridge at all does nothing and says so', async () => {
    const host = document.createElement('div');
    host.innerHTML = renderMarkdown('[x](https://example.test/)');
    const warned: string[] = [];
    let prevented = false;
    const verdict = await handleMarkdownLinkClick(
      { target: host.querySelector('a'), preventDefault: () => (prevented = true) },
      { warn: (m) => warned.push(m) }
    );
    expect(verdict).toBe('refused');
    expect(prevented).toBe(true);
    expect(warned).toHaveLength(1);
  });
});

describe('a link to another app asks first (#1658)', () => {
  /** Render for real, click the first anchor, with a scripted main and prompt. */
  async function clickApp(
    markdown: string,
    script: { main: (url: string, choice?: string) => unknown; answer?: 'once' | 'always' | 'cancel' }
  ) {
    const host = document.createElement('div');
    host.innerHTML = renderMarkdown(markdown);
    const anchor = host.querySelector('a');
    const calls: Array<[string, string | undefined]> = [];
    const asked: Array<[string, string]> = [];
    const opened: string[] = [];
    let prevented = false;
    const verdict = await handleMarkdownLinkClick(
      { target: anchor, preventDefault: () => (prevented = true) },
      {
        openExternal: async (u) => (opened.push(u), true),
        openAppLink: async (u, choice) => (calls.push([u, choice]), script.main(u, choice)),
        ask: async (u, scheme) => (asked.push([u, scheme]), script.answer ?? 'cancel'),
        warn: () => {},
      }
    );
    return { verdict, prevented, calls, asked, opened, href: anchor?.getAttribute('href') ?? null };
  }

  it('the sanitizer keeps the href of a vscode:// link, exactly as written', async () => {
    const r = await clickApp('[open it](vscode://file/C:/repo/src/a.ts:12)', { main: () => 'ask' });
    expect(r.href).toBe('vscode://file/C:/repo/src/a.ts:12');
  });

  it('a first click asks main, then the prompt, and Cancel opens nothing', async () => {
    const r = await clickApp('[note](obsidian://open?vault=work&file=x)', { main: () => 'ask', answer: 'cancel' });
    expect(r.verdict).toBe('cancelled');
    expect(r.prevented).toBe(true);
    // one call, with no choice: "open it if it is already allowed"
    expect(r.calls).toEqual([['obsidian://open?vault=work&file=x', undefined]]);
    expect(r.asked).toEqual([['obsidian://open?vault=work&file=x', 'obsidian']]);
    expect(r.opened).toEqual([]);
  });

  it('Open sends the SAME string back with "once"; Always with "always"', async () => {
    const once = await clickApp('[x](vscode://file/a)', {
      main: (_u, c) => (c ? 'opened' : 'ask'),
      answer: 'once',
    });
    expect(once.verdict).toBe('opened');
    expect(once.calls).toEqual([
      ['vscode://file/a', undefined],
      ['vscode://file/a', 'once'],
    ]);
    const always = await clickApp('[x](vscode://file/a)', {
      main: (_u, c) => (c ? 'opened' : 'ask'),
      answer: 'always',
    });
    expect(always.calls[1]).toEqual(['vscode://file/a', 'always']);
  });

  it('a kind already allowed opens on the first call, with no prompt', async () => {
    const r = await clickApp('[x](slack://channel?id=1)', { main: () => 'opened' });
    expect(r.verdict).toBe('opened');
    expect(r.asked).toEqual([]);
    expect(r.calls).toHaveLength(1);
  });

  it('a refusal from main (or the broker) is not a prompt and not a success', async () => {
    const refused = await clickApp('[x](vscode://file/a)', { main: () => 'refused' });
    expect(refused.verdict).toBe('refused');
    expect(refused.asked).toEqual([]);
    const broker = await clickApp('[x](vscode://file/a)', {
      main: () => ipcRefusal('links:openApp', 'capability-not-held'),
    });
    expect(broker.verdict).toBe('refused');
    expect(broker.asked).toEqual([]);
  });

  it('with no prompt available the answer is Cancel, never Open', async () => {
    const host = document.createElement('div');
    host.innerHTML = renderMarkdown('[x](vscode://file/a)');
    const calls: unknown[] = [];
    const verdict = await handleMarkdownLinkClick(
      { target: host.querySelector('a'), preventDefault: () => {} },
      { openAppLink: async (...a) => (calls.push(a), 'ask'), warn: () => {} }
    );
    expect(verdict).toBe('cancelled');
    expect(calls).toHaveLength(1);
  });

  it('a hard-denied scheme:// link forced past the sanitizer never reaches main', async () => {
    for (const href of ['ms-msdt://x', 'Search-MS://q', 'file://host/x', 'shell://startup']) {
      const a = document.createElement('a');
      a.setAttribute('href', href);
      const calls: unknown[] = [];
      const verdict = await handleMarkdownLinkClick(
        { target: a, preventDefault: () => {} },
        { openAppLink: async (...x) => (calls.push(x), 'opened'), ask: async () => 'once', warn: () => {} }
      );
      expect(verdict, href).toBe('blocked');
      expect(calls, href).toEqual([]);
    }
  });

  it('the prompt is asked in the document the link is in (a popout is a second one)', async () => {
    const other = document.implementation.createHTMLDocument('popout');
    const a = other.createElement('a');
    a.setAttribute('href', 'vscode://file/a');
    other.body.append(a);
    let where: Document | null = null;
    await handleMarkdownLinkClick(
      { target: a, preventDefault: () => {} },
      { openAppLink: async () => 'ask', ask: async (_u, _s, d) => ((where = d), 'cancel'), warn: () => {} }
    );
    expect(where).toBe(other);
  });
});

describe('a right-click on a link to another app (#1658)', () => {
  it('asks nothing and opens nothing: the right button is the context menu', async () => {
    const host = document.createElement('div');
    host.innerHTML = renderMarkdown('[x](vscode://file/a)');
    const calls: unknown[] = [];
    let prevented = false;
    const verdict = await handleMarkdownLinkClick(
      { target: host.querySelector('a'), button: 2, preventDefault: () => (prevented = true) },
      { openAppLink: async (...a) => (calls.push(a), 'ask'), ask: async () => 'once', warn: () => {} }
    );
    expect(verdict).toBe('ignored');
    expect(prevented).toBe(true);
    expect(calls).toEqual([]);
  });
});

// #1936, measured in the real app: Chromium sends a right-click on a link as
// mousedown, mouseup, AUXCLICK and contextmenu, all with button 2, so the
// reply's `onAuxClick` saw it and the web link opened in the browser. The side
// buttons (3 back, 4 forward) arrive as `auxclick` too.
describe('only the left and middle buttons open a web link (#1936)', () => {
  async function press(button: number | undefined): Promise<{ verdict: LinkClickVerdict; opened: string[]; prevented: boolean }> {
    const host = document.createElement('div');
    host.innerHTML = renderMarkdown('[docs](https://example.test/docs)');
    const opened: string[] = [];
    let prevented = false;
    const verdict = await handleMarkdownLinkClick(
      { target: host.querySelector('a'), button, preventDefault: () => (prevented = true) },
      { openExternal: async (url) => (opened.push(url), true), warn: () => {} }
    );
    return { verdict, opened, prevented };
  }

  it.each([
    { button: 2, name: 'right' },
    { button: 3, name: 'back' },
    { button: 4, name: 'forward' },
  ])('button $button ($name) opens nothing, and still never navigates the window', async ({ button }) => {
    const r = await press(button);
    expect(r.verdict).toBe('ignored');
    expect(r.opened).toEqual([]);
    expect(r.prevented).toBe(true);
  });

  it.each<{ button: number | undefined; name: string }>([
    { button: 0, name: 'left' },
    { button: 1, name: 'middle' },
    { button: undefined, name: 'a keyboard Enter, which has no button' },
  ])('button $button ($name) opens it', async ({ button }) => {
    const r = await press(button);
    expect(r.verdict).toBe('opened');
    expect(r.opened).toEqual(['https://example.test/docs']);
  });
});
