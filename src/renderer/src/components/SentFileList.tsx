// The files a session sent (issue 2358), in the conversation where it sent them.
//
// A block holds a handle and a name for each. What the file is NOW is asked of
// main when it is drawn, so a file that has gone since says so: this list never
// claims a file is there because it once was.
//
//   - a picture is drawn, and a press opens it where every other picture of the
//     conversation opens: in whatever the system uses for pictures
//   - anything else is a card, and a press opens it in the viewer, or outside
//     the app when the viewer has nothing to show of it
//   - a file that is gone, or that this app will not touch, is a sentence
//
// The page is told a path only on a press, by main, for a file main has just
// opened up. Then it is an ordinary path and takes the ordinary routes.
import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  SENT_PICTURE_MAX_HEIGHT,
  SENT_PICTURE_MAX_WIDTH,
  sentPictureUrl,
  type SentFile,
  type SentFileLook,
  type SentFileOpen,
  type SentFiles,
} from '../../../shared/sent-file';
import { docImageMime } from '../../../shared/doc-image';
import { extensionOf, isExternalFile } from '../lib/document-kind';
import { openDocument } from '../lib/document-open';
import { formatBytes } from '../lib/format-bytes';

interface Bridge {
  transcripts?: {
    sentFile?: (id: string) => Promise<SentFileLook>;
    openSentFile?: (id: string) => Promise<SentFileOpen>;
  };
  files?: {
    openViewable?: (p: string) => Promise<boolean>;
    openFromReply?: (p: string) => Promise<unknown>;
  };
}
const bridge = (): Bridge | undefined => (window as unknown as { switchboard?: Bridge }).switchboard;

/**
 * What each file was when last asked. A conversation is taken down and put up
 * again all the time (another tab, another layout); with this a picture has its
 * size in the first drawing, and nothing below it moves. It is asked again
 * every time all the same.
 */
const lastLooks = new Map<string, SentFileLook>();
const MAX_LOOKS = 2000;
function rememberLook(id: string, look: SentFileLook): void {
  lastLooks.delete(id);
  lastLooks.set(id, look);
  if (lastLooks.size > MAX_LOOKS) lastLooks.delete(lastLooks.keys().next().value as string);
}

async function askLook(id: string): Promise<SentFileLook> {
  try {
    const look = await bridge()?.transcripts?.sentFile?.(id);
    // a refused call answers with an object that is no look at all
    return look && typeof look.state === 'string' ? look : { state: 'unreadable' };
  } catch {
    return { state: 'unreadable' };
  }
}

/** Does the app's own viewer have something to show of this file? */
const viewerShows = (path: string): boolean =>
  !isExternalFile(path) || extensionOf(path) === 'pdf' || docImageMime(path) !== undefined;

/** Open one sent file. Answers what it turned out to be when nothing opened. */
async function openSent(id: string, look: SentFileLook): Promise<SentFileLook | null> {
  const unreadable: SentFileLook = { state: 'unreadable' };
  try {
    const answer = await bridge()?.transcripts?.openSentFile?.(id);
    if (!answer) return unreadable;
    if (!answer.ok) return answer.look ?? unreadable;
    const files = bridge()?.files;
    // A drawing (SVG) is NOT handed to the system: that is a web browser, where
    // a script inside it would run. The viewer draws it as a picture.
    if (look.state === 'picture' && extensionOf(answer.path) !== 'svg') {
      return (await files?.openViewable?.(answer.path)) === true ? null : unreadable;
    }
    if (viewerShows(answer.path) && openDocument(answer.path)) return null;
    // an ordinary file opens in its own app; a program is only shown in its folder
    const done = await files?.openFromReply?.(answer.path);
    return done === false || done === undefined ? unreadable : null;
  } catch {
    return unreadable;
  }
}

/** a picture's size in the conversation: its own shape, under both caps */
function fitted(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, SENT_PICTURE_MAX_WIDTH / width, SENT_PICTURE_MAX_HEIGHT / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

const SENTENCE = {
  gone: 'feedView.sentFiles.gone',
  network: 'feedView.sentFiles.network',
  'unknown-place': 'feedView.sentFiles.unknownPlace',
  'not-a-file': 'feedView.sentFiles.notAFile',
  unreadable: 'feedView.sentFiles.unreadable',
} as const;

function SentFileItem({ file }: { file: SentFile }): React.JSX.Element {
  const { t } = useTranslation();
  const [look, setLook] = React.useState<SentFileLook | undefined>(() => lastLooks.get(file.id));
  /** the picture did not draw, though main said it was one: a card, then */
  const [undrawn, setUndrawn] = React.useState(false);
  const mounted = React.useRef(true);
  const show = React.useCallback(
    (next: SentFileLook): void => {
      rememberLook(file.id, next);
      if (mounted.current) setLook(next);
    },
    [file.id]
  );
  React.useEffect(() => {
    mounted.current = true;
    void askLook(file.id).then(show);
    return () => {
      mounted.current = false;
    };
  }, [file.id, show]);

  const press = (): void => {
    if (look === undefined) return;
    void openSent(file.id, look).then((instead) => {
      if (instead) show(instead);
    });
  };
  const name = <span className="feed-sent-name">{file.name}</span>;

  if (look?.state === 'picture' && !undrawn) {
    const size = look.width && look.height ? fitted(look.width, look.height) : {};
    const open = t('feedView.sentFiles.openPicture', { name: file.name });
    return (
      <button
        type="button"
        className="feed-sent-picture"
        data-sent-file={file.id}
        // a drawing may have a shape and no size: it is given the room, or it has none
        data-sent-drawing={look.width ? undefined : ''}
        tabIndex={-1}
        aria-label={open}
        title={open}
        onClick={press}
      >
        <img
          src={sentPictureUrl(file.id)}
          alt={file.name}
          {...size}
          decoding="async"
          draggable={false}
          onError={() => {
            // gone since main looked, or bytes no decoder takes: ask again, and
            // be a card (or the sentence) rather than a broken picture
            setUndrawn(true);
            void askLook(file.id).then(show);
          }}
        />
      </button>
    );
  }
  if (look === undefined || look.state === 'file' || look.state === 'picture') {
    return (
      <button
        type="button"
        className="feed-sent-card"
        data-sent-file={file.id}
        tabIndex={-1}
        aria-label={t('feedView.sentFiles.open', { name: file.name })}
        onClick={press}
      >
        {name}
        {look?.state === 'file' && <span>{formatBytes(look.size)}</span>}
        <span>{t('feedView.sentFiles.fileHint')}</span>
      </button>
    );
  }
  return (
    <div className="feed-sent-card" data-sent-file-gone={look.state}>
      {name}
      <span>{t(SENTENCE[look.state])}</span>
    </div>
  );
}

/** Every file of one call, in the order it was sent. */
export function SentFileList({ sent }: { sent: SentFiles | undefined }): React.JSX.Element | null {
  const { t } = useTranslation();
  if (!sent) return null;
  return (
    <div className="feed-sent-files" data-sent-files={String(sent.files.length)}>
      {sent.files.map((file) => (
        <SentFileItem key={file.id} file={file} />
      ))}
      {sent.more !== undefined && <span className="feed-sent-more">{t('feedView.sentFiles.more', { count: sent.more })}</span>}
    </div>
  );
}
