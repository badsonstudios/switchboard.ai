// The rule that keeps our window on our own page.
import { expect, it } from 'vitest';
import { isSameOrigin } from './same-origin';

const OURS = 'http://127.0.0.1:53411';

it.each([
  [`${OURS}/index.html`, true],
  [`${OURS}/popout.html?x=1#y`, true],
  [`${OURS}@evil.example/`, false],
  [`${OURS}1/`, false],
  ['https://127.0.0.1:53411/', false],
  ['file:///c:/x.html', false],
  ['not a url', false],
])('%s: %s', (url, ours) => expect(isSameOrigin(url, OURS)).toBe(ours));

it('with no page of our own, nothing is', () => expect(isSameOrigin(OURS, null)).toBe(false));
