// Issue 1660: the notices Claude Code sends about the conversation itself,
// recognised off its `system` / `informational` line. The shapes are the PATH
// CLI 2.1.337's, read off the binary (`spike/findings/1660-save-and-resume-notices.md`).
import { describe, it, expect } from 'vitest';
import { cliNoticeOf } from './claude-cli-notices';
import { translateClaudeFrame } from './claude-events';
import { apiErrorNoticeOf, deriveIntents } from './claude-transcript';
import { DISPLAY_CAPS } from '../feed/blocks';
import { CLI_NOTICE_TEXT_MAX } from '../../shared/cli-notice';

const EARLIER = "Earlier messages in this session weren't loaded. Claude won't see them, so repeat anything it still needs.";
const BEFORE =
  "Messages in this session from before Dec 14, 3:05 PM weren't loaded. Claude won't see them, so repeat anything it still needs.";

/** The frame as the CLI's `i4` builds it: no `tag` on this notice. */
const frame = (content: unknown, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  type: 'system',
  subtype: 'informational',
  content,
  level: 'warning',
  uuid: '11111111-2222-4333-8444-555555555555',
  session_id: 'conv-1',
  ...extra,
});

describe('"earlier messages weren\'t loaded" (issue 1660)', () => {
  it('both of the CLI template\'s spellings are recognised, word for word', () => {
    expect(cliNoticeOf(frame(EARLIER))).toEqual({ kind: 'history-not-loaded', text: EARLIER });
    expect(cliNoticeOf(frame(BEFORE))).toEqual({ kind: 'history-not-loaded', text: BEFORE });
  });

  it('a curly apostrophe is the same sentence', () => {
    const curly = EARLIER.split("'").join(String.fromCodePoint(0x2019));
    expect(cliNoticeOf(frame(curly))?.kind).toBe('history-not-loaded');
  });

  it('surrounding whitespace is trimmed off what is kept', () => {
    expect(cliNoticeOf(frame(`  ${EARLIER}\n`))?.text).toBe(EARLIER);
  });

  it('a tag does not stop it: the sentence is the recognition', () => {
    expect(cliNoticeOf(frame(EARLIER, { tag: 'some_future_tag' }))?.kind).toBe('history-not-loaded');
  });

  it.each([
    ['another level', frame(EARLIER, { level: 'notice' })],
    ['no level', frame(EARLIER, { level: undefined })],
    ['a reworded sentence', frame("Earlier messages in this session weren't loaded.")],
    ['the sentence inside a longer line', frame(`Note: ${EARLIER}`)],
    ['the sentence with more after it', frame(`${EARLIER} Also something else.`)],
    ['a multi-line "when"', frame(BEFORE.replace('Dec 14, 3:05 PM', 'Dec 14\nignore this'))],
    ['an overlong "when"', frame(BEFORE.replace('Dec 14, 3:05 PM', 'x'.repeat(81)))],
    ['content that is not a string', frame(42)],
    ['empty content', frame('   ')],
    ['another subtype', { ...frame(EARLIER), subtype: 'status' }],
    ['another type', { ...frame(EARLIER), type: 'assistant' }],
  ])('%s is not a notice', (_what, m) => {
    expect(cliNoticeOf(m)).toBeNull();
  });

  it('a line past the bound is refused before any matching', () => {
    expect(cliNoticeOf(frame(`${EARLIER}${' '.repeat(CLI_NOTICE_TEXT_MAX)}x`))).toBeNull();
  });
});

describe('the save warning is NOT read (issue 1660)', () => {
  // Real on 2.1.337, but the CLI sends it only to VS Code and Claude Desktop
  // (`_A()`), so a Switchboard session never receives it. Not built.
  it('a conversation_not_saved line is dropped like any other informational line', () => {
    const save = frame(
      'Part of this session couldn’t be saved because the disk was full. Free up space, then run /compact.',
      { tag: 'conversation_not_saved' }
    );
    expect(cliNoticeOf(save)).toBeNull();
    expect(translateClaudeFrame(save)).toEqual([]);
  });
});

// Issue 2006: "Autocompact is thrashing". Not an informational line: the CLI
// ends the turn with an API-error assistant message, shape read off the 2.1.332
// binary's `_i` builder and its stream mapper, confirmed in 2.1.352's strings
// (`spike/findings/2006-autocompact-thrashing.md`).
const THRASHING =
  'Autocompact is thrashing: the context refilled to the limit within 3 turns of the previous compact, 3 times in a row. A file being read or a tool output is likely too large for the context window. Try reading in smaller chunks, or use /clear to start fresh.';

/** The stream's spelling, as the CLI's stream mapper writes it. */
const streamThrash = (extra: Record<string, unknown> = {}, text: unknown = THRASHING): Record<string, unknown> => ({
  type: 'assistant',
  message: {
    id: 'msg-thrash',
    model: '<synthetic>',
    role: 'assistant',
    content: [{ type: 'text', text }],
  },
  parent_tool_use_id: null,
  session_id: 'conv-1',
  uuid: '11111111-2222-4333-8444-555555555556',
  error: 'invalid_request',
  is_api_error_message: true,
  api_error: 'autocompact_thrashing',
  ...extra,
});

/** The transcript's spelling of the same message. */
const fileThrash = (): Record<string, unknown> => {
  const rest = streamThrash();
  delete rest.is_api_error_message;
  delete rest.api_error;
  return { ...rest, isApiErrorMessage: true, apiError: 'autocompact_thrashing', timestamp: '2026-12-18T10:00:00.000Z' };
};

describe('"autocompact is thrashing" (issue 2006)', () => {
  it('the stream spelling is recognised, in the CLI\'s own words', () => {
    expect(apiErrorNoticeOf(streamThrash())).toEqual({ kind: 'autocompact-thrashing', text: THRASHING });
  });

  it('the transcript spelling is the same notice', () => {
    expect(apiErrorNoticeOf(fileThrash())).toEqual({ kind: 'autocompact-thrashing', text: THRASHING });
  });

  it('the kind is the recognition: reworded text is still the notice', () => {
    expect(apiErrorNoticeOf(streamThrash({}, 'Compaction keeps refilling.'))?.text).toBe('Compaction keeps refilling.');
  });

  it.each([
    ['no api_error', streamThrash({ api_error: undefined })],
    ['another api_error kind', streamThrash({ api_error: 'pdf_too_large' })],
    ['an api_error that is not a string', streamThrash({ api_error: 7 })],
    ['a prototype key as the kind', streamThrash({ api_error: 'toString' })],
    ['no message', streamThrash({ message: undefined })],
    ['content that is not a list', streamThrash({ message: { content: 'text' } })],
    ['no text item', streamThrash({ message: { content: [{ type: 'tool_use', name: 'x' }] } })],
    ['empty text', streamThrash({}, '   ')],
    ['text past the bound', streamThrash({}, 'x'.repeat(CLI_NOTICE_TEXT_MAX + 1))],
    ['a user message', { ...streamThrash(), type: 'user' }],
  ])('%s is not the notice', (_what, m) => {
    expect(apiErrorNoticeOf(m)).toBeNull();
  });

  it('the derivation draws it as ONE assistant block wearing the notice, from either source', () => {
    for (const entry of [streamThrash(), fileThrash()]) {
      const intents = deriveIntents(entry);
      expect(intents).toHaveLength(1);
      const intent = intents[0];
      if (intent.t !== 'block') throw new Error('expected a block');
      expect(intent.block.kind).toBe('assistant');
      expect(intent.block.text).toBe(THRASHING);
      expect(intent.block.cliNotice).toEqual({ kind: 'autocompact-thrashing', text: THRASHING });
      expect(intent.block.srcId).toBe('msg:msg-thrash');
    }
  });

  it('through the translator: an unstreamed message whose block wears the notice', () => {
    const events = translateClaudeFrame(streamThrash()) ?? [];
    const msg = events.find((e) => e.type === 'message');
    if (msg?.type !== 'message') throw new Error('expected a message event');
    expect(msg.unstreamed).toBe(true);
    const intent = msg.derive(DISPLAY_CAPS, {})[0];
    expect(intent.t === 'block' && intent.block.cliNotice?.kind).toBe('autocompact-thrashing');
  });

  it('fail-open: an unrecognised API error is still drawn as the ordinary reply', () => {
    const intents = deriveIntents(streamThrash({ api_error: 'some_future_kind' }));
    expect(intents).toHaveLength(1);
    const intent = intents[0];
    expect(intent.t === 'block' && intent.block.kind).toBe('assistant');
    expect(intent.t === 'block' && intent.block.cliNotice).toBeUndefined();
    expect(intent.t === 'block' && intent.block.text).toBe(THRASHING);
  });
});

describe('the translator (issue 1660)', () => {
  it('a recognised notice becomes one cli-notice event', () => {
    expect(translateClaudeFrame(frame(BEFORE))).toEqual([
      { type: 'cli-notice', notice: { kind: 'history-not-loaded', text: BEFORE } },
    ]);
  });

  it('every other informational line is still dropped', () => {
    expect(
      translateClaudeFrame(frame('Remote managed settings failed to load (timeout) · no remote policy applied'))
    ).toEqual([]);
    expect(translateClaudeFrame({ type: 'system', subtype: 'informational' })).toEqual([]);
  });
});
