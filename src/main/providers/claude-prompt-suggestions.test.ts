// Claude Code's suggested next prompt (#1635): the requests, the frame and the
// user's own switch. Frames are the shapes measured against PATH CLI 2.1.337
// (`spike/probes/1635/captures/on.json`).
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  PROMPT_SUGGESTION_MAX,
  promptSuggestionsInitRequest,
  promptSuggestionsPausedRequest,
  readPromptSuggestion,
  userTurnedSuggestionsOff,
} from './claude-prompt-suggestions';
import { translateClaudeFrame } from './claude-events';
import { createClaudeControls } from './claude-controls';

/** A frame exactly as the probe captured it. */
const MEASURED = {
  type: 'prompt_suggestion',
  suggestion: 'yes',
  uuid: '96e57068-cce3-4728-a503-b8a45162184c',
  session_id: 'af870876-4b69-493d-87a7-9ceae825d212',
  written_at: '2026-12-11T00:04:49.261Z',
};

describe('the requests', () => {
  it('initialize carries promptSuggestions: true and nothing else', () => {
    expect(promptSuggestionsInitRequest('sb-1')).toEqual({
      type: 'control_request',
      request_id: 'sb-1',
      request: { subtype: 'initialize', promptSuggestions: true },
    });
  });

  it('the pause takes a strict boolean, as the CLI does', () => {
    expect(promptSuggestionsPausedRequest('sb-2', true)).toEqual({
      type: 'control_request',
      request_id: 'sb-2',
      request: { subtype: 'set_prompt_suggestions_paused', paused: true },
    });
    expect(promptSuggestionsPausedRequest('sb-3', false)?.request).toEqual({
      subtype: 'set_prompt_suggestions_paused',
      paused: false,
    });
    // measured: the CLI refuses "yes" — so nothing is written at all
    for (const bad of ['yes', 1, 0, null, undefined, {}]) {
      expect(promptSuggestionsPausedRequest('sb-4', bad)).toBeNull();
    }
  });
});

describe('the frame', () => {
  it('reads the suggestion off the measured frame', () => {
    expect(readPromptSuggestion(MEASURED)).toBe('yes');
  });

  it('trims, and gives nothing for a blank or a non-string', () => {
    expect(readPromptSuggestion({ ...MEASURED, suggestion: '  run the tests \n' })).toBe('run the tests');
    expect(readPromptSuggestion({ ...MEASURED, suggestion: '   ' })).toBeNull();
    expect(readPromptSuggestion({ ...MEASURED, suggestion: 42 })).toBeNull();
    expect(readPromptSuggestion({ type: 'prompt_suggestion' })).toBeNull();
  });

  it('is only ever read off its own frame type', () => {
    expect(readPromptSuggestion({ type: 'result', suggestion: 'yes' })).toBeNull();
  });

  it('clips an absurd one', () => {
    const long = 'a'.repeat(PROMPT_SUGGESTION_MAX + 50);
    expect(readPromptSuggestion({ ...MEASURED, suggestion: long })?.length).toBe(PROMPT_SUGGESTION_MAX);
  });

  it('becomes a neutral prompt-suggestion event, and moves no status', () => {
    expect(translateClaudeFrame(MEASURED)).toEqual([{ type: 'prompt-suggestion', text: 'yes' }]);
    expect(translateClaudeFrame({ ...MEASURED, suggestion: '' })).toEqual([]);
  });
});

describe("the user's own switch (~/.claude/settings.json)", () => {
  const dirs: string[] = [];
  const settingsWith = (body: string): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb1635-'));
    dirs.push(dir);
    const file = path.join(dir, 'settings.json');
    fs.writeFileSync(file, body);
    return file;
  };
  afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });

  it('only a literal false is off', () => {
    expect(userTurnedSuggestionsOff(settingsWith('{"promptSuggestionEnabled": false}'))).toBe(true);
    expect(userTurnedSuggestionsOff(settingsWith('{"promptSuggestionEnabled": true}'))).toBe(false);
    expect(userTurnedSuggestionsOff(settingsWith('{"promptSuggestionEnabled": "false"}'))).toBe(false);
    expect(userTurnedSuggestionsOff(settingsWith('{}'))).toBe(false);
  });

  it('a missing or broken file is not off (the CLI reads it too, and decides)', () => {
    expect(userTurnedSuggestionsOff(path.join(os.tmpdir(), 'sb1635-no-such', 'settings.json'))).toBe(false);
    expect(userTurnedSuggestionsOff(settingsWith('{ not json'))).toBe(false);
    expect(userTurnedSuggestionsOff(settingsWith('[false]'))).toBe(false);
  });
});

describe("Claude's promptSuggestions control", () => {
  const session = () => {
    const sent: unknown[] = [];
    return { sent, session: { id: 's1', send: (f: unknown) => (sent.push(f), true) } };
  };

  it('knows a prompt it sent by its id, and one typed on the phone by not knowing it (issue 2147)', () => {
    const { sent, session: s } = session();
    const controls = createClaudeControls(s, () => false);
    controls.prompt?.('hello', []);
    expect(controls.isOwnPrompt?.((sent[0] as { uuid: string }).uuid)).toBe(true);
    expect(controls.isOwnPrompt?.('another-id')).toBe(false);
    // one the host gave (issue 2145) is the message's own, and is ours too
    controls.prompt?.('/finish 12', [], 'given');
    expect(sent[1]).toMatchObject({ uuid: 'given' });
    expect(controls.isOwnPrompt?.('given')).toBe(true);
  });

  it('enable writes initialize with the option, and says it did', () => {
    const { sent, session: s } = session();
    const controls = createClaudeControls(s, () => false);
    expect(controls.promptSuggestions?.enable()).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      type: 'control_request',
      request: { subtype: 'initialize', promptSuggestions: true },
    });
  });

  it("enable asks nothing when the user's settings switched them off", () => {
    const { sent, session: s } = session();
    const controls = createClaudeControls(s, () => true);
    expect(controls.promptSuggestions?.enable()).toBe(false);
    expect(sent).toEqual([]);
  });

  it('enable reports a write that failed', () => {
    const controls = createClaudeControls({ id: 's1', send: () => false }, () => false);
    expect(controls.promptSuggestions?.enable()).toBe(false);
  });

  it('pause sends the verb and resolves on the reply; a non-boolean never reaches the wire', async () => {
    const { sent, session: s } = session();
    const controls = createClaudeControls(s, () => false);
    const verdict = controls.promptSuggestions!.pause(true);
    const req = sent[0] as { request_id: string; request: Record<string, unknown> };
    expect(req.request).toEqual({ subtype: 'set_prompt_suggestions_paused', paused: true });
    controls.receive?.({ type: 'control_response', response: { subtype: 'success', request_id: req.request_id } });
    expect(await verdict).toMatchObject({ ok: true });
    expect(await controls.promptSuggestions!.pause('yes' as unknown as boolean)).toMatchObject({
      ok: false,
      reason: 'invalid',
    });
    expect(sent).toHaveLength(1);
  });
});
