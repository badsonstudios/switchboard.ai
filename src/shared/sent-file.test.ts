// What a `SendUserFile` call says, read (issue 2358).
import { describe, expect, it } from 'vitest';
import {
  attachmentPathsOf,
  isSentPictureUrl,
  sendCallOf,
  sentCaptionOf,
  sentPictureHandle,
  sentPictureUrl,
} from './sent-file';

const ID = '11111111-2222-4333-8444-555555555555';

describe('the files a call names', () => {
  it('reads a list, and the bare string the tool also takes', () => {
    expect(sendCallOf('SendUserFile', { files: ['a.png', 'b.md'] })).toEqual({ files: ['a.png', 'b.md'] });
    expect(sendCallOf('SendUserFile', { files: 'a.png' }, '/work')).toEqual({ files: ['a.png'], cwd: '/work' });
  });

  it('is nothing for another tool, whatever its input is called', () => {
    expect(sendCallOf('Read', { files: ['a.png'] })).toBeUndefined();
    expect(sendCallOf('mcp__x__SendUserFile', { files: ['a.png'] })).toBeUndefined();
  });

  it('drops what is not a path, and is nothing when no path is left', () => {
    const ref = `ref_${'a'.repeat(26)}`;
    expect(sendCallOf('SendUserFile', { files: [7, null, '', ref, 'a.png'] })).toEqual({ files: ['a.png'] });
    for (const files of [[ref], [], {}, null, undefined, 7]) {
      expect(sendCallOf('SendUserFile', { files })).toBeUndefined();
    }
  });

  it('reads a caption, and an empty or odd one is none', () => {
    expect(sentCaptionOf({ caption: ' The start screen ' })).toBe('The start screen');
    expect(sentCaptionOf({ caption: '  ' })).toBeUndefined();
    expect(sentCaptionOf({ caption: { a: 1 } })).toBeUndefined();
    expect(sentCaptionOf({ caption: 'x'.repeat(9000) })!.length).toBeLessThanOrEqual(2001);
  });
});

describe('where the CLI says they are', () => {
  it('reads the stream’s spelling and the saved conversation’s', () => {
    const beside = { attachments: [{ path: '/tmp/a.png', size: 1 }] };
    expect(attachmentPathsOf({ tool_use_result: beside })).toEqual(['/tmp/a.png']);
    expect(attachmentPathsOf({ toolUseResult: beside })).toEqual(['/tmp/a.png']);
  });

  it('is nothing for any other shape, and never throws', () => {
    for (const odd of ['text', null, 7, {}, { attachments: 'x' }, { attachments: [null, { path: 7 }] }]) {
      expect(attachmentPathsOf({ tool_use_result: odd })).toBeUndefined();
    }
  });
});

describe('the address of a sent picture', () => {
  it('carries a handle and nothing else', () => {
    expect(sentPictureHandle(sentPictureUrl(ID))).toBe(ID);
    expect(sentPictureHandle(sentPictureUrl('C:/secret.png'))).toBeNull();
    expect(sentPictureHandle(`sb-doc-image://feed/?id=${ID}`)).toBeNull();
    expect(isSentPictureUrl(`https://sent/?id=${ID}`)).toBe(false);
    expect(isSentPictureUrl(7)).toBe(false);
  });
});
