// Issue 1705: which parts of a sent message's prose become session chips.
import { describe, it, expect } from 'vitest';
import { wrapInjectedContext, type ContextSection } from '../../../shared/injected-context';
import { buildMentionPrompt } from '../../../shared/mention-prompt';
import { mentionBriefs, mentionParts, mentionsAsNames, type MentionBrief } from './mention-chips';

const REF = 'a1b2c3d4';

function sectionFor(name: string, sessionId: string, ref = REF): { text: string; section: ContextSection } {
  const text = wrapInjectedContext({ body: `brief on ${name}`, name, sessionId, ref });
  return { text, section: { ref, name, start: 0, end: text.length } };
}

const TRADING: MentionBrief = { ref: REF, name: 'TradingApp', liveId: 'live-a' };

describe('mentionBriefs', () => {
  it('reads the live id off the opening marker of each verified range', () => {
    const { text, section } = sectionFor('TradingApp', 'live-a');
    expect(mentionBriefs(`${text}\n\nhi`, [section])).toEqual([TRADING]);
  });

  it('several briefs, each with its own id, in order', () => {
    const a = sectionFor('TradingApp', 'live-a', 'aaaaaaaa');
    const b = sectionFor('BrainHarbor', 'live-d', 'bbbbbbbb');
    const full = `${a.text}\n\n${b.text}\n\nprose`;
    const sections = [
      { ...a.section },
      { ...b.section, start: a.text.length + 2, end: a.text.length + 2 + b.text.length },
    ];
    expect(mentionBriefs(full, sections)).toEqual([
      { ref: 'aaaaaaaa', name: 'TradingApp', liveId: 'live-a' },
      { ref: 'bbbbbbbb', name: 'BrainHarbor', liveId: 'live-d' },
    ]);
  });

  it('no ranges, no briefs — whatever the text says', () => {
    const { text } = sectionFor('TradingApp', 'live-a');
    expect(mentionBriefs(text, undefined)).toEqual([]);
    expect(mentionBriefs(text, [])).toEqual([]);
  });

  it('a range whose start is not a readable marker keeps the brief, without an id', () => {
    expect(mentionBriefs('something else', [{ ref: REF, name: 'TradingApp', start: 0, end: 14 }])).toEqual([
      { ref: REF, name: 'TradingApp' },
    ]);
  });
});

describe('mentionParts', () => {
  it('turns the rewritten mention into a mention part, keeping every other word', () => {
    const prose = `take "TradingApp" (session)'s fix and apply it here`;
    expect(mentionParts(prose, [TRADING])).toEqual([
      { kind: 'text', text: 'take ', at: 0 },
      { kind: 'mention', sent: '"TradingApp" (session)', name: 'TradingApp', brief: TRADING, at: 5 },
      { kind: 'text', text: "'s fix and apply it here", at: 27 },
    ]);
  });

  it('keeps the spelling the user typed, matched case-insensitively', () => {
    const parts = mentionParts('ask "tradingapp" (session)', [TRADING]);
    expect(parts?.[1]).toMatchObject({ kind: 'mention', name: 'tradingapp', brief: TRADING });
  });

  it('FORGERY: with no verified brief there is nothing to chip, typed label or not', () => {
    expect(mentionParts('take "TradingApp" (session) now', [])).toBeNull();
  });

  it('FORGERY: a label naming a session with no brief on THIS message stays text', () => {
    const prose = 'compare "TradingApp" (session) with "BrainHarbor" (session)';
    const parts = mentionParts(prose, [TRADING]);
    expect(parts?.filter((p) => p.kind === 'mention').map((p) => (p.kind === 'mention' ? p.name : ''))).toEqual([
      'TradingApp',
    ]);
    // nothing lost: the parts are the prose, in order
    expect(parts?.map((p) => (p.kind === 'text' ? p.text : p.sent)).join('')).toBe(prose);
  });

  it('an @-mention left as typed (own session, unknown name) is not a chip', () => {
    expect(mentionParts('as @Beta said, ping @nobody', [TRADING])).toBeNull();
  });

  it('a label split over two lines, or with a quote inside, is not one', () => {
    expect(mentionParts('"Trading\nApp" (session)', [{ ...TRADING, name: 'Trading App' }])).toBeNull();
    expect(mentionParts('"say "hi"" (session)', [{ ...TRADING, name: "say 'hi'" }])).toBeNull();
  });

  it('a mention by session ID (how one of two same-named sessions is named) is a chip showing the name', () => {
    const parts = mentionParts('ask "live-a" (session) about it', [TRADING]);
    expect(parts?.[1]).toMatchObject({ kind: 'mention', name: 'TradingApp', sent: '"live-a" (session)', brief: TRADING });
    // …but only an id a verified brief carries
    expect(mentionParts('ask "live-zz" (session) about it', [TRADING])).toBeNull();
  });

  it('every mention of the session, not just the first', () => {
    const parts = mentionParts('"TradingApp" (session) and again "TradingApp" (session)', [TRADING]);
    expect(parts?.filter((p) => p.kind === 'mention')).toHaveLength(2);
  });

  it('matches what the composer actually sends (buildMentionPrompt end to end)', () => {
    const answers = new Map([['TradingApp', { kind: 'resolved' as const, block: 'B', key: 'live-a', name: 'TradingApp' }]]);
    const r = buildMentionPrompt(
      'take @TradingApp now',
      [{ typed: 'TradingApp', name: 'TradingApp', start: 5, end: 16 }],
      answers,
      () => REF
    );
    expect(r.ok).toBe(true);
    const prompt = r.ok ? r.prompt : '';
    const end = prompt.indexOf(`[End of context ${REF}`);
    const close = prompt.indexOf('\n', end);
    const section: ContextSection = { ref: REF, name: 'TradingApp', start: 0, end: close };
    const briefs = mentionBriefs(prompt, [section]);
    expect(briefs).toEqual([TRADING]);
    const prose = prompt.slice(close).trim();
    expect(mentionsAsNames(prose, briefs)).toBe('take TradingApp now');
  });
});

describe('mentionsAsNames', () => {
  it('reads each chip as its bare name for text-only places, and leaves a message without briefs alone', () => {
    expect(mentionsAsNames(`take "TradingApp" (session)'s fix`, [TRADING])).toBe("take TradingApp's fix");
    expect(mentionsAsNames(`take "TradingApp" (session)'s fix`, [])).toBe(`take "TradingApp" (session)'s fix`);
  });
});
