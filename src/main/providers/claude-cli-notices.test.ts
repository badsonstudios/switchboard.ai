// Issue 1660: the notices Claude Code sends about the conversation itself,
// recognised off its `system` / `informational` line. The shapes are the PATH
// CLI 2.1.337's, read off the binary (`spike/findings/1660-save-and-resume-notices.md`).
import { describe, it, expect } from 'vitest';
import { cliNoticeOf } from './claude-cli-notices';
import { translateClaudeFrame } from './claude-events';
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
