import { describe, expect, it } from 'vitest';
import { isPublicAddress, judgeRequest, webHost } from './requests';
import { plainUserAgent } from './box';

const blocked = { token: 'tok', remote: false };
const allowed = { token: 'tok', remote: true };
const get = (url: string, resourceType = 'image', method = 'GET') => ({ url, resourceType, method });

describe('a request a previewed page makes', () => {
  it.each(['mainFrame', 'stylesheet', 'script', 'image', 'font', 'media'])('is served its own files, as %s', (type) => {
    expect(judgeRequest(get('sb-html://tok/a.css', type), blocked)).toBe('serve');
  });

  it.each([
    ['its own files read back', get('sb-html://tok/a.css', 'xhr')],
    ["another page's files", get('sb-html://other/a.css')],
    ['a frame of its own', get('sb-html://tok/b.html', 'subFrame')],
    ['a file on the disk', get('file:///C:/Windows/win.ini')],
    ['a file on a share', get('file://server/share/x.png')],
    ['a frame made of data', get('data:text/html,x', 'subFrame')],
    ["the app's own pictures", get('sb-doc-image://x/?p=1')],
    ["the browser's own pages", get('chrome://gpu', 'mainFrame')],
    ['something that is not an address', get('::')],
  ])('is refused %s, allowed or not', (_what, request) => {
    expect(judgeRequest(request, blocked)).toBe('refuse');
    expect(judgeRequest(request, allowed)).toBe('refuse');
  });

  it.each(['mainFrame', 'subFrame', 'stylesheet', 'script', 'image', 'font', 'object', 'xhr', 'ping', 'media', 'webSocket', 'other'])(
    'is refused the web, as %s',
    (type) => {
      for (const url of ['https://example.com/x', 'http://127.0.0.1:3000/', 'ws://example.com/', 'wss://example.com/']) {
        expect(judgeRequest(get(url, type), blocked)).toBe('refuse');
      }
    }
  );

  it('once allowed, gets what a page is made of and nothing it could post or keep open', () => {
    for (const type of ['stylesheet', 'script', 'image', 'font', 'media', 'xhr']) {
      expect(judgeRequest(get('https://example.com/x', type), allowed)).toBe('fetch');
      expect(judgeRequest(get('https://example.com/x', type, 'POST'), allowed)).toBe('refuse');
    }
    for (const type of ['mainFrame', 'subFrame', 'object', 'ping', 'webSocket', 'other']) {
      expect(judgeRequest(get('https://example.com/x', type), allowed)).toBe('refuse');
    }
    expect(judgeRequest(get('wss://example.com/', 'webSocket'), allowed)).toBe('refuse');
  });

  it('is refused when no page is known to have made it', () => {
    expect(judgeRequest(get('sb-html://tok/a.css'), undefined)).toBe('refuse');
    expect(judgeRequest(get('data:,x'), undefined)).toBe('refuse');
  });

  it("knows Chromium's reports from files", () => {
    expect(judgeRequest(get('sb-html://tok/.blocked', 'cspReport', 'POST'), blocked)).toBe('report');
  });
});

describe('which machines an allowed page may reach', () => {
  it.each(['93.184.216.34', '8.8.8.8', '172.32.0.1', '[2606:4700::6810:84e5]', '2a00:1450:4009::200e'])('%s', (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });
  it.each([
    '127.0.0.1', '127.9.9.9', '0.0.0.0', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254',
    '100.64.0.1', '224.0.0.1', '255.255.255.255', '[::1]', '::', '[fe80::1]', 'fd00::1', '::ffff:127.0.0.1', '::ffff:7f00:1',
    '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', 'localhost', '',
  ])('not %s', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
});

it('a refused address is named by its host, and only one on the web is', () => {
  expect(webHost('https://fonts.example.com/css?x=1')).toBe('fonts.example.com');
  expect(webHost('wss://example.com:81/')).toBe('example.com:81');
  for (const other of ['inline', 'blob', 'sb-html://tok/a', 'data:,x', 'mailto:a@b.c', undefined, 7]) expect(webHost(other)).toBe('');
});

it("the web is not told which app is asking", () => {
  expect(
    plainUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) switchboard.ai/0.8.163 Chrome/150.0 Electron/43.1.1 Safari/537.36')
  ).toBe('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0 Safari/537.36');
});
