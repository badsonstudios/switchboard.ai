// Settings > PM sessions (issue 2143): everything about how a PM session runs a
// job. Words from GLOSSARY.md: always "worker session", never "worker" alone.
//
// Every control here is one key of `PmSettings` (`shared/pm.ts`), held by main
// and reached through `lib/pm-settings`; the playbook and the worker brief are
// files, read again whenever this page comes into view and whenever the window
// does, because they can be edited outside the app.
import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  AFTER_ENDING,
  AT_ONCE_MAX,
  AT_ONCE_MIN,
  BOARD_LAYOUTS,
  MERGE_POLICIES,
  QA_MODES,
  QA_ROUNDS_MAX,
  SLOW_DOWN_MAX,
  SLOW_DOWN_MIN,
  type PmText,
  type WorkerMode,
} from '../../../../shared/pm';
import { AUTONOMY_MODES } from '../../../../shared/sessions';
import { autonomyDescription } from '../../lib/autonomy';
import { aiLook, getAisState } from '../../lib/ais-store';
import { askModelOffers, lastModelOffers, useAiOffers, type ModelOffer } from '../../lib/pm-model-offers';
import { ask, pmApi, usePmSettings } from '../../lib/pm-settings';
import { useWanted } from '../../lib/use-wanted';
import { SettingCheckbox, SettingsButton, itemListStyle } from './controls';
import { DefaultTemplateField } from './pm/DefaultTemplateField';
import { PmAiChoice } from './pm/PmAiChoice';
import { PmChoice } from './pm/PmChoice';
import { PmItem, pmNoteStyle, pmProblemStyle } from './pm/PmItem';
import { PmModelChoice } from './pm/PmModelChoice';
import { PmNumber, PmNumberPart } from './pm/PmNumber';
import { PmTextEditor } from './pm/PmTextEditor';
import { StageTemplatesField } from './pm/StageTemplatesField';

function Group(props: { title: string; first?: boolean; children: React.ReactNode }): React.JSX.Element {
  return (
    <div
      role="group"
      aria-label={props.title}
      style={{ ...itemListStyle, borderBlockStart: props.first ? undefined : '1px solid var(--border)' }}
    >
      <span data-select="none" style={{ fontSize: 13, fontWeight: 600 }}>{props.title}</span>
      {props.children}
    </div>
  );
}

export function PmSessionsSection(props: { shown: boolean }): React.JSX.Element {
  const { t } = useTranslation();
  const { shown } = props;
  const state = usePmSettings(shown);
  const { settings, save } = state;

  // ── the two files ─────────────────────────────────────────────────────────
  const [texts, setTexts] = React.useState<readonly PmText[]>([]);
  const [textsUnread, setTextsUnread] = React.useState(false);
  React.useEffect(() => {
    if (!shown) return;
    let alive = true;
    const read = (): void => {
      void ask(() => pmApi()?.getTexts?.()).then((got) => {
        if (!alive) return;
        if (got) setTexts(got);
        setTextsUnread(!got);
      });
    };
    read();
    // back from the editor the file was opened in
    window.addEventListener('focus', read);
    return () => {
      alive = false;
      window.removeEventListener('focus', read);
    };
  }, [shown]);
  const onFile = (file: PmText): void => setTexts((was) => was.map((x) => (x.key === file.key ? file : x)));

  // ── the models a running Claude session offers ────────────────────────────
  const [offers, setOffers] = React.useState<ModelOffer[] | null>(lastModelOffers);
  const [asking, setAsking] = React.useState(false);
  const alive = React.useRef(true);
  React.useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const look = React.useCallback(async (): Promise<void> => {
    setAsking(true);
    const got = await askModelOffers();
    if (!alive.current) return;
    setAsking(false);
    if (got) setOffers(got);
  }, []);
  React.useEffect(() => {
    if (shown) void look();
  }, [shown, look]);

  const workerModes: Array<{ value: WorkerMode; name: string; note?: string }> = [
    { value: 'same', name: t('pmSettings.workerMode.same') },
    ...AUTONOMY_MODES.map((m) => ({ value: m, name: t(`autonomy.menu.name.${m}`), note: autonomyDescription(t, m) })),
  ];
  const ending = (key: 'whenDone' | 'whenFailed', title: string): React.JSX.Element => (
    <PmItem k={key} state={state} label={title} about={AFTER_ENDING.map((v) => t(`pmSettings.ending.${v}`)).join(' · ')}>
      <PmChoice
        field={key}
        label={title}
        options={AFTER_ENDING.map((v) => ({ value: v, name: t(`pmSettings.ending.${v}`) }))}
        value={settings?.[key]}
        onPick={(v) => save(key, v)}
      />
    </PmItem>
  );
  const workerOffers = useAiOffers(settings?.worker.ai);
  const lightOffers = useAiOffers(settings?.light.ai);
  const model = (key: 'pm'): React.JSX.Element => (
    <PmItem k={key} state={state} label={t(`pmSettings.models.${key}`)} blurb={t(`pmSettings.models.${key}Blurb`)}>
      <PmModelChoice
        field={key}
        name={t(`pmSettings.models.${key}`)}
        value={settings?.[key]}
        offers={offers}
        onPick={(v) => void save(key, v)}
      />
    </PmItem>
  );
  // ...and for a worker session, which can be on another AI (issue 2344)
  const workerModel = (key: 'worker' | 'light', own: ModelOffer[] | null | undefined): React.JSX.Element => {
    const name = t(`pmSettings.models.${key}`);
    const value = settings?.[key];
    const ai = value?.ai && aiLook(getAisState(), value.ai, '').name;
    return (
      <PmItem k={key} state={state} label={name} blurb={t(`pmSettings.models.${key}Blurb`)}>
        <PmAiChoice field={key} name={name} value={value} onPick={(v) => void save(key, v)} />
        <PmModelChoice
          field={key}
          name={name}
          value={value}
          offers={ai ? (own ?? null) : offers}
          {...(ai ? { ai } : {})}
          onPick={(v) => void save(key, v)}
        />
        {ai && own === null && (
          <span data-pm-no-ai-models={key} style={pmNoteStyle}>
            {t('workerAi.noModels', { ai })}
          </span>
        )}
      </PmItem>
    );
  };
  const { qa, slowDown } = settings ?? {};
  const [slowDownOn, pickSlowDown] = useWanted(slowDown?.on === true);
  const [sleepOn, pickSleep] = useWanted(settings?.sleepFinished === true);

  return (
    <div data-pm-settings={settings ? 'ready' : 'loading'}>
      {state.unreadable && !settings && (
        <p role="alert" data-pm-unreadable style={{ ...pmProblemStyle, margin: 0, padding: '14px 16px 0' }}>
          {t('pmSettings.unreadable')}
        </p>
      )}
      <Group title={t('pmSettings.group.run')} first>
        <PmItem k="atOnce" state={state} label={t('pmSettings.atOnce.title')} blurb={t('pmSettings.atOnce.blurb')}>
          <PmNumber
            field="atOnce"
            label={t('pmSettings.atOnce.title')}
            value={settings?.atOnce}
            min={AT_ONCE_MIN}
            max={AT_ONCE_MAX}
            onStore={(n) => save('atOnce', n)}
          />
        </PmItem>
        {model('pm')}
        {workerModel('worker', workerOffers)}
        {workerModel('light', lightOffers)}
        {!offers && (
          <div data-pm-no-models={asking ? 'asking' : 'none'} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span role="status" style={pmNoteStyle}>
              {t(asking ? 'pmSettings.models.asking' : 'pmSettings.models.none')}
            </span>
            <span style={{ flexShrink: 0 }}>
              <SettingsButton disabled={asking} onClick={() => void look()}>
                {t('pmSettings.models.again')}
              </SettingsButton>
            </span>
          </div>
        )}
        <PmItem k="workerMode" state={state} label={t('pmSettings.workerMode.title')} blurb={t('pmSettings.workerMode.blurb')}>
          <PmChoice
            field="workerMode"
            label={t('pmSettings.workerMode.title')}
            options={workerModes}
            value={settings?.workerMode}
            onPick={(v) => save('workerMode', v)}
          />
        </PmItem>
        <PmItem k="slowDown" state={state} label={t('pmSettings.slowDown.title')} blurb={t('pmSettings.slowDown.blurb')}>
          <SettingCheckbox
            field="slowDown.on"
            checked={slowDownOn}
            disabled={!slowDown}
            onChange={(on) => pickSlowDown(on, save('slowDown', { on }))}
          >
            {t('pmSettings.slowDown.check')}
          </SettingCheckbox>
          <PmNumberPart
            part="pm-slowDown-percent"
            field="slowDown.percent"
            label={t('pmSettings.slowDown.percentLabel')}
            before={t('pmSettings.slowDown.from')}
            after={t('pmSettings.slowDown.percent', { min: SLOW_DOWN_MIN, max: SLOW_DOWN_MAX })}
            value={slowDown?.percent}
            min={SLOW_DOWN_MIN}
            max={SLOW_DOWN_MAX}
            disabled={slowDown?.on !== true}
            onStore={async (percent) => (await save('slowDown', { percent }))?.percent}
          />
        </PmItem>
        <PmItem k="sleepFinished" state={state} label={t('pmSettings.sleepFinished.title')} blurb={t('pmSettings.sleepFinished.blurb')}>
          <SettingCheckbox
            field="sleepFinished"
            checked={sleepOn}
            disabled={!settings}
            onChange={(on) => pickSleep(on, save('sleepFinished', on))}
          >
            {t('pmSettings.sleepFinished.check')}
          </SettingCheckbox>
        </PmItem>
      </Group>

      <Group title={t('pmSettings.group.finish')}>
        <PmItem
          k="qa"
          state={state}
          label={t('pmSettings.qa.title')}
          about={QA_MODES.map((v) => t(`pmSettings.qa.${v}`)).join(' · ')}
        >
          <PmChoice
            field="qa.mode"
            label={t('pmSettings.qa.title')}
            options={QA_MODES.map((v) => ({ value: v, name: t(`pmSettings.qa.${v}`), note: t(`pmSettings.qa.${v}Note`) }))}
            value={qa?.mode}
            onPick={(mode) => save('qa', { mode })}
          />
          <PmNumberPart
            part="pm-qa-rounds"
            field="qa.maxRounds"
            label={t('pmSettings.qa.roundsLabel')}
            before={t('pmSettings.qa.rounds')}
            after={t('pmSettings.qa.roundsAfter', { min: 1, max: QA_ROUNDS_MAX })}
            value={qa?.maxRounds}
            min={1}
            max={QA_ROUNDS_MAX}
            onStore={async (maxRounds) => (await save('qa', { maxRounds }))?.maxRounds}
          />
        </PmItem>
        <PmItem k="mergePolicy" state={state} label={t('pmSettings.merge.title')} blurb={t('pmSettings.merge.blurb')}>
          <PmChoice
            field="mergePolicy"
            label={t('pmSettings.merge.title')}
            options={MERGE_POLICIES.map((v) => ({ value: v, name: t(`pmSettings.merge.${v}`) }))}
            value={settings?.mergePolicy}
            onPick={(v) => save('mergePolicy', v)}
          />
        </PmItem>
        {ending('whenDone', t('pmSettings.ending.done'))}
        {ending('whenFailed', t('pmSettings.ending.failed'))}
      </Group>

      <Group title={t('pmSettings.group.board')}>
        <StageTemplatesField state={state} />
        <DefaultTemplateField state={state} />
        <PmItem k="boardLayout" state={state} label={t('pmSettings.layout.title')} blurb={t('pmSettings.layout.blurb')}>
          <PmChoice
            field="boardLayout"
            label={t('pmSettings.layout.title')}
            options={BOARD_LAYOUTS.map((v) => ({ value: v, name: t(`pmSettings.layout.${v}`), note: t(`pmSettings.layout.${v}Note`) }))}
            value={settings?.boardLayout}
            onPick={(v) => save('boardLayout', v)}
          />
        </PmItem>
      </Group>

      <Group title={t('pmSettings.group.texts')}>
        {textsUnread && texts.length === 0 && (
          <span role="alert" data-pm-texts-unread style={pmProblemStyle}>
            {t('pmSettings.text.unread')}
          </span>
        )}
        {(['playbook', 'workerBrief'] as const).map((key) => (
          <PmTextEditor
            key={key}
            k={key}
            label={t(`pmSettings.text.${key}`)}
            blurb={t(`pmSettings.text.${key}Blurb`)}
            file={texts.find((x) => x.key === key) ?? null}
            onFile={onFile}
          />
        ))}
      </Group>
    </div>
  );
}
