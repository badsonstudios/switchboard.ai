// The Explorer: the focused session's folder, in the left column (E43 step 1,
// DESIGN §5.37). A HOST over `FileTree`, which §5.35 kept free of placement so
// that this could be one. What is here is what the tree must not know: which
// session, how to pick another, and the header.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { ExplorerFiles, type ExplorerFilesHandle } from './ExplorerFiles';
import { RailGroupMenu } from './RailGroupMenu';
import { NewFileIcon, NewFolderIcon, RefreshIcon } from './activity-icons';
import { formatBinding, type Platform } from '../lib/commands';
import { openDocument } from '../lib/document-open';
import { refreshFileList } from '../lib/file-lists';
import { openQuickOpen } from '../lib/quick-open';
import { explorerTarget, livePick, type ExplorerPick } from '../lib/explorer-target';
import { getGitStatus, subscribeGitStatus } from '../lib/git-status-store';
import { workFolderOf } from '../lib/list-order';
import type { RailSession } from '../model/types';

const CHEVRON = '▾';

const platform = (): Platform =>
  (globalThis as { switchboard?: { platform?: string } }).switchboard?.platform === 'darwin'
    ? 'darwin'
    : 'other';

function HeaderButton(props: {
  name: string;
  title: string;
  testId: string;
  /** absent: shown, greyed, and does nothing */
  onClick?: () => void;
  children: React.ReactNode;
}): React.JSX.Element {
  const on = props.onClick !== undefined;
  return (
    <button
      type="button"
      className="activity-btn"
      aria-label={props.name}
      aria-disabled={!on || undefined}
      title={props.title}
      data-testid={props.testId}
      onClick={props.onClick}
      style={{
        flex: '0 0 auto',
        padding: 4,
        border: 'none',
        background: 'transparent',
        color: on ? 'var(--muted)' : 'var(--faint)',
        cursor: on ? 'pointer' : 'default',
      }}
    >
      {props.children}
    </button>
  );
}

// memo: the host re-renders on everything that happens to any session, and
// neither of these props changes with most of it
export const ExplorerView = React.memo(function ExplorerView(props: {
  sessions: readonly RailSession[];
  /** the last session that had focus; an open document does not clear it */
  focusedCardId: string | null;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { sessions, focusedCardId } = props;
  const [pick, setPick] = React.useState<ExplorerPick | null>(null);
  // Focus moved: the pick is over FOR GOOD, not merely ignored, or going back
  // to the first session would bring it back. (Setting state during render is
  // React's own pattern for "a prop changed"; it re-renders before painting.)
  const live = livePick(pick, focusedCardId);
  if (pick !== live) setPick(live);

  const target = explorerTarget(sessions, focusedCardId, live);
  const folder = target ? workFolderOf(target) : undefined;
  const git = React.useSyncExternalStore(subscribeGitStatus, () => getGitStatus(folder));
  const [refreshes, setRefreshes] = React.useState(0);

  const files = React.useRef<ExplorerFilesHandle | null>(null);
  /** something new, in the folder on show; nothing while there is none */
  const startNew = (kind: 'file' | 'dir'): (() => void) | undefined =>
    folder ? () => files.current?.startNew(kind) : undefined;

  const pickerRef = React.useRef<HTMLButtonElement | null>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const closeMenu = React.useCallback((restoreFocus: boolean): void => {
    setMenu(null);
    if (restoreFocus) pickerRef.current?.focus();
  }, []);
  const browse = (cardId: string): void => {
    setPick(cardId === focusedCardId ? null : { cardId, under: focusedCardId });
    pickerRef.current?.focus();
  };

  return (
    <>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 2,
          flex: '0 0 auto',
          padding: '7px 8px 5px 13px',
        }}
      >
        <span
          style={{
            flex: '1 1 auto',
            minInlineSize: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            fontSize: 10,
            fontWeight: 600,
            letterSpacing: 1.2,
            textTransform: 'uppercase',
            color: 'var(--muted)',
          }}
        >
          {t('activity.explorer')}
        </span>
        <HeaderButton
          name={t('explorer.newFile')}
          title={t('explorer.newFileHint')}
          testId="explorer-new-file"
          onClick={startNew('file')}
        >
          <NewFileIcon />
        </HeaderButton>
        <HeaderButton
          name={t('explorer.newFolder')}
          title={t('explorer.newFolderHint')}
          testId="explorer-new-folder"
          onClick={startNew('dir')}
        >
          <NewFolderIcon />
        </HeaderButton>
        <HeaderButton
          name={t('files.refresh')}
          title={t('files.refreshHint')}
          testId="explorer-refresh"
          onClick={() => {
            setRefreshes((n) => n + 1);
            if (folder) refreshFileList(folder);
          }}
        >
          <RefreshIcon />
        </HeaderButton>
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          flex: '0 0 auto',
          borderBlockEnd: '1px solid var(--border)',
        }}
      >
        <button
          ref={pickerRef}
          type="button"
          className="activity-btn"
          data-testid="explorer-session"
          data-card-id={target?.id}
          aria-haspopup="menu"
          aria-expanded={menu !== null}
          aria-label={
            target ? t('explorer.pickLabel', { title: target.title }) : t('explorer.pickLabelNone')
          }
          title={folder ?? t('explorer.pickHint')}
          disabled={sessions.length === 0}
          onClick={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            setMenu(menu ? null : { x: box.left, y: box.bottom });
          }}
          // the open menu closes on a pointerdown anywhere; without this the
          // press that means "close" would close it and the click re-open it
          onPointerDown={(e) => {
            if (menu) e.stopPropagation();
          }}
          style={{
            flex: '1 1 auto',
            minInlineSize: 0,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: '6px 8px 6px 13px',
            border: 'none',
            background: 'transparent',
            color: 'var(--text)',
            fontFamily: 'var(--font-ui)',
            fontSize: 11.5,
            textAlign: 'start',
            cursor: 'pointer',
          }}
        >
          <span
            aria-hidden
            style={{
              flex: '0 0 auto',
              inlineSize: 8,
              blockSize: 8,
              borderRadius: '50%',
              background: target?.accent ?? 'var(--faint)',
            }}
          />
          <span
            data-testid="explorer-session-title"
            style={{
              flex: '0 1 auto',
              minInlineSize: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              fontWeight: 600,
            }}
          >
            {target?.title ?? t('explorer.pickHint')}
          </span>
          {git?.branch && (
            <span
              data-testid="explorer-branch"
              style={{
                // gives way before the name does: whose folder it is matters more
                flex: '0 1000 auto',
                minInlineSize: 0,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                fontFamily: 'var(--font-mono)',
                fontSize: 10.5,
                color: 'var(--muted)',
              }}
            >
              {git.branch}
            </span>
          )}
          <span aria-hidden style={{ flex: '0 0 auto', marginInlineStart: 'auto', color: 'var(--muted)' }}>
            {CHEVRON}
          </span>
        </button>
        {live && target?.id === live.cardId && (
          <button
            type="button"
            className="activity-btn"
            data-testid="explorer-follow"
            title={t('explorer.followHint')}
            onClick={() => browse(focusedCardId ?? '')}
            style={{
              flex: '0 0 auto',
              marginInlineEnd: 8,
              padding: '1px 7px',
              border: '1px solid var(--control-edge)',
              borderRadius: 'var(--radius-chip)',
              background: 'transparent',
              color: 'var(--text)',
              fontFamily: 'var(--font-ui)',
              fontSize: 10.5,
              cursor: 'pointer',
            }}
          >
            {t('explorer.follow')}
          </button>
        )}
      </div>
      {menu && (
        <RailGroupMenu
          x={menu.x}
          y={menu.y}
          label={t('explorer.menuLabel')}
          testId="explorer-session-menu"
          items={sessions.map((s) => ({
            id: s.id,
            label: s.title,
            can: true,
            checked: s.id === target?.id,
            ...(s.id === focusedCardId ? { hint: t('explorer.focused') } : {}),
            title: workFolderOf(s) ?? t('explorer.noFolder'),
            run: () => browse(s.id),
          }))}
          onClose={closeMenu}
        />
      )}

      {/* Drawn as a box and pressed as a button: the finder has the real box, and
          it searches the folder on show here, picked session or followed one. */}
      <div style={{ flex: '0 0 auto', padding: '6px 8px' }}>
        <button
          type="button"
          className="activity-btn"
          aria-haspopup="dialog"
          disabled={!target || !folder}
          title={t('explorer.goToFileHint')}
          data-testid="explorer-go-to-file"
          onClick={() => {
            if (target && folder) openQuickOpen({ folder, cardId: target.id, title: target.title });
          }}
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            inlineSize: '100%',
            boxSizing: 'border-box',
            padding: '4px 8px',
            border: '1px solid var(--control-edge)',
            borderRadius: 4,
            background: 'var(--panel)',
            color: 'var(--muted)',
            fontFamily: 'var(--font-ui)',
            fontSize: 11,
            whiteSpace: 'nowrap',
            cursor: target && folder ? 'text' : 'default',
          }}
        >
          <span style={{ minInlineSize: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {t('explorer.goToFile')}
          </span>
          <span aria-hidden style={{ flex: '0 0 auto', fontSize: 10 }}>
            {formatBinding('Mod+P', platform())}
          </span>
        </button>
      </div>

      <div style={{ flex: '1 1 auto', minBlockSize: 0 }}>
        {target && folder ? (
          <ExplorerFiles
            // a tree per folder: re-rooting never shows one folder's rows under
            // another's name, not even for a frame
            key={folder}
            folder={folder}
            cardId={target.id}
            refreshSignal={refreshes}
            handle={files}
            // §5.30's placement policy, and §5.24 attribution by CARD id
            onOpenFile={(p) => openDocument(p, target.id)}
          />
        ) : (
          <p
            data-testid="explorer-empty"
            style={{ margin: 0, padding: '10px 13px', fontSize: 11.5, color: 'var(--muted)' }}
          >
            {t(target ? 'explorer.noFolder' : 'explorer.noSession')}
          </p>
        )}
      </div>
    </>
  );
});
