// Settings → AIs: the folders whose own Codex or Claude settings the user has decided about.
// The question itself is on a session's card (`CardNotices`); here an answer is taken
// back, and the folder is asked about again when a session next starts there.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { answered } from '../../../../shared/ipc/refusal';
import type { FolderSettingsDecision } from '../../../../shared/folder-ai-settings';
import { SettingItem } from './controls';
import { smallButton } from './AiInstallHint';

const SEP = ' · ';
const api = () => window.switchboard?.sessions;

export function FolderSettingsSection(props: { open: boolean }): React.JSX.Element {
  const { t } = useTranslation();
  const [list, setList] = React.useState<FolderSettingsDecision[]>([]);
  const box = React.useRef<HTMLDivElement | null>(null);
  React.useEffect(() => {
    if (!props.open) return;
    let alive = true;
    void Promise.resolve(api()?.folderDecisions?.())
      .then((got) => {
        const all = answered(got);
        if (alive && all) setList(all);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [props.open]);
  const askAgain = (key: string): void => {
    void Promise.resolve(api()?.forgetFolderDecision?.(key))
      .then((got) => {
        const all = answered(got);
        if (!all) return;
        setList(all);
        // the button that was pressed is gone: keep the keyboard in the window
        box.current?.focus();
      })
      .catch(() => undefined);
  };
  return (
    <SettingItem item="codex-folders" label={t('folderSettings.title')} blurb={t('folderSettings.blurb')} textOnly={list.length === 0}>
      <div ref={box} tabIndex={-1} style={{ display: 'grid', gap: 6, outline: 'none' }}>
        {list.length === 0 ? (
          <span style={{ fontSize: 11, color: 'var(--muted)' }}>{t('folderSettings.none')}</span>
        ) : (
          list.map((d) => (
            <div key={d.key} data-codex-folder={d.returns ? 'returns' : d.use ? 'use' : 'leave'} role={d.returns && 'alert'} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 8px', fontSize: 11 }}>
              <span style={{ flex: '1 1 200px', minInlineSize: 0, overflowWrap: 'anywhere' }}>
                <bdi>{d.folder}</bdi>
                {SEP}
                {d.ai}
                <span style={{ color: d.returns ? 'var(--status-crashed-ink)' : 'var(--muted)' }}>
                  {SEP}
                  {t(d.returns ? 'folderSettings.returns' : d.use ? 'folderSettings.used' : 'folderSettings.leftOut')}
                </span>
              </span>
              <button
                type="button"
                aria-label={t('folderSettings.askAgainNamed', { folder: d.folder, ai: d.ai })}
                onClick={() => askAgain(d.key)}
                style={smallButton}
              >
                {t('folderSettings.askAgain')}
              </button>
            </div>
          ))
        )}
      </div>
    </SettingItem>
  );
}
