// #1618 — the automatic idle note's rules: what counts as activity, the once-
// per-stretch rule and its reset, and what the side call is given and may say.
import { describe, it, expect } from 'vitest';
import type { CardStatus } from '../../shared/sessions';
import type { FeedBlock } from '../feed/blocks';
import { LABEL_PROMPT_OPENING } from './ai-label';
import {
  buildIdleNoteExcerpt,
  buildIdleNotePrompt,
  cleanIdleNote,
  IDLE_NOTE_EXCERPT_CHARS,
  IDLE_NOTE_TURNS,
  isBusy,
  shouldWriteIdleNote,
  statusChangeIsActivity,
  type IdleNoteInput,
} from './idle-note';

const HOUR = 60 * 60_000;
const T0 = Date.parse('2026-12-12T09:00:00.000Z');

function input(over: Partial<IdleNoteInput> = {}): IdleNoteInput {
  return {
    settings: { on: true, minutes: 60 },
    now: T0 + HOUR,
    lastActivityAt: T0,
    status: 'done',
    hasNote: false,
    hasWaitingNote: false,
    spentStretch: undefined,
    inFlight: false,
    ...over,
  };
}

describe('what counts as activity', () => {
  it('a session doing something, or waiting on the user, is never idle', () => {
    for (const s of ['starting', 'working', 'needs-input', 'needs-permission'] as CardStatus[]) {
      expect(isBusy(s)).toBe(true);
      expect(shouldWriteIdleNote(input({ status: s }))).toEqual({ run: false, reason: 'busy', spend: false });
    }
    for (const s of ['idle', 'done', 'crashed', 'suspended', 'ended'] as CardStatus[]) expect(isBusy(s)).toBe(false);
  });

  it('going busy is activity, and so is coming back from busy (the last output landed)', () => {
    expect(statusChangeIsActivity('done', 'working')).toBe(true); // a prompt started a turn
    expect(statusChangeIsActivity('working', 'needs-permission')).toBe(true); // an approval arrived
    expect(statusChangeIsActivity('working', 'done')).toBe(true); // the turn's output ended
  });

  it('a session starting up is not activity: cards resume on their own at launch', () => {
    expect(statusChangeIsActivity(undefined, 'starting')).toBe(false);
    expect(statusChangeIsActivity('starting', 'idle')).toBe(false);
    expect(statusChangeIsActivity('suspended', 'starting')).toBe(false);
  });

  it('a change between two restful states is not activity', () => {
    expect(statusChangeIsActivity('idle', 'done')).toBe(false);
    expect(statusChangeIsActivity('done', 'crashed')).toBe(false);
    expect(statusChangeIsActivity(undefined, 'idle')).toBe(false);
  });
});

describe('when a note is written', () => {
  it('runs once the card has been idle for the threshold, and not a minute before', () => {
    expect(shouldWriteIdleNote(input())).toEqual({ run: true });
    expect(shouldWriteIdleNote(input({ now: T0 + HOUR - 60_000 }))).toEqual({
      run: false,
      reason: 'not-yet',
      spend: false,
    });
  });

  it('follows the minutes setting', () => {
    expect(shouldWriteIdleNote(input({ settings: { on: true, minutes: 30 }, now: T0 + HOUR / 2 }))).toEqual({
      run: true,
    });
  });

  it('does nothing while switched off', () => {
    expect(shouldWriteIdleNote(input({ settings: { on: false, minutes: 60 } }))).toEqual({
      run: false,
      reason: 'off',
      spend: false,
    });
  });

  it('does nothing for a card that has never been used', () => {
    expect(shouldWriteIdleNote(input({ lastActivityAt: undefined }))).toMatchObject({ run: false, reason: 'no-activity' });
  });

  it('only when empty: a note or a waiting note means no, and spends the stretch', () => {
    expect(shouldWriteIdleNote(input({ hasNote: true }))).toEqual({ run: false, reason: 'has-note', spend: true });
    expect(shouldWriteIdleNote(input({ hasWaitingNote: true }))).toEqual({
      run: false,
      reason: 'has-waiting-note',
      spend: true,
    });
  });

  it('one side call at a time: a card that must wait keeps its stretch', () => {
    expect(shouldWriteIdleNote(input({ inFlight: true }))).toEqual({ run: false, reason: 'in-flight', spend: false });
  });

  it('busy wins over a note check, so a working card never spends its stretch', () => {
    expect(shouldWriteIdleNote(input({ status: 'working', hasNote: true }))).toMatchObject({ spend: false });
  });
});

describe('once per idle stretch, and the reset', () => {
  it('a stretch already spent is not looked at again, even with the note gone', () => {
    // the note was written (or one was there) for the stretch that began at T0
    const spent = input({ spentStretch: T0, now: T0 + 5 * HOUR });
    expect(shouldWriteIdleNote(spent)).toEqual({ run: false, reason: 'spent', spend: false });
  });

  it('any new activity starts a new stretch, which gets its own look an hour later', () => {
    const later = T0 + 3 * HOUR; // the user came back and used it
    expect(shouldWriteIdleNote(input({ spentStretch: T0, lastActivityAt: later, now: later + 59 * 60_000 }))).toMatchObject(
      { run: false, reason: 'not-yet' }
    );
    expect(shouldWriteIdleNote(input({ spentStretch: T0, lastActivityAt: later, now: later + HOUR }))).toEqual({
      run: true,
    });
  });
});

function block(kind: FeedBlock['kind'], text: string, extra: Partial<FeedBlock> = {}): FeedBlock {
  return { seq: 0, kind, text, ...extra } as FeedBlock;
}

describe('what the side call is given', () => {
  it('the last prompts and replies only, oldest first, under the AI name', () => {
    const blocks = [
      block('user', 'add the login page'),
      block('thinking', 'hmm'),
      block('tool', '', { tool: { name: 'Edit', summary: 'login.tsx' } } as Partial<FeedBlock>),
      block('assistant', 'Done. Want tests?'),
      block('assistant', 'a subagent line', { sidechain: true }),
    ];
    expect(buildIdleNoteExcerpt(blocks, 'Claude')).toBe('User: add the login page\n\nClaude: Done. Want tests?');
  });

  it('is empty without at least one prompt and one reply: nothing to sum up', () => {
    expect(buildIdleNoteExcerpt([block('user', 'hello')], 'Claude')).toBe('');
    expect(buildIdleNoteExcerpt([block('assistant', 'hi')], 'Claude')).toBe('');
    expect(buildIdleNoteExcerpt([], 'Claude')).toBe('');
  });

  it('is capped: at most the newest turns, and a bounded size', () => {
    const many: FeedBlock[] = [];
    for (let i = 0; i < 40; i++) many.push(block(i % 2 ? 'assistant' : 'user', `${'x'.repeat(3000)} turn ${i}.`));
    const out = buildIdleNoteExcerpt(many, 'Claude');
    expect(out.length).toBeLessThanOrEqual(IDLE_NOTE_EXCERPT_CHARS);
    // a long reply keeps its END, where it says where it got to
    expect(out).toContain('turn 39.');
    expect(out).not.toContain(`turn ${39 - IDLE_NOTE_TURNS}.`);
  });

  it('the prompt opens with the sentence History hides (issue 1088), excerpt first', () => {
    const p = buildIdleNotePrompt('User: hi');
    expect(p.startsWith(LABEL_PROMPT_OPENING)).toBe(true);
    expect(p.indexOf('User: hi')).toBeLessThan(p.indexOf('where it was left off'));
    // never phrased as an injection, which gets refused
    expect(p).not.toMatch(/ignore/i);
  });
});

describe('what the side call may say (untrusted output)', () => {
  it('one plain line', () => {
    expect(cleanIdleNote('Login page built; waiting on you to say whether to add tests.\nExtra.')).toBe(
      'Login page built; waiting on you to say whether to add tests.'
    );
  });

  it('capped at 200 characters', () => {
    expect(cleanIdleNote('a'.repeat(500))!.length).toBe(200);
  });

  it('refuses markup and tool-call shapes, and empty answers', () => {
    expect(cleanIdleNote('<function_calls>x</function_calls>')).toBeNull();
    expect(cleanIdleNote('# Heading')).toBeNull();
    expect(cleanIdleNote('   \n  ')).toBeNull();
    expect(cleanIdleNote(undefined)).toBeNull();
  });

  it('strips characters that reorder or hide text', () => {
    const rlo = String.fromCodePoint(0x202e);
    const zw = String.fromCodePoint(0x200b);
    expect(cleanIdleNote(`ab${rlo}cd${zw}ef`)).toBe('ab cd ef');
  });
});
