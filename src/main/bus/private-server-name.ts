// The name our tool server has on an AI where a server is known by nothing else
// (issue 2430). Our tools are approved in advance there, under this name, so it is
// ours alone: `switchboard_` and a random part. Claude is told which servers are ours
// by a file of its own and keeps the plain name.
//
// NEW AT EACH START of a session. The approvals travel with the start too, so
// nothing has to remember it. A conversation that is opened again finds its tools
// under another name than it knew them by, as one from before this change does.
//
// NEVER SHOWN. The engine puts `switchboard` back into everything the agent says,
// and the log cuts it out (`log/redact.ts`). Both go by its SHAPE: what an agent
// reads back from an earlier start has that start's name in it. Whether a server IS
// ours goes by the exact name of this start, never by the shape.
import crypto from 'crypto';
import { BUS_SERVER_NAME } from './bus-paths';

/** 64 bits. Short enough that the longest tool's full name stays under 64 characters. */
const RANDOM_BYTES = 8;
const HEX = RANDOM_BYTES * 2;
const PREFIX = `${BUS_SERVER_NAME}_`;

const WHOLE = new RegExp(`^${PREFIX}[0-9a-f]{${HEX}}$`);
const ANYWHERE = new RegExp(`${PREFIX}[0-9a-f]{${HEX}}`, 'g');
const BEGUN = new RegExp(`^${PREFIX}[0-9a-f]{0,${HEX - 1}}$`);

/** A name for one start of a session. */
export function newPrivateServerName(): string {
  return `${PREFIX}${crypto.randomBytes(RANDOM_BYTES).toString('hex')}`;
}

/** Is this a name made here, for this start or any other? */
export function isPrivateServerName(name: string): boolean {
  return WHOLE.test(name);
}

/** `s` with `switchboard` for every private name in it. */
export function shownText(s: string): string {
  return s.includes(PREFIX) ? s.replace(ANYWHERE, BUS_SERVER_NAME) : s;
}

/** The same for every text in a value: the same value when there is none, a changed copy when there is. */
export function shownValue<T>(v: T): T {
  return walk(v) as T;
}

/** How much of the end of `s` could be the beginning of a private name, cut off mid-word. */
export function begunName(s: string): number {
  for (let n = Math.min(s.length, PREFIX.length + HEX - 1); n > 0; n--) {
    const end = s.slice(-n);
    if (n < PREFIX.length ? PREFIX.startsWith(end) : BEGUN.test(end)) return n;
  }
  return 0;
}

function walk(v: unknown): unknown {
  if (typeof v === 'string') return shownText(v);
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) {
    const out = v.map(walk);
    return out.some((x, i) => x !== v[i]) ? out : v;
  }
  const entries = Object.entries(v);
  const out = entries.map(([k, x]) => [shownText(k), walk(x)] as const);
  return out.some(([k, x], i) => k !== entries[i][0] || x !== entries[i][1]) ? Object.fromEntries(out) : v;
}
