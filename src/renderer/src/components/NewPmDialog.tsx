// + PM… on a project (issue 2352): what the new PM is called, and where it works.
// Which AI it runs on is issue 2345; its field goes below these two.
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { RailProject } from '../model/types';
import { PM_NAME_MAX, freePmTitle, type NewPm } from '../../../shared/project-pms';
import { ProjectDialogFrame, dialogButton, dialogField, dialogLabel, primaryButton } from './ProjectDialogFrame';
import { worktreeName } from './WorktreeRow';

export interface NewPmDialogProps {
  project: RailProject;
  /** what the sessions are called now, so the suggested name is a free one */
  names: readonly string[];
  /** what stood in the way, in words; null = it was added */
  onAdd: (ask: NewPm) => Promise<string | null>;
  onCancel: () => void;
}

export function NewPmDialog(props: NewPmDialogProps): React.JSX.Element {
  const { t } = useTranslation();
  const { project } = props;
  const [name, setName] = React.useState(() => freePmTitle(project.name, props.names));
  const [folder, setFolder] = React.useState('');
  const [adding, setAdding] = React.useState(false);
  const [said, setSaid] = React.useState<string | null>(null);
  const trees = (project.worktrees ?? []).filter((w) => !w.primary && !w.bare && !w.prunable);
  const ready = name.trim() !== '' && !adding;

  const add = async (): Promise<void> => {
    if (!ready) return;
    setAdding(true);
    setSaid(null);
    const wrong = await props.onAdd({ name: name.trim(), ...(folder ? { folder } : {}) });
    // added: the window goes with it
    if (wrong === null) return;
    setAdding(false);
    setSaid(wrong);
  };

  return (
    <ProjectDialogFrame
      testId="new-pm"
      title={t('pm.add.title', { project: project.name })}
      blurb={t('pm.add.blurb')}
      width={440}
      busy={adding}
      onCancel={props.onCancel}
      onAccept={() => void add()}
      buttons={
        <>
          <button type="button" disabled={adding} onClick={props.onCancel} style={dialogButton}>
            {t('pm.add.cancel')}
          </button>
          <button type="button" data-new-pm-add disabled={!ready} onClick={() => void add()} style={primaryButton(ready)}>
            {t(adding ? 'pm.add.adding' : 'pm.add.add')}
          </button>
        </>
      }
    >
      <label style={{ display: 'grid', gap: 4 }}>
        <span style={dialogLabel}>{t('pm.add.name')}</span>
        <input
          data-autofocus
          data-new-pm-name
          value={name}
          maxLength={PM_NAME_MAX}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) void add();
          }}
          style={dialogField}
        />
      </label>
      <label style={{ display: 'grid', gap: 4 }}>
        <span style={dialogLabel}>{t('pm.add.folder')}</span>
        <select data-new-pm-folder value={folder} onChange={(e) => setFolder(e.target.value)} style={dialogField}>
          <option value="">{t('pm.add.main')}</option>
          {trees.map((w) => (
            <option key={w.path} value={w.path} title={w.path}>
              {worktreeName(t, w)}
            </option>
          ))}
        </select>
        <span style={dialogLabel}>{t('pm.add.note')}</span>
      </label>
      {said !== null && (
        <div role="alert" data-new-pm-refused style={{ fontSize: 11.5, color: 'var(--status-crashed-ink, var(--text))' }}>
          {said}
        </div>
      )}
    </ProjectDialogFrame>
  );
}
