// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { sessionStore } from '../store/session-store';
import { clearDraft, saveDraft } from './composer-draft';
import { unsentOnCard } from './unsent-on-card';

afterEach(() => {
  clearDraft('w');
  sessionStore.setSessions([]);
});

it('what the user wrote and the session has not read counts, a PM\'s message does not (issue 2377)', () => {
  expect(unsentOnCard('w')).toBe(false);
  sessionStore.setSessions([
    { id: 'w', title: 'w', unread: { count: 1 } },
    { id: 'v', title: 'v', unread: { count: 2, yours: true } },
  ]);
  expect([unsentOnCard('w'), unsentOnCard('v')]).toEqual([false, true]);
  saveDraft('w', 'half written');
  expect(unsentOnCard('w')).toBe(true);
});
