// The web, for a page that was allowed it. The server is on this machine, so the
// two rules that keep a page away from this machine are put in by hand where a test
// needs an answer, and are the real ones everywhere else.
import http from 'http';
import net from 'net';
import os from 'os';
import zlib from 'zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchFromWeb, mayConnect, publicLookup, webAddress } from './web';

let server: http.Server;
let port: number;
let heard: { url?: string; headers: http.IncomingHttpHeaders }[];
let answer: http.RequestListener;
beforeEach(async () => {
  heard = [];
  answer = (_req, res) => void res.end('hello');
  server = http.createServer((req, res) => {
    heard.push({ url: req.url, headers: req.headers });
    answer(req, res);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as net.AddressInfo).port;
});
afterEach(() => {
  server.closeAllConnections();
  server.close();
});

const names: Record<string, string[]> = {
  'cdn.example': ['93.184.216.34', '2606:4700::1'],
  'mixed.example': ['93.184.216.34', '192.168.1.1'],
  'router.example': ['192.168.1.1'],
  'nowhere.example': [],
};
const find = async (host: string): Promise<{ address: string; family: number }[]> => {
  if (!(host in names)) throw new Error('no such name');
  return names[host].map((address) => ({ address, family: net.isIP(address) }));
};
const ask = (host: string, all = true): Promise<unknown> =>
  new Promise((resolve) => publicLookup(find)(host, { all }, (err, found) => resolve(err ? err.message : found)));

describe('where a connection may go', () => {
  it('is what the one lookup found, when every machine it found is public', async () => {
    expect(await ask('cdn.example')).toHaveLength(2);
    expect(await ask('cdn.example', false)).toBe('93.184.216.34');
    for (const host of ['mixed.example', 'router.example', 'nowhere.example']) expect(await ask(host)).toBe('not a public address');
    expect(await ask('unknown.example')).toBe('no such name');
  });

  it('the name is looked up once, so a second answer cannot be another machine', async () => {
    const lookedUp = vi.fn(find);
    await expect(
      fetchFromWeb(`http://router.example:${port}/`, { userAgent: 'x', lookup: publicLookup(lookedUp) })
    ).rejects.toThrow('not a public address');
    expect(lookedUp).toHaveBeenCalledTimes(1);
    expect(heard).toEqual([]);
  });

  it('is never the network this computer is on, public addresses and all', () => {
    vi.useFakeTimers({ now: Date.now() + 60_000 });
    const spy = vi.spyOn(os, 'networkInterfaces').mockReturnValue({
      wifi: [{ address: '2a00:1450:4009:aaaa::5', family: 'IPv6', cidr: '2a00:1450:4009:aaaa::5/128' } as os.NetworkInterfaceInfo],
    });
    try {
      expect(mayConnect('2a00:1450:4009:aaaa::1')).toBe(false);
      expect(mayConnect('2a00:1450:4009:bbbb::1')).toBe(true);
      // asked of the system once for all of that
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
      vi.useRealTimers();
    }
  });

  it.each([
    ['https://cdn.example/x', true],
    ['http://8.8.8.8/', true],
    ['http://localhost:3000/', true], // a name: the lookup says no
    // every way of writing 127.0.0.1 a browser takes
    ['http://127.0.0.1/', false],
    ['http://127.1/', false],
    ['http://0x7f.0.0.1/', false],
    ['http://2130706433/', false],
    ['http://017700000001/', false],
    ['http://[::1]/', false],
    ['http://[::ffff:127.0.0.1]/', false],
    ['https://me:secret@cdn.example/', false],
    ['ftp://cdn.example/', false],
    ['file:///C:/x', false],
    ['http://cdn.example:8080/', true],
    ['http://mail.example:25/', false],
  ])('%s: %s', (address, ok) => {
    expect(webAddress(address) !== null).toBe(ok);
  });

  it('localhost, by the real lookup', async () => {
    await expect(fetchFromWeb(`http://localhost:${port}/`, { userAgent: 'x' })).rejects.toThrow('not a public address');
    expect(heard).toEqual([]);
  });
});

describe('what comes back', () => {
  const here = { userAgent: 'a browser', lookup: publicLookup(async () => [{ address: '127.0.0.1', family: 4 }], () => true) };
  const get = (path = '/', ok?: (address: string) => boolean): Promise<Response> =>
    fetchFromWeb(`http://cdn.example:${port}${path}`, { ...here, ok });

  it('the bytes and their type, and nothing about the user goes out', async () => {
    answer = (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/css', 'set-cookie': 'a=1', refresh: '0;url=http://x/' });
      res.end('p{}');
    };
    const got = await get('/a.css?x=1');
    expect(await got.text()).toBe('p{}');
    expect([...got.headers]).toEqual([
      ['cache-control', 'no-store'],
      ['content-type', 'text/css'],
    ]);
    expect(heard[0].url).toBe('/a.css?x=1');
    expect(Object.keys(heard[0].headers).sort()).toEqual(['accept', 'accept-encoding', 'connection', 'host', 'user-agent']);
    expect(heard[0].headers['user-agent']).toBe('a browser');
  });

  it.each([
    ['gzip', zlib.gzipSync],
    ['br', zlib.brotliCompressSync],
    ['deflate', zlib.deflateSync],
  ])('unpacked from %s', async (kind, pack) => {
    answer = (_req, res) => {
      res.setHeader('content-encoding', kind);
      res.end(pack(Buffer.from('packed')));
    };
    expect(await (await get()).text()).toBe('packed');
  });

  it('a redirect is followed, and checked like the first address', async () => {
    answer = (req, res) => {
      res.writeHead(302, { location: req.url === '/to-us' ? `http://127.0.0.1:${port}/secret` : '/there' });
      res.end();
    };
    // sent round and round
    await expect(get('/')).rejects.toThrow('too many redirects');
    heard.length = 0;
    await expect(get('/to-us')).rejects.toThrow('not a public web address');
    expect(heard.map((one) => one.url)).toEqual(['/to-us']);
  });

  it('a failure is one, wherever it happens, and is thrown at nobody else', async () => {
    answer = (_req, res) => {
      res.setHeader('content-encoding', 'gzip');
      res.end('not gzip');
    };
    await expect((await get()).text()).rejects.toThrow();
    answer = (_req, res) => {
      res.writeHead(200, { 'content-length': '1000' });
      res.write('part');
      setTimeout(() => res.destroy(), 20);
    };
    await expect((await get()).text()).rejects.toThrow();
    answer = (req) => void req.socket.destroy();
    await expect(get()).rejects.toThrow();
    answer = (_req, res) => {
      res.writeHead(200);
      res.write('x'.repeat(100_000));
    };
    await (await get()).body?.cancel();
    for (const headers of [{ 'content-encoding': 'zip' }, { location: 'http://' }]) {
      answer = (_req, res) => void res.writeHead('location' in headers ? 302 : 200, headers).write('x');
      await expect(get()).rejects.toThrow();
      // the connection is let go of, and not when the time is up
      await vi.waitFor(async () => expect(await new Promise((r) => server.getConnections((_e, n) => r(n)))).toBe(0));
    }
    answer = (_req, res) => void res.writeHead(404).end();
    expect((await get()).status).toBe(404);
  });
});
