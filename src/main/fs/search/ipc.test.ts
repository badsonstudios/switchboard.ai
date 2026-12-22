// Whose search it is, and when it ends without being asked to (issue 2094). The
// program is a puppet: the real one is in `file-search.test.ts`.
import { EventEmitter } from 'events';
import { PassThrough } from 'stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IpcBroker } from '../../ipc/broker';
import type { Logger } from '../../log/logger';
import { tempDir } from '../../../test-temp-dirs';
import { ReadScope } from '../read-scope';
import { registerFileSearchIpc } from './ipc';

const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as Logger;
type Handler = (e: unknown, ...args: unknown[]) => unknown;

class Puppet extends EventEmitter {
  pid = 1;
  stdout = new PassThrough();
  stderr = new PassThrough();
  kill = vi.fn(() => true);
}
class Page extends EventEmitter {
  constructor(readonly id: number) {
    super();
  }
}

let handlers: Map<string, Handler>;
let children: Puppet[];
let send: ReturnType<typeof vi.fn>;
let win: { isDestroyed: () => boolean; webContents: Page } | null;
let page: Page;
let root: string;

beforeEach(() => {
  handlers = new Map();
  children = [];
  send = vi.fn();
  page = new Page(7);
  win = { isDestroyed: () => false, webContents: page };
  root = tempDir('search-ipc');
  registerFileSearchIpc({
    broker: { handle: (c: string, h: Handler) => handlers.set(c, h), send } as unknown as IpcBroker,
    getWindow: () => win as never,
    scope: new ReadScope({ sessionFolders: () => [root], log }),
    log,
    binary: () => 'rg',
    spawn: () => {
      const child = new Puppet();
      children.push(child);
      return child as never;
    },
  });
});

const ask = async (id: string, from = page): Promise<Puppet> => {
  const before = children.length;
  const req = { id, text: 'x', regex: false, matchCase: false, wholeWord: false, include: '', exclude: '', folders: [root] };
  expect(handlers.get('fs:search')!({ sender: from }, req)).toEqual({ ok: true });
  await vi.waitFor(() => expect(children).toHaveLength(before + 1));
  return children[before];
};

describe('fs:search', () => {
  it.each(['destroyed', 'did-navigate', 'render-process-gone'])('ends when the page is gone: %s', async (event) => {
    const child = await ask('one');
    page.emit(event);
    expect(child.kill).toHaveBeenCalled();
    child.emit('close', null);
    await new Promise((r) => setImmediate(r));
    expect(send).not.toHaveBeenCalled();
  });

  it('listens to a page once, however often it asks', async () => {
    for (const id of ['one', 'two', 'three']) await ask(id);
    for (const event of ['destroyed', 'did-navigate', 'render-process-gone']) expect(page.listenerCount(event)).toBe(1);
    expect(children.map((c) => c.kill.mock.calls.length > 0)).toEqual([true, true, false]);
  });

  it('is cancelled by its name, and only by it', async () => {
    const child = await ask('one');
    // a missing name is no name: it must not mean "whatever is running"
    for (const other of ['two', undefined, 7]) handlers.get('fs:searchCancel')!({ sender: page }, other);
    expect(child.kill).not.toHaveBeenCalled();
    handlers.get('fs:searchCancel')!({ sender: page }, 'one');
    expect(child.kill).toHaveBeenCalled();
  });

  it('answers the page that asked, and nobody once it is another', async () => {
    const child = await ask('one');
    child.emit('close', 1);
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith(win, 'fs:searchResults', expect.objectContaining({ id: 'one' })));
    send.mockClear();
    const next = await ask('two');
    win = { isDestroyed: () => false, webContents: new Page(8) };
    next.emit('close', 1);
    await new Promise((r) => setImmediate(r));
    expect(send).not.toHaveBeenCalled();
  });
});
