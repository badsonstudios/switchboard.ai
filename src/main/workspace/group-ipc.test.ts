// Groups left the app (issue 2257). What is left of their channels reads: who was
// in which before the upgrade, for the order the plain sessions start out in, and
// the colours a project can have. That there is no writer is a rule, so it is a test.
import { describe, it, expect } from 'vitest';
import { registerGroupIpc } from './group-ipc';
import { GROUP_PALETTE } from '../../shared/group-palette';
import { CHANNEL_CAPABILITIES } from '../../shared/ipc/capabilities';
import type { OrderFrom } from '../../shared/upgrade';
import type { IpcBroker } from '../ipc/broker';

type Handler = (e: unknown, ...args: unknown[]) => unknown;

function harness(from: OrderFrom | undefined) {
  const handlers = new Map<string, Handler>();
  const broker = { handle: (c: string, fn: Handler) => handlers.set(c, fn) } as unknown as IpcBroker;
  registerGroupIpc({ orderFrom: () => from }, broker);
  return handlers;
}

describe('group IPC', () => {
  it('answers what the first order is made from, and the palette, and nothing else', () => {
    const from: OrderFrom = { groups: ['g1'], groupOf: { a: 'g1' }, starters: {}, pms: [], projects: [], cards: ['a'] };
    const handlers = harness(from);
    expect([...handlers.keys()].sort()).toEqual(['groups:orderFrom', 'groups:palette']);
    expect(handlers.get('groups:orderFrom')!({})).toEqual({ from });
    expect(handlers.get('groups:palette')!({})).toEqual([...GROUP_PALETTE]);
  });

  it('says so when there is nothing to go by, which is not the same as no answer', () => {
    expect(harness(undefined).get('groups:orderFrom')!({})).toEqual({ from: null });
  });

  it('no channel of the app writes a group, or how the groups are arranged', () => {
    const writers = Object.keys(CHANNEL_CAPABILITIES).filter(
      (c) => /^(groups|projectGroups):/.test(c) || c === 'projects:setGroup' || c === 'projects:arrange'
    );
    expect(writers.sort()).toEqual(['groups:orderFrom', 'groups:palette']);
  });
});
