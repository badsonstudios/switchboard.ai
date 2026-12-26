// The stage templates on the PM sessions page (issue 2143): add, delete and
// reorder here; the name and the stages of one are `StageTemplateRow`'s.
import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  BUILT_IN_STAGE_TEMPLATES,
  PM_SETTINGS_DEFAULTS,
  TEMPLATES_MAX,
  defaultTemplateOf,
  type StageTemplate,
} from '../../../../../shared/pm';
import { nativeConfirm } from '../../../lib/native-dialog';
import type { PmSettingsState } from '../../../lib/pm-settings';
import { SettingsButton } from '../controls';
import { PmItem } from './PmItem';
import { StageSnippet } from './StageSnippet';
import { StageTemplateRow } from './StageTemplateRow';

/** What a new template starts with: the shortest built-in one. */
const FRESH = BUILT_IN_STAGE_TEMPLATES[BUILT_IN_STAGE_TEMPLATES.length - 1].stages;

/** Room is kept for the built-in ones, so Reset can always bring them back. */
const OWN_MAX = TEMPLATES_MAX - BUILT_IN_STAGE_TEMPLATES.length;

/** `New template`, `New template 2`, ...: the first name nobody has. */
function freeNameFor(list: readonly StageTemplate[], nameOf: (n: number) => string): string {
  const taken = new Set(list.map((x) => x.name.toLowerCase()));
  let n = 1;
  while (taken.has(nameOf(n).toLowerCase())) n++;
  return nameOf(n);
}

const shippedOne = (id: string): StageTemplate | undefined => BUILT_IN_STAGE_TEMPLATES.find((b) => b.id === id);
/** Is this a built-in template, just as it came? */
const isShipped = (x: StageTemplate): boolean => JSON.stringify(x) === JSON.stringify(shippedOne(x.id));

export function StageTemplatesField(props: { state: PmSettingsState }): React.JSX.Element {
  const { t } = useTranslation();
  const { state } = props;
  const list = state.settings?.stageTemplates ?? PM_SETTINGS_DEFAULTS.stageTemplates;
  const [open, setOpen] = React.useState<ReadonlySet<string>>(new Set());
  /** goes up with Reset, which throws away an edit that was never stored */
  const [round, setRound] = React.useState(0);

  // THE LIST AS LAST ASKED FOR, not as last drawn: leaving a box stores the
  // template and the click that took you out of it can move or delete one, and
  // the second change must build on the first.
  const wanted = React.useRef(list);
  const held = React.useRef(list);
  held.current = list;
  /** changes main has not answered: until the last one is, `list` is behind */
  const inFlight = React.useRef(0);
  React.useEffect(() => {
    if (inFlight.current === 0) wanted.current = list;
  }, [list]);
  /** Reset takes the rows away, and what they still held goes with them */
  const dropping = React.useRef(false);
  React.useEffect(() => {
    dropping.current = false;
  }, [round]);
  const store = async (next: StageTemplate[]): Promise<void> => {
    if (dropping.current) return;
    wanted.current = next;
    inFlight.current++;
    const now = await state.save('stageTemplates', next);
    // refused or failed: the next change starts from what is held
    if (--inFlight.current === 0) wanted.current = now ?? held.current;
  };

  const listEl = React.useRef<HTMLDivElement | null>(null);
  const focusNext = React.useRef<{ id: string; on: 'name' | 'up' | 'down' | 'delete' } | null>(null);
  React.useLayoutEffect(() => {
    const want = focusNext.current;
    if (!want) return;
    const row = Array.from(listEl.current?.children ?? []).find((el) => el.getAttribute('data-pm-template') === want.id);
    if (!row) return; // a new one, not back from main yet
    focusNext.current = null;
    const at = (on: string): HTMLElement | null => row.querySelector<HTMLElement>(`[data-pm-template-${on}]`);
    const el = at(want.on);
    const usable = el && !(el as HTMLButtonElement).disabled ? el : at(want.on === 'up' ? 'down' : want.on === 'down' ? 'up' : 'toggle');
    usable?.focus();
    if (want.on === 'name') (el as HTMLInputElement | null)?.select();
  }, [list]);

  const add = (): void => {
    const now = wanted.current;
    const id = `own-${crypto.randomUUID()}`;
    const name = freeNameFor(now, (n) => (n === 1 ? t('pmSettings.templates.fresh') : t('pmSettings.templates.freshNumbered', { n })));
    focusNext.current = { id, on: 'name' };
    setOpen((was) => new Set(was).add(id));
    void store([...now, { id, name, stages: [...FRESH] }]);
  };
  const move = (id: string, by: -1 | 1): void => {
    const next = [...wanted.current];
    const i = next.findIndex((x) => x.id === id);
    if (i < 0 || i + by < 0 || i + by >= next.length) return;
    const [one] = next.splice(i, 1);
    next.splice(i + by, 0, one);
    focusNext.current = { id, on: by < 0 ? 'up' : 'down' };
    void store(next);
  };
  const remove = (template: StageTemplate): void => {
    // one as it came is a click away under Reset; anything else is the user's work
    if (!isShipped(template) && !nativeConfirm(t('pmSettings.templates.confirmDelete', { name: template.name }))) return;
    const i = wanted.current.findIndex((x) => x.id === template.id);
    const next = wanted.current.filter((x) => x.id !== template.id);
    if (next.length === 0) return;
    focusNext.current = { id: next[Math.min(Math.max(i, 0), next.length - 1)].id, on: 'delete' };
    void store(next);
  };

  return (
    <PmItem
      k="stageTemplates"
      state={state}
      label={t('pmSettings.templates.title')}
      blurb={t('pmSettings.templates.blurb')}
      resetLabel={t('pmSettings.templates.reset')}
      mayReset={() => {
        const edited = wanted.current.filter((x) => shippedOne(x.id) && !isShipped(x));
        return (
          edited.length === 0 ||
          nativeConfirm(t('pmSettings.templates.confirmReset', { names: edited.map((x) => x.name).join(', ') }))
        );
      }}
      onReset={() => {
        dropping.current = true;
        setRound((n) => n + 1);
      }}
    >
      <div ref={listEl} role="list" aria-label={t('pmSettings.templates.title')} style={{ display: 'grid', gap: 6 }}>
        {state.settings !== null &&
          list.map((template, i) => (
            <StageTemplateRow
              key={`${round}|${template.id}`}
              held={template}
              isDefault={state.settings !== null && defaultTemplateOf(state.settings).id === template.id}
              others={list}
              index={i}
              count={list.length}
              open={open.has(template.id)}
              onToggle={() =>
                setOpen((was) => {
                  const next = new Set(was);
                  if (!next.delete(template.id)) next.add(template.id);
                  return next;
                })
              }
              onStore={(next) => store(wanted.current.map((x) => (x.id === next.id ? next : x)))}
              onMove={(by) => move(template.id, by)}
              onDelete={() => remove(template)}
            />
          ))}
      </div>
      <div>
        <SettingsButton onClick={add} disabled={state.settings === null || list.filter((x) => !shippedOne(x.id)).length >= OWN_MAX}>
          {t('pmSettings.templates.add')}
        </SettingsButton>
      </div>
      <StageSnippet templates={list} />
    </PmItem>
  );
}
