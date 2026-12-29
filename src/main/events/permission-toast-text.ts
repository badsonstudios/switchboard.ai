// What a notification about a held request SAYS, and which buttons it has. PURE.
//
// ONE RULE, IN ONE PLACE (issue 2397): there is an Allow button only when
// everything that matters for the answer is in the text, whole, and can be read
// there. That means ALL of:
//
//   - the tool is in `KINDS`, so the app knows which of its fields matter
//   - an ACP agent, whose title is free text, says it is that kind of call too
//   - it has no other field, bar the ones that change nothing (`quiet-fields`)
//   - each text is made of plain characters (`PLAIN`)
//   - with the reason the bar would show, it fits in what is really visible
//
// Anything else gets "Open session" in its place, and a text that says there is
// more. When in doubt it is NOT allowable: the cost of that is one click.
//
// AN AGENT'S WORDS STAND IN “ ”, and `PLAIN` has no such marks, so nothing an
// agent writes can end the quotation and go on as if the app were speaking.
//
// The phone and the webhook have no buttons. `bodyFor` in `main/index.ts` uses
// this text for them too, but often too early to have a request (issue 2405).
import { ASK_USER_QUESTION_TOOL, parseAskUserQuestion } from '../../shared/ask-user-question';
import { clipCodeUnits, clipPathStart } from '../../shared/clip-text';
import type { Translate } from '../../shared/i18n';
import type { PermissionRequest } from '../../shared/ipc/permissions';
import { EXIT_PLAN_MODE_TOOL } from '../../shared/plan-mode';
import { ABOUT_A_COMMAND, isNotSet } from '../../shared/quiet-fields';

/** `open` raises the session at its question and decides nothing. */
export type ToastButton = 'allow' | 'deny' | 'open';

export interface PermissionToastText {
  body: string;
  /** in the order they are attached: the OS reports a press as an index into this */
  buttons: readonly ToastButton[];
}

const CAN_ALLOW: readonly ToastButton[] = ['allow', 'deny'];
const MUST_OPEN: readonly ToastButton[] = ['open', 'deny'];

/**
 * The tools that can be allowed from a notification: the field that says what
 * the call does, the ones that may stand beside it, by their names, and the
 * `kind` an ACP agent has to give a call with this title.
 *
 * Not here on purpose: a change to a file and a plan (nobody can read those in
 * three lines), and every MCP tool (nobody knows which argument matters).
 * "Run command" is what `acp-question` calls a command that has no other title.
 */
const KINDS: Readonly<Record<string, { says: string; beside: readonly string[]; acp: readonly string[] }>> = {
  Bash: { says: 'command', beside: [], acp: ['execute'] },
  PowerShell: { says: 'command', beside: [], acp: ['execute'] },
  'Run command': { says: 'command', beside: ['cwd'], acp: ['execute'] },
  WebFetch: { says: 'url', beside: ['prompt'], acp: ['fetch'] },
  WebSearch: { says: 'query', beside: [], acp: ['fetch', 'search'] },
  Read: { says: 'file_path', beside: ['offset', 'limit'], acp: ['read'] },
};

/**
 * Text that is read as it is written: printable ASCII and the accented letters
 * of Western Europe, one space at a time. So nothing that turns the text round,
 * has no width, or looks like another letter; and no line break or run of
 * spaces, which Windows would draw differently from what will run.
 *
 * Not here, though they are letters: every i with something on it in place of
 * its dot, eth and thorn, and all after ÿ (a dotless i, a kra, an l with a dot,
 * an n after an apostrophe, …).
 */
const PLAIN = /^[!-~À-ËÑ-ÖØ-Ýß-ëñ-öø-ýÿ]+(?: [!-~À-ËÑ-ÖØ-Ýß-ëñ-öø-ýÿ]+)*$/;
/** A web address: one other letter is another site, so ASCII and nothing else. */
const PLAIN_ADDRESS = /^[!-~]+$/;

/**
 * What is really visible of a notification's text.
 *
 * Windows drops what does not fit without a word. It shows about four lines; in
 * its font (Segoe UI, 14 px) about 50 characters of a path or a command go in
 * one, measured. macOS shows less. So the count here is THREE lines of 30, which
 * leaves room for wide letters, for a word that moves to the next line and for a
 * larger text size.
 */
const LINES = 3;
const COLUMNS = 30;
const WIDE = /[@WMm%&ŒœÆæ]/g;

const widthOf = (word: string): number => word.length + (word.match(WIDE)?.length ?? 0);

/** Does all of it show? */
export function fitsInToast(text: string): boolean {
  let lines = 1;
  let at = 0;
  for (const word of text.split(' ')) {
    const width = widthOf(word);
    if (at > 0 && at + 1 + width <= COLUMNS) {
      at += 1 + width;
      continue;
    }
    if (at > 0) lines++;
    // a word longer than a line runs on over the next ones
    lines += Math.max(0, Math.ceil(width / COLUMNS) - 1);
    at = width % COLUMNS || (width > 0 ? COLUMNS : 0);
  }
  return lines <= LINES;
}

const quoted = (text: string): string => `“${text}”`;

/** All that the call would do, or null when some of it is not known or not plain. */
function allOfIt(req: PermissionRequest): string | null {
  const kind = Object.hasOwn(KINDS, req.tool) ? KINDS[req.tool] : undefined;
  if (!kind) return null;
  if (req.agentKind !== undefined && !kind.acp.includes(req.agentKind)) return null;
  const input = req.input ?? {};
  const main = input[kind.says];
  const plain = kind.says === 'url' ? PLAIN_ADDRESS : PLAIN;
  if (typeof main !== 'string' || !plain.test(main)) return null;
  const parts = [quoted(main)];
  for (const [field, value] of Object.entries(input)) {
    if (field === kind.says || isNotSet(field, value)) continue;
    if (kind.says === 'command' && ABOUT_A_COMMAND.includes(field)) continue;
    if (!kind.beside.includes(field)) return null;
    if (typeof value === 'number') parts.push(`${field}: ${value}`);
    else if (typeof value === 'string' && PLAIN.test(value)) parts.push(`${field}: ${quoted(value)}`);
    else return null;
  }
  return parts.join(' ');
}

/** The text of a notification with an Allow button, or null: it gets none. */
function allowable(req: PermissionRequest, t: Translate): string | null {
  const detail = allOfIt(req);
  if (detail === null) return null;
  const question = t('notification.permissionDetail', { tool: req.tool, detail });
  let body = question;
  if (req.reason) {
    if (!PLAIN.test(req.reason)) return null;
    body = t('notification.permissionReason', { question, reason: quoted(req.reason) });
  }
  return fitsInToast(body) ? body : null;
}

/** Fields worth showing a part of, the most telling first. */
const TELLING = [
  'command',
  'file_path',
  'path',
  'url',
  'pattern',
  'notebook_path',
  'description',
  'prompt',
] as const;

const MAX_TOOL = 40;
const MAX_DETAIL = 60;
const MAX_QUESTION = 90;

/** Of these the end is kept: that is where the file's name is. */
const PATHS: readonly string[] = ['file_path', 'path', 'notebook_path'];

/** An agent's text for a line that shows a PART of it: one line, nothing unseen in it, cut to size. */
function partOf(text: string, max: number, isPath = false): string {
  const line = text
    .replace(/\s+/g, ' ')
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .replace(/[“”]/g, '"')
    .trim();
  if (isPath) return clipPathStart(line, max);
  return line.length > max ? `${clipCodeUnits(line, max - 1)}…` : line;
}

/** A tool's name. One that is more than a single word is quoted: it could be a sentence. */
function nameOf(tool: string, t: Translate): string {
  const name = partOf(tool ?? '', MAX_TOOL);
  if (name === '') return t('notification.unknownTool');
  return Object.hasOwn(KINDS, tool) || /^\w+$/.test(name) ? name : quoted(name);
}

function questionOf(req: PermissionRequest, t: Translate): string {
  if (req.tool === EXIT_PLAN_MODE_TOOL) return t('approval.planTitle');
  const input = req.input ?? {};
  const said: Array<[string, unknown]> = [...TELLING.map((f): [string, unknown] => [f, input[f]]), ['reason', req.reason]];
  const detail = said
    .map(([field, v]) => (typeof v === 'string' ? partOf(v, MAX_DETAIL, PATHS.includes(field)) : ''))
    .find((v) => v !== '');
  const tool = nameOf(req.tool, t);
  // two keys, not a concatenation: word order is a translator's business
  return detail
    ? t('notification.permissionDetail', { tool, detail: quoted(detail) })
    : t('approval.title', { tool });
}

/**
 * The text and the buttons, together, so that the one can never be about another
 * request than the other.
 *
 * `req.tool` and not `displayName`: the approval bar's heading is the tool, and
 * the display name of an MCP tool is whatever its server likes.
 */
export function permissionToastText(req: PermissionRequest, t: Translate): PermissionToastText {
  // A question of the CLI's own has NO buttons (#563). An allow with no answers
  // comes back as "The user did not answer the questions" (measured), so Allow
  // would throw the question away. A click opens the card, where it is answered.
  if (req.tool === ASK_USER_QUESTION_TOOL) {
    const questions = parseAskUserQuestion(req.input ?? {});
    const body = questions
      ? t('notification.question', {
          question: partOf(questions[0].question, MAX_QUESTION),
          more: questions.length - 1,
        })
      : t('notification.questionFallback');
    return { body, buttons: [] };
  }
  const all = allowable(req, t);
  if (all !== null) return { body: all, buttons: CAN_ALLOW };
  return { body: t('notification.permissionPart', { question: questionOf(req, t) }), buttons: MUST_OPEN };
}
