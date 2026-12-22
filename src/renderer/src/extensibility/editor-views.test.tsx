// Which view shows which file (E43 step 2, §5.37; the table was
// `document-kind`'s until then, §5.30).
import { describe, it, expect, vi } from 'vitest';
import { ContributionRegistry } from '../../../shared/extensibility/registry';
import { manifestFor, type RendererContributions } from './contributions';
import { editorViewFor, editorViews } from './editor-views';

/** what `bootstrap` registers at this point, without the rest of the app behind it */
function registry(): ContributionRegistry<RendererContributions> {
  const r = new ContributionRegistry<RendererContributions>();
  for (const v of editorViews) r.register('editor-view', v);
  return r;
}
const viewOf = (path: string, binary = false) => editorViewFor(registry(), { path, binary });

describe('the built-in views', () => {
  const cases: Array<[string, string, string]> = [
    ['/p/PROGRESS.md', 'editor-markdown', 'rendered'],
    ['/p/docs/DESIGN.markdown', 'editor-markdown', 'rendered'],
    ['/p/notes.MD', 'editor-markdown', 'rendered'],
    ['/p/src/index.ts', 'editor-code', 'source'],
    ['/p/.gitignore', 'editor-code', 'source'],
    ['/p/data.json', 'editor-code', 'source'],
    // unknown is still TEXT: most are config files, and main's sniff catches the rest
    ['/p/thing.zzz', 'editor-code', 'source'],
    ['/p/server.key', 'editor-code', 'source'],
    ['/p/report.pdf', 'editor-file-card', 'rendered'],
    ['/p/logo.png', 'editor-file-card', 'rendered'],
    ['/p/diagram.svg', 'editor-file-card', 'rendered'],
    ['/p/app.exe', 'editor-file-card', 'rendered'],
    ['/p/archive.zip', 'editor-file-card', 'rendered'],
    ['/p/song.mp3', 'editor-file-card', 'rendered'],
  ];
  for (const [file, id, mode] of cases) {
    it(`${file} opens in ${id}, ${mode}`, () => {
      const v = viewOf(file);
      expect(v.manifest.id).toBe(id);
      expect(v.defaultMode).toBe(mode);
    });
  }

  it('bytes that are not text beat any name', () => {
    expect(viewOf('/p/notes.txt', true).manifest.id).toBe('editor-file-card');
    expect(viewOf('/p/notes.md', true).manifest.id).toBe('editor-file-card');
  });

  it('only Markdown can be split, and a card has no source', () => {
    expect(viewOf('/p/a.md').split).toBe(true);
    expect(viewOf('/p/a.cs').split).toBeFalsy();
    expect(viewOf('/p/a.pdf').source).toBe(false);
  });
});

describe('a new view', () => {
  it('takes its files by registering, ahead of the card', () => {
    const r = registry();
    r.register('editor-view', {
      manifest: manifestFor('editor-pdf', 'PDF', 'editor-view.render'),
      order: 100,
      matches: (f) => f.path.endsWith('.pdf'),
      body: () => null,
      source: false,
      defaultMode: 'rendered',
    });
    expect(editorViewFor(r, { path: '/p/a.pdf', binary: true }).manifest.id).toBe('editor-pdf');
    expect(editorViewFor(r, { path: '/p/a.png', binary: true }).manifest.id).toBe('editor-file-card');
  });

  it('that throws has claimed nothing', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = registry();
    r.register('editor-view', {
      manifest: manifestFor('editor-bad', 'Bad', 'editor-view.render'),
      order: 1,
      matches: () => {
        throw new Error('boom');
      },
      body: 'text',
      source: true,
      defaultMode: 'source',
    });
    expect(editorViewFor(r, { path: '/p/a.md', binary: false }).manifest.id).toBe('editor-markdown');
    quiet.mockRestore();
  });

  it('with nothing registered at all, a file is still readable', () => {
    const empty = new ContributionRegistry<RendererContributions>();
    expect(editorViewFor(empty, { path: '/p/a.md', binary: false }).body).toBe('text');
  });
});
