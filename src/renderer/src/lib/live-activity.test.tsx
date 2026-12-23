// @vitest-environment jsdom
// What a watched session is doing, off its stream (issue 2144). The claims are
// about COST as much as about words: nothing listens while nobody looks, and a
// frame that changes no word redraws nothing.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeedBlockDto } from './feed';
import { useActivity } from './live-activity';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

type OnBlock = (p: { sessionId: string; block: unknown }) => void;
let host: HTMLDivElement;
let root: Root;
let block: OnBlock | null;
let reset: ((p: { sessionId: string }) => void) | null;
let listens: number;
let held: FeedBlockDto[];
const draws = vi.fn();

const cmd = (seq: number, command: string): FeedBlockDto =>
  ({ seq, kind: 'tool', tool: { name: 'Bash', category: 'shell', summary: command, detail: command } }) as FeedBlockDto;

function Cell(props: { id?: string }) {
  const a = useActivity(props.id);
  draws();
  return <p>{a ? `${a.kind}:${a.what ?? ''}` : 'nothing'}</p>;
}
const show = (id?: string) => act(async () => root.render(<Cell {...(id ? { id } : {})} />));
const push = (b: FeedBlockDto, sessionId = 'live') => act(async () => block?.({ sessionId, block: b }));

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  held = [];
  listens = 0;
  block = null;
  reset = null;
  draws.mockClear();
  (window as unknown as { switchboard: unknown }).switchboard = {
    transcripts: {
      onBlock: (f: OnBlock) => {
        block = f;
        listens++;
        return () => {
          block = null;
          listens--;
        };
      },
      onReset: (f: (p: { sessionId: string }) => void) => {
        reset = f;
        return () => {
          reset = null;
        };
      },
      blocks: async () => held,
    },
  };
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  delete (window as unknown as { switchboard?: unknown }).switchboard;
});

describe('useActivity', () => {
  it('starts from what the session last did, then follows it', async () => {
    held = [{ seq: 0, kind: 'user', text: 'hi' } as FeedBlockDto, cmd(1, 'git status'), cmd(2, 'npm test')];
    await show('live');
    expect(host.textContent).toBe('tests:npm test');
    await push(cmd(4, 'git push'));
    expect(host.textContent).toBe('command:git push');
  });

  it('ignores another session, an older block sent again, and a frame that says the same', async () => {
    await show('live');
    await push(cmd(5, 'npm test'));
    const before = draws.mock.calls.length;
    await push(cmd(9, 'git push'), 'other');
    await push(cmd(4, 'git status'));
    await push(cmd(5, 'npm test'));
    await push(cmd(6, 'npm test'));
    expect(host.textContent).toBe('tests:npm test');
    expect(draws.mock.calls.length).toBe(before);
  });

  it('a new prompt clears what the last turn was doing', async () => {
    held = [cmd(1, 'npm test'), { seq: 2, kind: 'user', text: 'and now?' } as FeedBlockDto];
    await show('live');
    expect(host.textContent).toBe('nothing');
    await push(cmd(3, 'git push'));
    await push({ seq: 4, kind: 'user', text: 'more' } as FeedBlockDto);
    expect(host.textContent).toBe('nothing');
  });

  it('starts over when the conversation does', async () => {
    await show('live');
    await push(cmd(50, 'npm test'));
    await act(async () => reset?.({ sessionId: 'live' }));
    expect(host.textContent).toBe('nothing');
    await push(cmd(1, 'git status'));
    expect(host.textContent).toBe('command:git status');
  });

  it('listens only while somebody looks', async () => {
    await show();
    expect(listens).toBe(0);
    await show('live');
    expect(listens).toBe(1);
    await show();
    expect(listens).toBe(0);
  });

  it('a read that fails leaves it empty, not broken', async () => {
    (window.switchboard as unknown as { transcripts: { blocks: () => Promise<never> } }).transcripts.blocks = () => Promise.reject(new Error('no'));
    await show('live');
    expect(host.textContent).toBe('nothing');
  });
});
