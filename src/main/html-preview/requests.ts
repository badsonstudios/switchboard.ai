// What becomes of each request a previewed page makes (issue 2090).
//
// Asked in main, for every request of the preview's session, whatever the page's
// own policy said about it. The answer is "no" unless a line below says yes.
import { BlockList, isIP } from 'net';
import { HTML_PREVIEW_SCHEME } from '../../shared/html-preview';
import { REPORT_PATH } from './page-files';

export interface PageRequest {
  readonly url: string;
  readonly method: string;
  /** electron's `resourceType` */
  readonly resourceType: string;
}

export type PageRequestVerdict =
  | 'serve'
  /** Chromium saying what the policy refused */
  | 'report'
  /** bytes the page already has */
  | 'inline'
  /** the web, for a page the user has allowed */
  | 'fetch'
  | 'refuse';

/** What a page is made of. Not a frame, an object, a socket or a ping. */
const PARTS = new Set(['stylesheet', 'script', 'image', 'font', 'media']);

export function judgeRequest(request: PageRequest, page: { token: string; remote: boolean } | undefined): PageRequestVerdict {
  if (!page) return 'refuse';
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return 'refuse';
  }
  const part = PARTS.has(request.resourceType);
  switch (url.protocol) {
    case `${HTML_PREVIEW_SCHEME}:`:
      if (url.host !== page.token) return 'refuse';
      if (url.pathname === REPORT_PATH) return 'report';
      // never `xhr`: a page USES its own files. That is no secret from it, for a
      // stylesheet or a picture can be read back with some trouble (measured), but
      // it does mean nothing it asks for is handed over as text
      return request.method === 'GET' && (part || request.resourceType === 'mainFrame') ? 'serve' : 'refuse';
    case 'data:':
    case 'blob:':
      return part ? 'inline' : 'refuse';
    case 'http:':
    case 'https:':
      return page.remote && request.method === 'GET' && (part || request.resourceType === 'xhr') ? 'fetch' : 'refuse';
    default:
      return 'refuse';
  }
}

/** The host a refused address names, for the notice; '' for one that is not on the web. */
export function webHost(address: unknown): string {
  if (typeof address !== 'string') return '';
  try {
    const url = new URL(address);
    return ['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) ? url.host.slice(0, 200) : '';
  } catch {
    return '';
  }
}

// --- which machines an allowed page may reach --------------------------------
//
// THE PUBLIC WEB ONLY. This computer, the home network and a company's own are
// where a page could do harm the user did not agree to: a router's settings, a
// dev server, a cloud machine's credentials at 169.254.169.254.

const notPublic = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) {
  notPublic.addSubnet(net, bits, 'ipv4');
}
/** Within the one block IPv6 hands out: documentation, and two ways of wrapping an IPv4 address. */
for (const [net, bits] of [['2001:db8::', 32], ['2001::', 23], ['2002::', 16], ['3fff::', 20]] as const) {
  notPublic.addSubnet(net, bits, 'ipv6');
}
const v6Public = new BlockList();
v6Public.addSubnet('2000::', 3, 'ipv6');

export function isPublicAddress(address: string): boolean {
  const plain = address.replace(/^\[|\]$/g, '');
  const kind = isIP(plain);
  if (kind === 4) return !notPublic.check(plain, 'ipv4');
  if (kind === 6) return v6Public.check(plain, 'ipv6') && !notPublic.check(plain, 'ipv6');
  return false;
}
