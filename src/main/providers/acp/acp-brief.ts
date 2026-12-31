// What a session is told by the app before its first message (issue 2430), and
// what becomes of it when it has to go into a message instead of beside one.
//
// An agent that takes a `systemPrompt` gets it with every `session/new` and every
// `session/load`: Codex does not keep it with the conversation (read in its
// adapter 2.18.0, `spike/findings/2343-other-ais.md`). Two cases are left:
//
//   - an agent that takes none: the words go in front of the first message;
//   - words that are not the ones this conversation has: Codex reads the new ones
//     only once it next shortens the conversation, so they go in front of the next
//     message as well.
//
// As a BLOCK OF ITS OWN between two fixed lines, so that a conversation read back
// can show the user's words without them.
import crypto from 'crypto';

const OPEN =
  '[switchboard: your standing instructions for this session. Where they differ from earlier ones, these count.]';
const CLOSE = '[switchboard: end of the standing instructions]';

export function briefBlock(brief: string): string {
  return `${OPEN}\n\n${brief}\n\n${CLOSE}\n\n`;
}

const BESIDE_OPEN = '[switchboard: a note from the app, not from the user]';
const BESIDE_CLOSE = '[switchboard: end of the note]';

/** What the app has to say beside one message (`ControlSession.beside`, issue 2345), the same way. */
export function besideBlock(said: string): string {
  return `${BESIDE_OPEN}\n\n${said}\n\n${BESIDE_CLOSE}\n\n`;
}

const FRAMES = [
  [OPEN, CLOSE],
  [BESIDE_OPEN, BESIDE_CLOSE],
] as const;

/** A user message read back, without the blocks the app put in front of it. */
export function withoutBrief(text: string): string {
  let rest = text;
  for (const [open, close] of FRAMES) {
    const end = rest.startsWith(open) ? rest.indexOf(close) : -1;
    if (end >= 0) rest = rest.slice(end + close.length).trimStart();
  }
  return rest;
}

/** Which words a conversation was given: kept with it, so they are not given twice. */
export function briefDigest(brief: string): string {
  return crypto.createHash('sha256').update(brief).digest('hex').slice(0, 16);
}
