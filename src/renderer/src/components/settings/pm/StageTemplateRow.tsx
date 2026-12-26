// One stage template on the PM sessions page: its name and its stages, folded
// to one line until you open it.
//
// AN EDIT LIVES HERE UNTIL IT IS A TEMPLATE. Main takes the list of templates
// whole or not at all, so one with a nameless stage would hold up every other
// change on the list. `templateProblem` says what is wrong, the reason is shown
// here, and nothing is stored until it is right. Stored when you leave a box or
// press a button, not on every key.
import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  STAGES_MAX,
  STAGES_MIN,
  STAGE_NAME_MAX,
  TEMPLATE_NAME_MAX,
  lineOf,
  templateProblem,
  type StageTemplate,
  type TemplateProblem,
} from '../../../../../shared/pm';
import { pmProblemStyle } from './PmItem';

export const rowButton: React.CSSProperties = {
  background: 'var(--chip)',
  color: 'var(--text)',
  border: '1px solid var(--border)',
  borderRadius: 'var(--radius-chip)',
  padding: '2px 7px',
  fontFamily: 'var(--font-ui)',
  fontSize: 11,
  cursor: 'pointer',
  flexShrink: 0,
};
/** Greyed by its ink, not by fading the box: a fade is a contrast cut (`opacity-dims.test.ts`). */
export const deadRowButton: React.CSSProperties = { ...rowButton, color: 'var(--muted)', cursor: 'default' };

const box: React.CSSProperties = {
  flex: '1 1 auto',
  minInlineSize: 0,
  background: 'var(--panel2)',
  color: 'var(--text)',
  border: '1px solid var(--control-edge)',
  borderRadius: 6,
  padding: '3px 7px',
  fontFamily: 'var(--font-ui)',
  fontSize: 11.5,
};

interface Row {
  id: number;
  text: string;
}
interface Edit {
  name: string;
  stages: Row[];
}

/** Which boxes a problem is about: the name, or the stages at these places. */
function faultOf(problem: TemplateProblem | null, stages: readonly string[]): { name: boolean; stages: Set<number> } {
  const at = new Set<number>();
  if (problem === 'empty-stage') stages.forEach((s, i) => void (s === '' && at.add(i)));
  if (problem === 'stage-too-long') stages.forEach((s, i) => void (s.length > STAGE_NAME_MAX && at.add(i)));
  if (problem === 'repeated-stage') {
    const low = stages.map((s) => s.toLowerCase());
    low.forEach((s, i) => void (low.indexOf(s) < i && at.add(i)));
  }
  return { name: problem === 'no-name' || problem === 'name-taken' || problem === 'name-too-long', stages: at };
}

const same = (a: StageTemplate, b: StageTemplate): boolean => JSON.stringify(a) === JSON.stringify(b);

export function StageTemplateRow(props: {
  held: StageTemplate;
  /** the one a project is on that picked no other (issue 2248) */
  isDefault: boolean;
  others: readonly StageTemplate[];
  index: number;
  count: number;
  open: boolean;
  onToggle: () => void;
  /** store it; resolves once main has answered */
  onStore: (next: StageTemplate) => Promise<void>;
  onMove: (by: -1 | 1) => void;
  onDelete: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { held, others, index, count } = props;
  const nextId = React.useRef(0);
  const rowsOf = (stages: readonly string[]): Row[] => stages.map((text) => ({ id: nextId.current++, text }));
  const [edit, setEditState] = React.useState<Edit>(() => ({ name: held.name, stages: rowsOf(held.stages) }));
  const asTemplate = (e: Edit): StageTemplate => ({
    id: held.id,
    // as main cleans it, or its answer would not look like what was sent
    name: lineOf(e.name, 400),
    stages: e.stages.map((s) => lineOf(s.text, 400)),
  });

  // the edit as it is NOW, for a blur that follows a keystroke, and for the
  // window closing, which fires no blur at all
  const latest = React.useRef({ edit, held, others, onStore: props.onStore });
  latest.current = { edit: latest.current.edit, held, others, onStore: props.onStore };
  const setEdit = (next: Edit): void => {
    latest.current.edit = next;
    setEditState(next);
  };
  /** the held template back, in the rows that are there: the keyboard may be in one */
  const showHeld = (): void => {
    const rows = latest.current.edit.stages;
    setEdit({ name: held.name, stages: held.stages.map((text, i) => ({ id: rows[i]?.id ?? nextId.current++, text })) });
  };
  /** changed by the user since it was last stored */
  const touched = React.useRef(false);

  /** what was handed to main since the two last agreed: coming back, each is our own echo */
  const sent = React.useRef(new Set<string>());
  /** the last one main has not answered yet: until then it, not `held`, is what is stored */
  const pending = React.useRef<string | null>(null);
  const heldKey = JSON.stringify(held);
  React.useEffect(() => {
    if (same(asTemplate(latest.current.edit), held)) {
      sent.current.clear();
      return;
    }
    // our own echo, and you have typed on since: yours stays
    if (sent.current.has(heldKey)) return;
    touched.current = false;
    showHeld();
    // `heldKey` IS `held`, by value: main sends a new object with every answer
  }, [heldKey]);

  const commit = React.useCallback((): void => {
    if (!touched.current) return;
    const now = latest.current;
    const next = asTemplate(now.edit);
    // shown as it is kept: without the spaces around it
    setEdit({ name: next.name, stages: now.edit.stages.map((s, i) => ({ ...s, text: next.stages[i] })) });
    const key = JSON.stringify(next);
    if (key === (pending.current ?? JSON.stringify(now.held))) {
      touched.current = false;
      return;
    }
    if (templateProblem(next, now.others) !== null) return;
    touched.current = false;
    sent.current.add(key);
    pending.current = key;
    void now.onStore(next).then(() => {
      if (pending.current === key) pending.current = null;
    });
  }, [held.id]);
  React.useEffect(() => {
    return commit;
  }, [commit]);

  // where the keyboard goes when a button took itself away or greyed itself
  const listEl = React.useRef<HTMLDivElement | null>(null);
  const focusNext = React.useRef<{ id: number; on: 'box' | 'up' | 'down' | 'remove' } | null>(null);
  React.useLayoutEffect(() => {
    const want = focusNext.current;
    if (!want) return;
    focusNext.current = null;
    const row = listEl.current?.querySelector(`[data-pm-stage-key="${want.id}"]`);
    const at = (on: string): HTMLElement | null | undefined => row?.querySelector<HTMLElement>(`[data-pm-stage-${on}]`);
    const el = at(want.on);
    (el && !(el as HTMLButtonElement).disabled ? el : at(want.on === 'up' ? 'down' : want.on === 'down' ? 'up' : 'box'))?.focus();
  });

  const type = (next: Edit): void => {
    touched.current = true;
    setEdit(next);
  };
  const change = (next: Edit): void => {
    type(next);
    commit();
  };
  const moveStage = (i: number, by: -1 | 1): void => {
    const stages = [...edit.stages];
    const [row] = stages.splice(i, 1);
    stages.splice(i + by, 0, row);
    focusNext.current = { id: row.id, on: by < 0 ? 'up' : 'down' };
    change({ ...edit, stages });
  };
  const removeStage = (i: number): void => {
    const stages = edit.stages.filter((_, n) => n !== i);
    const near = stages[Math.min(i, stages.length - 1)];
    if (near) focusNext.current = { id: near.id, on: 'remove' };
    change({ ...edit, stages });
  };
  const addStage = (): void => {
    // before the last one, which is where a Done item stands
    const row: Row = { id: nextId.current++, text: '' };
    const stages = [...edit.stages];
    stages.splice(Math.max(0, stages.length - 1), 0, row);
    focusNext.current = { id: row.id, on: 'box' };
    change({ ...edit, stages });
  };

  const now = asTemplate(edit);
  const problem = templateProblem(now, others);
  const fault = faultOf(problem, now.stages);
  const nameEl = React.useRef<HTMLInputElement | null>(null);
  const bodyId = React.useId();
  const problemId = React.useId();
  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    e.preventDefault();
    commit();
  };
  return (
    <div
      role="listitem"
      data-pm-template={held.id}
      style={{ border: '1px solid var(--border)', borderRadius: 6, padding: '6px 8px', display: 'grid', gap: 8 }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        <button
          type="button"
          data-pm-template-toggle
          aria-expanded={props.open}
          aria-controls={bodyId}
          onClick={props.onToggle}
          style={{
            flex: '1 1 auto',
            minInlineSize: 0,
            display: 'grid',
            gridTemplateColumns: 'auto 1fr',
            columnGap: 6,
            textAlign: 'start',
            background: 'none',
            border: 0,
            padding: '2px 0',
            color: 'var(--text)',
            fontFamily: 'var(--font-ui)',
            fontSize: 11.5,
            cursor: 'pointer',
          }}
        >
          <span aria-hidden="true">{t(props.open ? 'pmSettings.templates.openIcon' : 'pmSettings.templates.closedIcon')}</span>
          <span style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
            {held.name}
            {props.isDefault && (
              <span data-pm-template-default style={{ fontWeight: 400, color: 'var(--muted)' }}>
                {t('pmSettings.templates.isDefault')}
              </span>
            )}
            {problem && (
              <span data-pm-template-unsaved style={{ fontWeight: 400, color: 'var(--status-crashed-ink)' }}>
                {t('pmSettings.templates.unsaved')}
              </span>
            )}
          </span>
          <span />
          <span data-pm-template-trail style={{ fontSize: 11, color: 'var(--muted)', overflowWrap: 'anywhere' }}>
            {held.stages.join(t('pmSettings.templates.then'))}
          </span>
        </button>
        <button
          type="button"
          data-pm-template-up
          disabled={index === 0}
          aria-label={t('pmSettings.templates.moveUp', { name: held.name })}
          title={t('pmSettings.templates.moveUp', { name: held.name })}
          onClick={() => props.onMove(-1)}
          style={index === 0 ? deadRowButton : rowButton}
        >
          {t('quickPhrases.upIcon')}
        </button>
        <button
          type="button"
          data-pm-template-down
          disabled={index === count - 1}
          aria-label={t('pmSettings.templates.moveDown', { name: held.name })}
          title={t('pmSettings.templates.moveDown', { name: held.name })}
          onClick={() => props.onMove(1)}
          style={index === count - 1 ? deadRowButton : rowButton}
        >
          {t('quickPhrases.downIcon')}
        </button>
        <button
          type="button"
          data-pm-template-delete
          disabled={count === 1}
          aria-label={t('pmSettings.templates.delete', { name: held.name })}
          title={t(count === 1 ? 'pmSettings.templates.lastOne' : 'pmSettings.templates.delete', { name: held.name })}
          onClick={props.onDelete}
          style={count === 1 ? deadRowButton : rowButton}
        >
          {t('quickPhrases.deleteIcon')}
        </button>
      </div>
      <div id={bodyId} hidden={!props.open}>
        <div style={{ display: 'grid', gap: 6 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5 }}>
            <span>{t('pmSettings.templates.name')}</span>
            <input
              ref={nameEl}
              data-pm-template-name
              type="text"
              value={edit.name}
              maxLength={TEMPLATE_NAME_MAX}
              aria-invalid={fault.name ? 'true' : undefined}
              aria-describedby={fault.name ? problemId : undefined}
              onChange={(e) => type({ ...edit, name: e.target.value })}
              onBlur={commit}
              onKeyDown={onKeyDown}
              style={box}
            />
          </label>
          <div ref={listEl} role="list" aria-label={t('pmSettings.templates.stagesOf', { name: held.name })} style={{ display: 'grid', gap: 4 }}>
            {edit.stages.map((s, i) => (
              <div key={s.id} role="listitem" data-pm-stage={i} data-pm-stage-key={s.id} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                <input
                  data-pm-stage-box
                  type="text"
                  value={s.text}
                  maxLength={STAGE_NAME_MAX}
                  aria-label={t('pmSettings.templates.stageLabel', { n: i + 1 })}
                  aria-invalid={fault.stages.has(i) ? 'true' : undefined}
                  aria-describedby={fault.stages.has(i) ? problemId : undefined}
                  placeholder={t('pmSettings.templates.stagePlaceholder')}
                  onChange={(e) => {
                    const stages = edit.stages.map((r) => (r.id === s.id ? { ...r, text: e.target.value } : r));
                    type({ ...edit, stages });
                  }}
                  onBlur={commit}
                  onKeyDown={onKeyDown}
                  style={box}
                />
                <button
                  type="button"
                  data-pm-stage-up
                  disabled={i === 0}
                  aria-label={t('pmSettings.templates.moveUp', { name: s.text.trim() || t('pmSettings.templates.stageLabel', { n: i + 1 }) })}
                  title={t('pmSettings.templates.moveUp', { name: s.text.trim() || t('pmSettings.templates.stageLabel', { n: i + 1 }) })}
                  onClick={() => moveStage(i, -1)}
                  style={i === 0 ? deadRowButton : rowButton}
                >
                  {t('quickPhrases.upIcon')}
                </button>
                <button
                  type="button"
                  data-pm-stage-down
                  disabled={i === edit.stages.length - 1}
                  aria-label={t('pmSettings.templates.moveDown', { name: s.text.trim() || t('pmSettings.templates.stageLabel', { n: i + 1 }) })}
                  title={t('pmSettings.templates.moveDown', { name: s.text.trim() || t('pmSettings.templates.stageLabel', { n: i + 1 }) })}
                  onClick={() => moveStage(i, 1)}
                  style={i === edit.stages.length - 1 ? deadRowButton : rowButton}
                >
                  {t('quickPhrases.downIcon')}
                </button>
                <button
                  type="button"
                  data-pm-stage-remove
                  aria-label={t('pmSettings.templates.removeStage', { name: s.text.trim() || t('pmSettings.templates.stageLabel', { n: i + 1 }) })}
                  title={t('pmSettings.templates.removeStage', { name: s.text.trim() || t('pmSettings.templates.stageLabel', { n: i + 1 }) })}
                  onClick={() => removeStage(i)}
                  style={rowButton}
                >
                  {t('quickPhrases.deleteIcon')}
                </button>
              </div>
            ))}
          </div>
          <div>
            <button type="button" data-pm-stage-add onClick={addStage} style={rowButton}>
              {t('pmSettings.templates.addStage')}
            </button>
          </div>
          {problem && (
            <>
            <span id={problemId} role="alert" data-pm-template-problem={problem} style={pmProblemStyle}>
              {t(`pmSettings.templates.problem.${problem}`, {
                nameMax: TEMPLATE_NAME_MAX,
                stageMax: STAGE_NAME_MAX,
                min: STAGES_MIN,
                max: STAGES_MAX,
              })}
            </span>
            <div>
              <button
                type="button"
                data-pm-template-undo
                onClick={() => {
                  touched.current = false;
                  showHeld();
                  nameEl.current?.focus();
                }}
                style={rowButton}
              >
                {t('pmSettings.templates.undo')}
              </button>
            </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
