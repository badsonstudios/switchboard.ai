// The "Fast mode" badge's rule and tooltip (issue 1793).
import { beforeAll, describe, expect, it } from 'vitest';
import i18next from 'i18next';
import { initI18nForTests } from '../i18n/test-i18n';
import { fastModeBadgeTooltip, fastModeOn } from './fast-mode';

beforeAll(async () => {
  await initI18nForTests();
});

describe('fastModeOn (issue 1793)', () => {
  it('is on for the CLI`s two "on" words, `on` and `cooldown`', () => {
    expect(fastModeOn('on')).toBe(true);
    expect(fastModeOn('cooldown')).toBe(true);
    expect(fastModeOn(' on ')).toBe(true);
  });

  it('is off for `off`, nothing said, and any word it does not know', () => {
    for (const v of ['off', '', '  ', 'ON', 'fast', undefined, null, true, 1]) expect(fastModeOn(v)).toBe(false);
  });
});

describe('fastModeBadgeTooltip (issue 1793)', () => {
  const t = i18next.t.bind(i18next);

  it('says it is on for this session and draws from usage credits on a subscription', () => {
    const tip = fastModeBadgeTooltip(t, 'on');
    expect(tip).toContain('fast mode is on for this session');
    expect(tip).toContain('On a Claude subscription, fast mode draws from your usage credits');
    expect(tip).toContain('/fast');
    expect(tip).not.toContain('paused');
  });

  it('adds the pause for `cooldown`', () => {
    const tip = fastModeBadgeTooltip(t, 'cooldown');
    expect(tip).toContain('fast mode is on for this session');
    expect(tip).toContain('paused for the moment after a rate limit');
  });
});
