// "Project settings…" on a project's menu (issue 2248): one window with two
// parts. Worktrees is saved in the app, Project rules in a file in the
// repository, and each part says so. There is one Save for both: it saves what
// is different in either, and closes when nothing is left to look at.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { announce } from '../lib/live-region';
import { tabStripAction } from '../lib/tabstrip-keys';
import { ProjectDialogFrame, dialogButton, primaryButton } from './ProjectDialogFrame';
import { hasRulesDraft, useRulesPart } from './project-settings/RulesPart';
import { useWorktreesPart, type WorktreesPartProps } from './project-settings/WorktreesPart';

const PARTS = ['worktrees', 'rules'] as const;
type PartId = (typeof PARTS)[number];

export interface ProjectSettingsDialogProps extends WorktreesPartProps {
  onClose: () => void;
}

export function ProjectSettingsDialog(props: ProjectSettingsDialogProps): React.JSX.Element {
  const { t } = useTranslation();
  const { onClose, ...worktrees } = props;
  const { project } = worktrees;
  // rules typed earlier and not saved are not left behind a tab nobody looks at:
  // this Save would write them
  const [start] = React.useState<PartId>(() => (hasRulesDraft(project.id) ? 'rules' : 'worktrees'));
  const [on, setOn] = React.useState<PartId>(start);
  const [busy, setBusy] = React.useState(false);
  const saving = React.useRef(false);
  const ids = React.useId();
  const tabs = React.useRef<HTMLDivElement | null>(null);

  const trees = useWorktreesPart({ ...worktrees, first: start === 'worktrees', busy });
  const rules = useRulesPart({ projectId: project.id, templateBefore: project.template, busy, onKeep: (seen) => void save(seen) });
  const parts = { worktrees: trees, rules };

  const show = (part: PartId): void => {
    setOn(part);
    tabs.current?.querySelector<HTMLElement>(`[data-project-settings-tab="${part}"]`)?.focus();
  };

  async function save(seen?: string): Promise<void> {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    // one that cannot be saved does not hold up the other
    const done = { worktrees: await trees.save(), rules: await rules.save(seen) };
    saving.current = false;
    setBusy(false);
    if (done.worktrees && done.rules) {
      if (trees.unsaved || rules.unsaved) announce(t('worktrees.settings.saved'));
      onClose();
    } else if (done[on]) show(done.worktrees ? 'rules' : 'worktrees');
    // Save was off while it saved, and a button that goes off drops the keyboard: Escape has to work still
    else if (!tabs.current?.closest('[data-testid="project-settings-dialog"]')?.contains(tabs.current.ownerDocument.activeElement)) show(on);
  }

  const strip = (
    <div
      ref={tabs}
      role="tablist"
      aria-label={t('worktrees.settings.parts')}
      onKeyDown={(e) => {
        const now = e.currentTarget.ownerDocument.activeElement?.getAttribute('data-project-settings-tab');
        const action = tabStripAction(e.key, { count: PARTS.length, current: PARTS.findIndex((p) => p === now) });
        if (action?.kind !== 'focus') return; // Enter and Space press the button themselves
        e.preventDefault();
        show(PARTS[action.index]);
      }}
      style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBlockStart: 4 }}
    >
      {PARTS.map((part) => (
        <button
          key={part}
          type="button"
          role="tab"
          id={`${ids}-tab-${part}`}
          data-project-settings-tab={part}
          // the fields of the rules cannot take the keyboard until the file is read
          {...(part === 'rules' && start === 'rules' ? { 'data-autofocus': true } : {})}
          aria-selected={on === part}
          aria-controls={`${ids}-part-${part}`}
          tabIndex={on === part ? 0 : -1}
          onClick={() => setOn(part)}
          style={{
            ...dialogButton,
            background: on === part ? 'var(--panel)' : 'transparent',
            color: on === part ? 'var(--text)' : 'var(--muted)',
            border: `1px solid ${on === part ? 'var(--control-edge)' : 'var(--border)'}`,
            fontWeight: on === part ? 600 : 400,
          }}
        >
          {t(parts[part].unsaved ? 'worktrees.settings.partUnsaved' : 'worktrees.settings.part', {
            name: t(`worktrees.settings.tab.${part}`),
          })}
        </button>
      ))}
    </div>
  );

  return (
    <ProjectDialogFrame
      testId="project-settings-dialog"
      title={t('worktrees.settings.title', { name: project.name })}
      blurb={strip}
      onCancel={onClose}
      onAccept={() => void save()}
      busy={busy}
      width={620}
      note={parts[on].note}
      buttons={
        <>
          {on === 'rules' && rules.openFile}
          <button
            type="button"
            data-project-settings-cancel
            disabled={busy}
            onClick={() => {
              rules.drop();
              onClose();
            }}
            style={dialogButton}
          >
            {t('worktrees.settings.cancel')}
          </button>
          <button
            type="button"
            data-project-settings-save
            disabled={busy}
            onClick={() => void save()}
            style={primaryButton(!busy)}
          >
            {t('worktrees.settings.save')}
          </button>
        </>
      }
    >
      {PARTS.map((part) => (
        // both stay mounted: what is typed in one is still there after a look at the other
        <div key={part} role="tabpanel" id={`${ids}-part-${part}`} aria-labelledby={`${ids}-tab-${part}`} hidden={on !== part}>
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 10 }}>{parts[part].body}</div>
        </div>
      ))}
    </ProjectDialogFrame>
  );
}
