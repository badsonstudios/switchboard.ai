// What a page the user has allowed onto the web gets from it (issue 2090).
//
// Main fetches, and the page is handed the bytes: its own session has no network.
// GET, no cookie, no referrer, and PUBLIC MACHINES ONLY. The name is looked up once
// and the connection goes to the address that was checked. Checking first and
// fetching by name afterwards is two lookups, and a name server under the page's
// control can answer the second one with `127.0.0.1` (measured, spike/findings).
import dns from 'dns';
import http from 'http';
import https from 'https';
import net from 'net';
import os from 'os';
import { Readable } from 'stream';
import tls from 'tls';
import zlib from 'zlib';
import { isPublicAddress } from './requests';

/** How long one thing from the web may take, all of it. */
const WEB_TIMEOUT_MS = 30_000;
const MAX_HOPS = 10;

type Found = readonly { address: string; family: number }[];

/** Asking the system takes 10 ms, and a page can make main ask for every address it looks up. */
const NETWORKS_FOR_MS = 5000;
let networks: { at: number; list: net.BlockList } | undefined;

/** The networks this computer is on. An IPv6 one has public addresses, and is still somebody's home. */
function ownNetworks(): net.BlockList {
  if (networks && Math.abs(Date.now() - networks.at) < NETWORKS_FOR_MS) return networks.list;
  const list = new net.BlockList();
  for (const one of Object.values(os.networkInterfaces()).flat()) {
    // `::1/64` would take in every IPv4 address there is; loopback is never public anyway
    if (!one || one.internal) continue;
    const bits = Number(one.cidr?.split('/')[1] ?? 128);
    if (one.family === 'IPv4') list.addSubnet(one.address, bits, 'ipv4');
    else list.addSubnet(one.address.split('%')[0], Math.min(bits, 64), 'ipv6');
  }
  networks = { at: Date.now(), list };
  return list;
}

export function mayConnect(address: string, own: net.BlockList = ownNetworks()): boolean {
  return isPublicAddress(address) && !own.check(address, net.isIPv6(address) ? 'ipv6' : 'ipv4');
}

/** Node's own lookup, which fails when any machine the name leads to is not a public one. */
export function publicLookup(
  find: (host: string) => Promise<Found> = (host) => dns.promises.lookup(host, { all: true }),
  ok: (address: string) => boolean = mayConnect
): net.LookupFunction {
  return (host, options, callback) => {
    void find(host).then(
      (found) => {
        if (found.length === 0 || !found.every((one) => ok(one.address))) {
          callback(new Error('not a public address'), '', 0);
        } else if (options.all) callback(null, [...found]);
        else callback(null, found[0].address, found[0].family);
      },
      (err: unknown) => callback(err as NodeJS.ErrnoException, '', 0)
    );
  };
}

/** The ports below 1024 that are the web's. The others are mail servers and the like, which a browser refuses too. */
const WEB_PORTS = new Set(['', '80', '443']);

/** An address of the web, with nothing in it that is not for a web server, and not a private machine by number. */
export function webAddress(address: string, ok: (address: string) => boolean = mayConnect): URL | null {
  try {
    const url = new URL(address);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) return null;
    if (!WEB_PORTS.has(url.port) && Number(url.port) < 1024) return null;
    const host = url.hostname.replace(/^\[|\]$/g, '');
    // Node asks no lookup about these
    return net.isIP(host) && !ok(host) ? null : url;
  } catch {
    return null;
  }
}

/**
 * This computer's certificates as well as Node's: a company's, or a virus scanner's,
 * are only there. Made once: it is 8 ms of main's time.
 */
let trusted: tls.SecureContext | undefined;
function certificates(): tls.SecureContext {
  trusted ??= tls.createSecureContext({
    ca: [...new Set([...tls.getCACertificates('default'), ...tls.getCACertificates('system')])],
  });
  return trusted;
}

export interface WebOptions {
  readonly userAgent: string;
  /** overridable for tests, which have no public machine to ask */
  readonly lookup?: net.LookupFunction;
  readonly ok?: (address: string) => boolean;
}

function ask(url: URL, signal: AbortSignal, options: WebOptions): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    const secure = url.protocol === 'https:';
    const request = (secure ? https : http).request(url, {
      method: 'GET',
      agent: false,
      signal,
      lookup: options.lookup ?? publicLookup(),
      headers: { accept: '*/*', 'accept-encoding': 'gzip, deflate, br', 'user-agent': options.userAgent },
      ...(secure ? { secureContext: certificates() } : {}),
    });
    request.on('error', reject);
    request.on('response', resolve);
    request.end();
  });
}

function unpacked(answer: http.IncomingMessage): Readable {
  const kind = answer.headers['content-encoding']?.trim().toLowerCase();
  if (!kind || kind === 'identity') return answer;
  const by = { gzip: zlib.createGunzip, 'x-gzip': zlib.createGunzip, deflate: zlib.createInflate, br: zlib.createBrotliDecompress }[kind];
  if (!by) throw new Error('packed in a way nobody asked for');
  const out = by();
  answer.on('error', (err) => out.destroy(err));
  out.on('close', () => answer.destroy());
  return answer.pipe(out);
}

/** One thing from the web, redirects followed and each one checked. Throws when it is not to be had. */
export async function fetchFromWeb(address: string, options: WebOptions): Promise<Response> {
  const signal = AbortSignal.timeout(WEB_TIMEOUT_MS);
  let next = address;
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    const url = webAddress(next, options.ok);
    if (!url) throw new Error('not a public web address');
    const answer = await ask(url, signal, options);
    let given = false;
    try {
      const status = answer.statusCode ?? 0;
      if ([301, 302, 303, 307, 308].includes(status) && answer.headers.location) {
        next = new URL(answer.headers.location, url).href;
        continue;
      }
      if (status < 200 || status > 599) throw new Error('not an answer');
      // only what is needed to use the bytes: no cookie, no policy, no refresh
      const headers: Record<string, string> = { 'cache-control': 'no-store' };
      const type = answer.headers['content-type'];
      if (type) headers['content-type'] = type;
      if ([204, 205, 304].includes(status)) return new Response(null, { status, headers });
      const response = new Response(Readable.toWeb(unpacked(answer)) as ReadableStream, { status, headers });
      given = true;
      return response;
    } finally {
      // or its connection stays until the time is up
      if (!given) answer.destroy();
    }
  }
  throw new Error('too many redirects');
}
