// Which view shows a file in an editor panel (E43 step 2, DESIGN §5.37, §5.23).
//
// THE ONE PLACE THAT DECIDES. A new kind of file is a new entry here: pictures,
// PDF, CSV, JSON and HTML (steps 4a to 4c) each add theirs, ahead of the card and
// the code view, and the panel's toggle, header and lifecycle come with it.
import React from 'react';
import { manifestFor, type EditorFile, type EditorViewContribution } from './contributions';
import type { RendererRegistry } from './registry-instance';
import { safely } from './boundary';
import { CsvView } from '../components/CsvView';
import { FileCard } from '../components/FileCard';
import { HtmlView } from '../components/HtmlView';
import { ImageView } from '../components/ImageView';
import { JsonView } from '../components/JsonView';
import { dataKindOf, extensionOf, isExternalFile, isMarkdownFile } from '../lib/document-kind';
import { docImageMime } from '../../../shared/doc-image';
import { isHtmlFile } from '../../../shared/html-preview';
import { isPdfFile } from '../../../shared/pdf';

/** With pdf.js in it, so only when the first PDF is opened. */
const PdfView = React.lazy(() => import('../components/PdfView').then((m) => ({ default: m.PdfView })));

const manifest = (id: string, displayName: string) => manifestFor(id, displayName, 'editor-view.render');

/** Claims everything, so it is last, and it is the answer when nothing else is registered. */
const codeView: EditorViewContribution = {
  manifest: manifest('editor-code', 'Code'),
  order: 1000,
  matches: () => true,
  body: 'text',
  source: true,
  defaultMode: 'source',
};

export const editorViews: EditorViewContribution[] = [
  {
    manifest: manifest('editor-markdown', 'Markdown'),
    order: 10,
    matches: (f) => !f.binary && isMarkdownFile(f.path),
    body: 'markdown',
    source: true,
    split: true,
    defaultMode: 'rendered',
  },
  // an SVG is a picture AND text, so it is the one picture with a Source
  {
    manifest: manifest('editor-svg', 'SVG'),
    order: 20,
    matches: (f) => !f.binary && extensionOf(f.path) === 'svg',
    body: (ctx) => <ImageView ctx={ctx} />,
    labelKey: 'document.image',
    source: true,
    defaultMode: 'rendered',
  },
  // any other picture main will serve (`shared/doc-image`): one list for both
  {
    manifest: manifest('editor-image', 'Image'),
    order: 30,
    matches: (f) => extensionOf(f.path) !== 'svg' && docImageMime(f.path) !== undefined,
    body: (ctx) => <ImageView ctx={ctx} />,
    labelKey: 'document.image',
    source: false,
    defaultMode: 'rendered',
  },
  {
    manifest: manifest('editor-pdf', 'PDF'),
    order: 40,
    matches: (f) => isPdfFile(f.path),
    body: (ctx) => (
      <React.Suspense fallback={null}>
        <PdfView ctx={ctx} />
      </React.Suspense>
    ),
    labelKey: 'document.pdf.view',
    source: false,
    defaultMode: 'rendered',
  },
  // data, which opens as what it holds, with its text a click away (issue 2089)
  {
    manifest: manifest('editor-table', 'Table'),
    order: 50,
    matches: (f) => !f.binary && dataKindOf(f.path) === 'table',
    body: (ctx) => <CsvView ctx={ctx} />,
    labelKey: 'document.table.view',
    source: true,
    fromText: true,
    defaultMode: 'rendered',
  },
  {
    manifest: manifest('editor-json', 'JSON tree'),
    order: 60,
    matches: (f) => !f.binary && dataKindOf(f.path) === 'json',
    body: (ctx) => <JsonView ctx={ctx} lines={false} />,
    labelKey: 'document.tree.view',
    source: true,
    fromText: true,
    defaultMode: 'rendered',
  },
  {
    manifest: manifest('editor-jsonl', 'JSON Lines tree'),
    order: 70,
    matches: (f) => !f.binary && dataKindOf(f.path) === 'json-lines',
    body: (ctx) => <JsonView ctx={ctx} lines />,
    labelKey: 'document.tree.view',
    source: true,
    fromText: true,
    defaultMode: 'rendered',
  },
  // a web page, drawn by main in a box with no network (issue 2090)
  {
    manifest: manifest('editor-html', 'Web page'),
    order: 80,
    matches: (f) => !f.binary && isHtmlFile(f.path),
    body: (ctx) => <HtmlView ctx={ctx} />,
    labelKey: 'document.html.view',
    source: true,
    split: true,
    defaultMode: 'rendered',
  },
  {
    manifest: manifest('editor-file-card', 'File card'),
    order: 900,
    matches: (f) => f.binary || isExternalFile(f.path),
    body: (ctx) => <FileCard ctx={ctx} />,
    source: false,
    defaultMode: 'rendered',
  },
  codeView,
];

/** The view for this file. A `matches` that throws has not claimed it. */
export function editorViewFor(registry: RendererRegistry, file: EditorFile): EditorViewContribution {
  return (
    [...registry.list('editor-view')]
      .sort((a, b) => a.order - b.order)
      .find((v) => safely(v.manifest.id, 'matches()', () => v.matches(file), false)) ?? codeView
  );
}
