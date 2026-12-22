// A picture in an editor panel (issue 2088, DESIGN §5.37).
//
// ALWAYS AN `<img>`, an SVG too, and never its markup: a browser runs no script
// in a picture and lets it load nothing. The address is the scoped one a
// document's pictures use (`shared/doc-image`), so main decides what may be read.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_DOC_IMAGE_BYTES, docImageUrl } from '../../../shared/doc-image';
import type { EditorViewContext } from '../extensibility/contributions';
import { baseName, extensionOf } from '../lib/document-kind';
import { formatBytes } from '../lib/format-bytes';
import { useViewPane } from '../lib/use-view-pane';
import { FileCard } from './FileCard';

/**
 * The most pixels a picture may have: 8000 x 8000, 256 MB once decoded. A few
 * kilobytes of file can ask for gigabytes, in the process that draws every
 * session. An SVG has no pixels of its own and is not held to it.
 */
export const MAX_IMAGE_PIXELS = 64_000_000;

/** A new address for each load, or the browser answers with the last one's picture. */
let loads = 0;

type Shown =
  | { kind: 'loading' }
  | { kind: 'picture'; url: string; width: number; height: number }
  | { kind: 'too-large' }
  | { kind: 'too-many-pixels'; width: number; height: number }
  | { kind: 'damaged' };

export function ImageView(props: { ctx: EditorViewContext }): React.JSX.Element {
  const { t } = useTranslation();
  const { ctx } = props;
  const { path, size, version, setStatus } = ctx;
  const [shown, setShown] = React.useState<Shown>({ kind: 'loading' });
  const [fit, setFit] = React.useState(true);
  const stage = React.useRef<HTMLDivElement | null>(null);

  // Asked for off the page first. Only the header is decoded until a picture is
  // drawn, so this is where one that is too big stops.
  React.useEffect(() => {
    if (size > MAX_DOC_IMAGE_BYTES) {
      setShown({ kind: 'too-large' });
      return;
    }
    loads += 1;
    const url = `${docImageUrl(path)}&load=${loads}`;
    const probe = new Image();
    probe.onload = () => {
      const { naturalWidth: width, naturalHeight: height } = probe;
      const tooMany = extensionOf(path) !== 'svg' && width * height > MAX_IMAGE_PIXELS;
      setShown(tooMany ? { kind: 'too-many-pixels', width, height } : { kind: 'picture', url, width, height });
    };
    probe.onerror = () => setShown({ kind: 'damaged' });
    probe.src = url;
    return () => {
      probe.onload = null;
      probe.onerror = null;
      probe.src = '';
    };
  }, [path, size, version]);

  React.useEffect(() => {
    if (shown.kind !== 'picture') return;
    setStatus([
      { id: 'dimensions', text: t('document.picture.dimensions', { width: shown.width, height: shown.height }) },
      { id: 'size', text: formatBytes(size) },
    ]);
    return () => setStatus([]);
  }, [shown, size, setStatus, t]);

  const { onScroll } = useViewPane(stage, path, ctx.moved, shown.kind === 'picture');

  switch (shown.kind) {
    case 'loading':
      return (
        <div className="doc-body-message" role="status">
          {t('document.loading')}
        </div>
      );
    case 'too-large':
      return <FileCard ctx={ctx} reason={t('document.card.reason.imageTooLarge', { max: formatBytes(MAX_DOC_IMAGE_BYTES) })} />;
    case 'too-many-pixels':
      return (
        <FileCard
          ctx={ctx}
          reason={t('document.card.reason.imageTooManyPixels', { width: shown.width, height: shown.height })}
        />
      );
    case 'damaged':
      return <FileCard ctx={ctx} reason={t('document.card.reason.imageDamaged')} />;
    case 'picture':
      return (
        <div className="rich-view" data-testid="image-view">
          <div className="rich-tools" role="group" aria-label={t('document.picture.sizeLabel')}>
            <button type="button" className="doc-btn" aria-pressed={fit} onClick={() => setFit(true)}>
              {t('document.picture.fit')}
            </button>
            <button type="button" className="doc-btn" aria-pressed={!fit} onClick={() => setFit(false)}>
              {t('document.picture.actualSize')}
            </button>
          </div>
          <div
            ref={stage}
            className="image-stage"
            data-fit={fit}
            data-testid="image-stage"
            // scrollable by keyboard at 100%
            tabIndex={0}
            role="group"
            aria-label={baseName(path)}
            onScroll={onScroll}
          >
            <img src={shown.url} alt={baseName(path)} draggable={false} onError={() => setShown({ kind: 'damaged' })} />
          </div>
        </div>
      );
  }
}
