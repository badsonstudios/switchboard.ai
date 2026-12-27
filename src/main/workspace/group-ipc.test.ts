// Groups left the app (issue 2257). What is left of their channels reads: the old
// groups, for the order the plain sessions start out in, and the colours a
// project can have. That there is no writer is a rule, so it is a test.
import { describe, it, expect } from 'vitest';
import { registerGroupIpc } from './group-ipc';
import { GROUP_PALETTE } from '../../shared/group-palette';
import { CHANNEL_CAPABILITIES } from '../../shared/ipc/capabilities';
import type { IpcBroker } from '../ipc/broker';

type Handler = (e: unknown, ...args: unknown[]) => unknown;

function harness() {
  const handlers = new Map<string, Handler>();
  const broker = { handle: (c: string, fn: Handler) => handlers.set(c, fn) } as unknown as IpcBroker;
  const groups = [{ id: 'g1', name: 'Docs', color: '#4a90d9' }];
  registerGroupIpc({ listGroups: () => groups }, broker);
  return { handlers, groups };
}

describe('group IPC', () => {
  it('answers the old groups and the palette, and nothing else', () => {
    const { handlers, groups } = harness();
    expect([...handlers.keys()].sort()).toEqual(['groups:list', 'groups:palette']);
    expect(handlers.get('groups:list')!({})).toEqual(groups);
    expect(handlers.get('groups:palette')!({})).toEqual([...GROUP_PALETTE]);
  });

  it('no channel of the app writes a group, or how the groups are arranged', () => {
    const writers = Object.keys(CHANNEL_CAPABILITIES).filter(
      (c) => /^(groups|projectGroups):/.test(c) || c === 'projects:setGroup' || c === 'projects:arrange'
    );
    expect(writers.sort()).toEqual(['groups:list', 'groups:palette']);
  });
});
