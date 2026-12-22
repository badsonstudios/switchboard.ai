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
    ['/p/data.json', 'editor-json', 'rendered'],
    ['/p/tsconfig.json', 'editor-json', 'rendered'],
    ['/p/.vscode/settings.JSONC', 'editor-json', 'rendered'],
    ['/p/log.jsonl', 'editor-jsonl', 'rendered'],
    ['/p/log.ndjson', 'editor-jsonl', 'rendered'],
    ['/p/rows.csv', 'editor-table', 'rendered'],
    ['/p/rows.tsv', 'editor-table', 'rendered'],
    ['/p/page.html', 'editor-html', 'rendered'],
    ['/p/PAGE.HTM', 'editor-html', 'rendered'],
    ['/p/page.xhtml', 'editor-html', 'rendered'],
    // may be YAML, and may hold what the tree doesn't read
    ['/p/.eslintrc', 'editor-code', 'source'],
    ['/p/a.json5', 'editor-code', 'source'],
    ['/p/a.constructor', 'editor-code', 'source'],
    // unknown is still TEXT: most are config files, and main's sniff catches the rest
    ['/p/thing.zzz', 'editor-code', 'source'],
    ['/p/server.key', 'editor-code', 'source'],
    ['/p/report.pdf', 'editor-pdf', 'rendered'],
    ...['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ICO', 'avif'].map(
      (ext): [string, string, string] => [`/p/logo.${ext}`, 'editor-image', 'rendered']
    ),
    ['/p/diagram.svg', 'editor-svg', 'rendered'],
    // a picture main does not serve
    ['/p/scan.tiff', 'editor-file-card', 'rendered'],
    ['/p/report.docx', 'editor-file-card', 'rendered'],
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
    for (const name of ['a.csv', 'a.json', 'a.jsonl', 'a.html']) {
      expect(viewOf(`/p/${name}`, true).manifest.id).toBe('editor-file-card');
    }
  });

  it('only Markdown and web pages can be split, and a card has no source', () => {
    expect(viewOf('/p/a.md').split).toBe(true);
    expect(viewOf('/p/a.html').split).toBe(true);
    expect(viewOf('/p/a.html').source).toBe(true);
    expect(viewOf('/p/a.cs').split).toBeFalsy();
    expect(viewOf('/p/a.pdf').source).toBe(false);
  });

  it('a picture stays a picture once its bytes are known; an SVG is the one with a source', () => {
    expect(viewOf('/p/a.png', true).manifest.id).toBe('editor-image');
    expect(viewOf('/p/a.pdf', true).manifest.id).toBe('editor-pdf');
    expect(viewOf('/p/a.png').source).toBe(false);
    expect(viewOf('/p/a.svg').source).toBe(true);
    expect(viewOf('/p/a.svg').split).toBeFalsy();
    // an SVG that is not text (a compressed one) is not one a picture tag reads
    expect(viewOf('/p/a.svg', true).manifest.id).toBe('editor-file-card');
  });
});

describe('a new view', () => {
  it('takes its files by registering, ahead of the card', () => {
    const r = registry();
    r.register('editor-view', {
      manifest: manifestFor('editor-office', 'Office', 'editor-view.render'),
      order: 100,
      matches: (f) => f.path.endsWith('.docx'),
      body: () => null,
      source: false,
      defaultMode: 'rendered',
    });
    expect(editorViewFor(r, { path: '/p/a.docx', binary: true }).manifest.id).toBe('editor-office');
    expect(editorViewFor(r, { path: '/p/a.zip', binary: true }).manifest.id).toBe('editor-file-card');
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
