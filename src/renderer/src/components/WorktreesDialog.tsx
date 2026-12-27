// "Manage worktrees…" on a project's menu (issue 2257): every worktree of the project, and
// what can be done with each. The Sessions list used to have them; an item's own
// worktree is in its details on the board, and this is where the others are.
//
// The main folder first and then git's own order. A hidden one is left out until
// it is shown again, which is what hiding was for.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { pathKey } from '../../../shared/projects';
import type { RailProject } from '../model/types';
import { dialogButton, ProjectDialogFrame } from './ProjectDialogFrame';
import { WorktreeRow } from './WorktreeRow';

export interface WorktreesDialogProps {
  project: RailProject;
  onNewWorktree: () => void;
  /** show the hidden ones again */
  onShowHidden: () => void;
  onClose: () => void;
}

export function WorktreesDialog(props: WorktreesDialogProps): React.JSX.Element {
  const { t } = useTranslation();
  const { project } = props;
  const hidden = new Set(project.hiddenWorktrees.map(pathKey));
  // a bare repository's own entry is its git dir, not a folder anybody works in
  const all = (project.worktrees ?? []).filter((w) => !w.bare);
  const seen = all.filter((w) => !hidden.has(pathKey(w.path)));
  const left = all.length - seen.length;

  // THE KEYBOARD STAYS IN THE WINDOW. The row it was on can go (hidden here, or
  // removed), and the browser then puts it on the page behind, where Escape does
  // not close this. It goes to the row that took the place, else the last one.
  const list = React.useRef<HTMLUListElement | null>(null);
  const on = React.useRef(-1);
  const paths = seen.map((w) => w.path).join('\n');
  React.useLayoutEffect(() => {
    const el = list.current;
    if (!el || on.current < 0 || el.ownerDocument.activeElement !== el.ownerDocument.body) return;
    const menus = [...el.querySelectorAll<HTMLElement>('[data-worktree-menu]')];
    menus[Math.min(on.current, menus.length - 1)]?.focus();
  }, [paths]);
  return (
    <ProjectDialogFrame
      testId="worktrees-dialog"
      title={t('worktrees.window.title', { project: project.name })}
      width={620}
      onCancel={props.onClose}
      buttons={
        <>
          {left > 0 && (
            <button type="button" data-worktrees-show-hidden onClick={props.onShowHidden} style={dialogButton}>
              {t('projects.showHidden', { count: left })}
            </button>
          )}
          <button type="button" data-worktrees-new onClick={props.onNewWorktree} style={dialogButton}>
            {t('worktrees.menu.new')}
          </button>
          <button type="button" data-autofocus data-worktrees-close onClick={props.onClose} style={dialogButton}>
            {t('worktrees.window.close')}
          </button>
        </>
      }
    >
      {project.worktrees === null ? (
        <div role="alert">{t('projects.unreadable')}</div>
      ) : (
        <ul ref={list} className="wt-list" data-worktrees-list={project.id}>
          {seen.map((w, i) => (
            <li key={w.path} onFocus={() => (on.current = i)}>
              <WorktreeRow project={project} info={w} />
            </li>
          ))}
        </ul>
      )}
    </ProjectDialogFrame>
  );
}
