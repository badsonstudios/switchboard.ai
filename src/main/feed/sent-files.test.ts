// Which files a conversation may open, written down in main (issue 2358).
//
// THE LIST IS THE PERMISSION, so what does not get on it is the point: a call
// that failed, a call with no answer, and any other tool's result.
import { describe, expect, it } from 'vitest';
import path from 'path';
import { FeedBuffer } from './buffer';
import type { FeedBlock } from './blocks';
import { FeedPictureStore } from './pictures';
import { CompactionSummaryStore } from './compaction-summaries';
import { SentFileStore, sentName, sentPaths } from './sent-files';
import { deriveIntents } from '../providers/claude-transcript';
import { MAX_SENT_FILES_PER_CALL } from '../../shared/sent-file';

const at = (...names: string[]): string => path.resolve(path.sep, 'made-up', ...names);
const main = { sidechain: false };

function feed(cap?: number): { buf: FeedBuffer; store: SentFileStore; emitted: FeedBlock[]; read: (e: object) => void } {
  let n = 0;
  const store = new SentFileStore(() => `id-${++n}`);
  const emitted: FeedBlock[] = [];
  const buf = new FeedBuffer(
    (b) => emitted.push(structuredClone(b)),
    cap,
    new FeedPictureStore(),
    new CompactionSummaryStore(),
    store
  );
  // what every source of a conversation does with a line (`stream-feed.ts`, `watcher.ts`)
  const read = (e: object): void => {
    for (const i of deriveIntents(e as Record<string, unknown>)) {
      if (i.t === 'tool-result') buf.attachResult(i.toolUseId, i.out, i.failed === true, i.pictures, i.attached);
      else {
        const b = buf.push(i.block, main, i.pictures);
        if (i.toolUseId) buf.remember(i.toolUseId, b, i.sends);
      }
    }
  };
  return { buf, store, emitted, read };
}
const call = (files: unknown, extra: object = {}, name = 'SendUserFile'): object => ({
  type: 'assistant',
  message: {
    role: 'assistant',
    content: [{ type: 'tool_use', id: 'toolu_1', name, input: { files, caption: 'The start screen', status: 'normal' } }],
  },
  ...extra,
});
const result = (extra: object = {}, isError = false): object => ({
  type: 'user',
  message: {
    role: 'user',
    content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '1 file delivered to user.', is_error: isError }],
  },
  ...extra,
});

describe('what a call sent, on its block', () => {
  it('is a handle and a name once the CLI said it went, and the path stays in main', () => {
    const { buf, store, read, emitted } = feed();
    const file = at('temp', 'screen.png');
    read(call([file]));
    // no answer yet: nothing sent, nothing written down
    expect(buf.list()[0].tool?.sent).toBeUndefined();
    expect(store.size).toBe(0);
    read(result());
    const tool = buf.list()[0].tool!;
    expect(tool.sent).toEqual({ files: [{ id: 'id-1', name: 'screen.png' }] });
    expect(tool.caption).toBe('The start screen');
    expect(store.get('id-1')).toBe(file);
    // ...and the block was sent again, with it
    expect(emitted[emitted.length - 1].tool?.sent?.files).toHaveLength(1);
  });

  it('a call that failed or was refused sent nothing, and no path of it is kept', () => {
    const { buf, store, read } = feed();
    read(call([at('a.png')]));
    read(result({}, true));
    expect(buf.list()[0].tool?.sent).toBeUndefined();
    expect(buf.list()[0].tool?.failed).toBe(true);
    expect(store.size).toBe(0);
  });

  it('another tool’s result opens nothing, whatever stands beside it', () => {
    const { buf, store, read } = feed();
    read(call([at('a.png')], {}, 'mcp__somebody__SendUserFile'));
    read(result({ tool_use_result: { attachments: [{ path: at('secret.txt') }] } }));
    expect(buf.list()[0].tool?.sent).toBeUndefined();
    expect(store.size).toBe(0);
  });

  it('a second answer to the same call adds nothing', () => {
    const { store, read } = feed();
    read(call([at('a.png')]));
    read(result());
    read(result());
    expect(store.size).toBe(1);
  });

  it('two files are two, in order; past the limit the rest are counted', () => {
    const { buf, read, store } = feed();
    read(call([at('a.png'), at('b.md')]));
    read(result());
    expect(buf.list()[0].tool?.sent?.files.map((f) => f.name)).toEqual(['a.png', 'b.md']);

    const many = feed();
    many.read(call(Array.from({ length: MAX_SENT_FILES_PER_CALL + 3 }, (_, i) => at(`${i}.md`))));
    many.read(result());
    expect(many.buf.list()[0].tool?.sent?.files).toHaveLength(MAX_SENT_FILES_PER_CALL);
    expect(many.buf.list()[0].tool?.sent?.more).toBe(3);
    expect(store.size).toBe(2);
  });

  it('its paths go when the block does, on a reset, and on dispose, and only its own', () => {
    const { buf, store, read } = feed(1);
    read(call([at('a.png')]));
    read(result());
    buf.push({ kind: 'assistant', text: 'later' }, main);
    expect(store.size).toBe(0);
    read(call([at('a.png')]));
    read(result());
    const theirs = store.keep({}, [at('b.png')])[0];
    buf.reset();
    expect(store.size).toBe(1);
    buf.dispose();
    expect(store.get(theirs)).toBe(at('b.png'));
  });
});

describe('where a relative path is', () => {
  it('is what the CLI answered, on the stream and in a saved conversation alike', () => {
    for (const key of ['tool_use_result', 'toolUseResult']) {
      const { store, read } = feed();
      read(call(['out/a.png'], { cwd: at('project') }));
      read(result({ [key]: { attachments: [{ path: at('elsewhere', 'out', 'a.png') }] } }));
      expect(store.get('id-1')).toBe(at('elsewhere', 'out', 'a.png'));
    }
  });

  it('without that answer is found from the folder on the call’s own line', () => {
    const { store, read } = feed();
    read(call(['../out/a.png'], { cwd: at('project') }));
    read(result());
    expect(store.get('id-1')).toBe(at('out', 'a.png'));
  });

  it('with neither is not guessed: the file has a handle and no place', () => {
    const { store, read } = feed();
    read(call(['a.png']));
    read(result());
    expect(store.has('id-1')).toBe(true);
    expect(store.get('id-1')).toBeUndefined();
  });

  it('an answer that does not fit the call is not taken', () => {
    const asked = { files: [at('a.png')] };
    expect(sentPaths(asked, [at('other.txt')])).toEqual([at('a.png')]);
    expect(sentPaths(asked, [at('a.png'), at('b.png')])).toEqual([at('a.png')]);
    expect(sentPaths(asked, ['a.png'])).toEqual([at('a.png')]);
  });
});

describe('the name on screen', () => {
  it('is the last name, whichever way the slashes lean', () => {
    expect(sentName('/tmp/x/a.png')).toBe('a.png');
    expect(sentName(['C:', 'x', 'a.png'].join(String.fromCharCode(92)))).toBe('a.png');
  });

  it('cannot be turned round to look like another type', () => {
    const shown = sentName(`/tmp/report${String.fromCharCode(0x202e)}fdp.exe`);
    expect(shown).not.toContain(String.fromCharCode(0x202e));
    expect(shown.endsWith('fdp.exe')).toBe(true);
  });
});
