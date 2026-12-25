// A project group's heading in the sessions list, and the mark that closes it
// (#1801). Three looks, picked in Settings ▸ Appearance ▸ Project group style
// (`lib/project-group-style`); the measurements are the mockup's
// (`docs/img/1801-project-groups/project-groups-b-variants.html`).
//
// A DIVIDER, NOT A BOX. Nothing here frames or indents the project cards under
// it: a project card is already a box and so is each worktree inside it.
//
// The rail owns what a click, a drag and a menu choice mean. This file draws,
// and is used a second time by the Settings preview so the picker shows the
// real thing rather than a drawing of it.
import * as React from 'react';
import { ShowingMark } from './ShowingMark';
import { useTranslation } from 'react-i18next';
import { PROJECT_GROUP_NAME_MAX } from '../../../shared/project-groups';
import { approvalAttrs, approvalHint, NO_APPROVAL, type ApprovalWatch } from '../lib/approval-watch';
import { PROJECT_GROUP_LINE, type ProjectGroupStyle } from '../lib/project-group-style';

/** the dark ink on the B2 tab: the tab is the group's colour in either theme,
 *  and this is the palette's one "word written on an accent" ink */
const TAB_INK = 'var(--accent-ink-on-fill)';

const NAME: React.CSSProperties = {
  fontWeight: 700,
  fontSize: 10.5,
  letterSpacing: '0.09em',
  textTransform: 'uppercase',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  minInlineSize: 0,
};

export interface ProjectGroupHeaderProps {
  groupId: string;
  name: string;
  /** already decided: the group's colour, or grey with Group colours off */
  color: string;
  look: ProjectGroupStyle;
  collapsed: boolean;
  onToggle: () => void;
  /** member projects */
  projects: number;
  /** ...by id, for the marker that says one of them is on screen (issue 2252); a folded group hides their own */
  projectIds?: readonly string[];
  /** sessions in all of them */
  sessions: number;
  /** of those, how many need the user */
  need: number;
  /** the approval cue, for a folded group standing in for the rows it hides */
  approval?: ApprovalWatch;
  /** the hover text: the member projects and each one's count */
  hint?: string;
  /** the body's id, when the group has one to control (not in the preview) */
  controls?: string;
  onMenu?: (e: React.MouseEvent<HTMLElement>) => void;
  /** renaming in place */
  editing?: boolean;
  onRename?: (name: string) => void;
  /** `byKey`: ended with Enter or Escape, not by clicking away */
  onEditEnd?: (byKey: boolean) => void;
  onStartRename?: () => void;
  /** where a drag would land: a line above or below, or a ring for "joins this group" */
  drop?: 'before' | 'after' | 'into' | null;
  drag?: {
    onDragStart: (e: React.DragEvent<HTMLElement>) => void;
    onDragEnd: () => void;
    onDragOver: (e: React.DragEvent<HTMLElement>) => void;
    onDragLeave: (e: React.DragEvent<HTMLElement>) => void;
    onDrop: (e: React.DragEvent<HTMLElement>) => void;
  };
}

export function ProjectGroupHeader(props: ProjectGroupHeaderProps): React.JSX.Element {
  const { t } = useTranslation();
  const { color, look, collapsed } = props;
  const [draft, setDraft] = React.useState(props.name);
  React.useEffect(() => {
    if (props.editing) setDraft(props.name);
  }, [props.editing, props.name]);
  const approval = collapsed && props.approval ? props.approval : NO_APPROVAL;
  const commit = (byKey: boolean): void => {
    const name = draft.trim();
    props.onEditEnd?.(byKey);
    if (name && name !== props.name) props.onRename?.(name);
  };

  const chevron = (ink: string): React.JSX.Element => (
    <button
      type="button"
      className="rail-x"
      data-project-group-toggle={props.groupId}
      aria-expanded={!collapsed}
      {...(props.controls ? { 'aria-controls': props.controls } : {})}
      aria-label={t('projectGroups.toggle', { name: props.name })}
      onClick={(e) => {
        e.stopPropagation();
        props.onToggle();
      }}
      style={{
        fontSize: 8,
        inlineSize: 12,
        blockSize: 14,
        flexShrink: 0,
        color: ink,
        transform: collapsed ? 'rotate(-90deg)' : undefined,
      }}
    >
      {t('projects.caret')}
    </button>
  );

  const name = (ink: string): React.JSX.Element =>
    props.editing ? (
      <input
        autoFocus
        data-project-group-rename
        aria-label={t('projectGroups.rename')}
        value={draft}
        maxLength={PROJECT_GROUP_NAME_MAX}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => commit(false)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit(true);
          if (e.key === 'Escape') props.onEditEnd?.(true);
        }}
        style={{ font: 'inherit', fontSize: 11, minInlineSize: 0, inlineSize: '12em' }}
      />
    ) : (
      <span
        data-project-group-name
        onDoubleClick={(e) => {
          if (!props.onStartRename) return;
          e.stopPropagation();
          props.onStartRename();
        }}
        style={{ ...NAME, color: ink }}
      >
        {props.name}
      </span>
    );

  const line = (
    <span
      aria-hidden
      style={{
        flex: 1,
        minInlineSize: 10,
        blockSize: PROJECT_GROUP_LINE,
        borderRadius: look === 'rule' ? 2 : 0,
        background: color,
      }}
    />
  );

  /** the counts: folded says how much is hidden, open says how many sessions */
  const tail = (
    <span
      data-project-group-counts
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        flexShrink: 0,
        fontSize: 10.5,
        color: 'var(--muted)',
        whiteSpace: 'nowrap',
      }}
    >
      {collapsed && props.projectIds && <ShowingMark projects={props.projectIds} />}
      <span>
        {collapsed
          ? t('projectGroups.countsFolded', { projects: props.projects, sessions: props.sessions })
          : t('projectGroups.countsOpen', { sessions: props.sessions })}
      </span>
      {props.need > 0 && (
        <span data-project-group-need style={{ color: 'var(--status-needs-input-ink)' }}>
          {t('urgency.needYou', { n: props.need })}
        </span>
      )}
      {props.onMenu && (
        <button
          type="button"
          className="rail-x"
          data-project-group-menu
          title={t('projectGroups.menuButton')}
          aria-label={t('projectGroups.menuButton')}
          aria-haspopup="menu"
          onClick={(e) => {
            e.stopPropagation();
            props.onMenu?.(e);
          }}
          style={{ fontSize: 12, letterSpacing: 1 }}
        >
          {t('projects.moreIcon')}
        </button>
      )}
    </span>
  );

  const head: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    cursor: 'pointer',
    borderRadius: 5,
    position: 'relative',
    ...(props.drop === 'into' ? { boxShadow: 'inset 0 0 0 2px var(--status-working-ink)' } : {}),
    ...(look === 'bar'
      ? { gap: 0, padding: '5px 0', marginBlockEnd: 4 }
      : look === 'rule'
        ? { gap: 7, padding: '6px 4px', marginBlockEnd: 4 }
        : { gap: 7, padding: '5px 4px 3px' }),
  };

  return (
    <div data-project-group={props.groupId} data-project-group-look={look} data-project-group-folded={collapsed}>
      <div
        data-project-group-head
        {...approvalAttrs(approval)}
        // an approval waiting is said first, and the members are still listed
        title={
          approval.active ? [approvalHint(t, approval), props.hint].filter(Boolean).join('\n') : props.hint
        }
        draggable={!!props.drag && !props.editing}
        onDragStart={props.drag?.onDragStart}
        onDragEnd={props.drag?.onDragEnd}
        onDragOver={props.drag?.onDragOver}
        onDragLeave={props.drag?.onDragLeave}
        onDrop={props.drag?.onDrop}
        onClick={props.onToggle}
        onContextMenu={props.onMenu}
        style={head}
      >
        {(props.drop === 'before' || props.drop === 'after') && (
          <span
            aria-hidden
            data-project-group-drop-line={props.drop}
            style={{
              position: 'absolute',
              insetInline: 0,
              [props.drop === 'before' ? 'insetBlockStart' : 'insetBlockEnd']: -3,
              blockSize: 2,
              borderRadius: 1,
              background: 'var(--status-working-ink)',
              pointerEvents: 'none',
            }}
          />
        )}
        {look === 'bar' ? (
          <>
            <span
              data-project-group-tab
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                minInlineSize: 0,
                padding: '3px 9px 3px 6px',
                borderRadius: 5,
                background: color,
              }}
            >
              {chevron(TAB_INK)}
              {name(TAB_INK)}
            </span>
            {line}
            <span style={{ paddingInlineStart: 8, display: 'inline-flex' }}>{tail}</span>
          </>
        ) : look === 'rule' ? (
          <>
            {chevron('var(--muted)')}
            {name(color)}
            {line}
            {tail}
          </>
        ) : (
          <>
            {chevron('var(--muted)')}
            <span style={{ flex: 1, minInlineSize: 0, display: 'flex' }}>{name(color)}</span>
            {tail}
          </>
        )}
      </div>
      {look === 'bracket' &&
        (collapsed ? (
          <div
            aria-hidden
            data-project-group-under
            style={{ blockSize: PROJECT_GROUP_LINE, borderRadius: 2, marginBlockEnd: 9, background: color }}
          />
        ) : (
          <div
            aria-hidden
            data-project-group-cap
            style={{
              blockSize: 8,
              border: `${PROJECT_GROUP_LINE}px solid ${color}`,
              borderBlockEnd: 'none',
              borderRadius: '7px 7px 0 0',
              marginBlockEnd: 2,
            }}
          />
        ))}
      {look !== 'bracket' && collapsed && <div aria-hidden style={{ blockSize: 5 }} />}
    </div>
  );
}

/**
 * What closes an OPEN group, under its last project: the bar again, or the
 * bracket's foot. Also where a dragged card lands "after this group".
 */
export function ProjectGroupClose(props: {
  groupId: string;
  color: string;
  look: ProjectGroupStyle;
  drop?: boolean;
  onDragOver?: (e: React.DragEvent<HTMLElement>) => void;
  onDragLeave?: (e: React.DragEvent<HTMLElement>) => void;
  onDrop?: (e: React.DragEvent<HTMLElement>) => void;
}): React.JSX.Element {
  const { color, look } = props;
  return (
    <div
      aria-hidden
      data-project-group-close={props.groupId}
      onDragOver={props.onDragOver}
      onDragLeave={props.onDragLeave}
      onDrop={props.onDrop}
      // taller than the mark, so there is something to drop on
      style={{ paddingBlock: '3px 10px', marginBlockStart: look === 'bracket' ? -5 : -6, position: 'relative' }}
    >
      {look === 'bracket' ? (
        <div
          style={{
            blockSize: 8,
            border: `${PROJECT_GROUP_LINE}px solid ${color}`,
            borderBlockStart: 'none',
            borderRadius: '0 0 7px 7px',
          }}
        />
      ) : (
        <div
          style={{
            blockSize: PROJECT_GROUP_LINE,
            borderRadius: look === 'rule' ? 2 : '0 0 2px 2px',
            background: color,
          }}
        />
      )}
      {props.drop && (
        <span
          data-project-group-drop-line="end"
          style={{
            position: 'absolute',
            insetInline: 0,
            insetBlockEnd: 3,
            blockSize: 2,
            borderRadius: 1,
            background: 'var(--status-working-ink)',
            pointerEvents: 'none',
          }}
        />
      )}
    </div>
  );
}

/**
 * "New project group…": the name, asked for in a small box by the card the
 * menu was opened on. Enter makes the group, Escape or a click away does not.
 */
export function ProjectGroupNamePrompt(props: {
  x: number;
  y: number;
  onDone: (name: string | null) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [draft, setDraft] = React.useState('');
  const done = React.useRef(false);
  const finish = (name: string | null): void => {
    if (done.current) return;
    done.current = true;
    props.onDone(name);
  };
  return (
    <div
      // a small popover, not a modal: it takes no part in the dialog stack
      role="group"
      aria-label={t('projectGroups.newTitle')}
      data-project-group-new
      style={{
        position: 'fixed',
        insetInlineStart: props.x,
        insetBlockStart: props.y,
        zIndex: 60,
        display: 'grid',
        gap: 5,
        padding: 8,
        inlineSize: 220,
        background: 'var(--rail-card)',
        border: '1px solid var(--border)',
        borderRadius: 7,
        boxShadow: 'var(--group-lift)',
        fontSize: 11.5,
      }}
    >
      <span style={{ fontWeight: 600 }}>{t('projectGroups.newTitle')}</span>
      <input
        autoFocus
        data-project-group-new-name
        aria-label={t('projectGroups.newPlaceholder')}
        placeholder={t('projectGroups.newPlaceholder')}
        value={draft}
        maxLength={PROJECT_GROUP_NAME_MAX}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => finish(null)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') finish(draft.trim() || null);
          if (e.key === 'Escape') {
            e.stopPropagation();
            finish(null);
          }
        }}
        style={{ font: 'inherit', minInlineSize: 0 }}
      />
      <span style={{ fontSize: 10.5, color: 'var(--muted)' }}>{t('projectGroups.newHint')}</span>
    </div>
  );
}
