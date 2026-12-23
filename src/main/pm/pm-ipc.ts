// The window's side of PM sessions (issue 2143).
//
//   pm:all              IN   every PM session's record (role, job, past jobs)
//   pm:setRole          IN   the switch on a session: (cardId, on)
//   pm:startJob         IN   hand a job to a running session: (cardId, JobRequest)
//   pm:create           IN   a job for a session that does not exist yet: (NewPmRequest)
//   pm:setAtOnce        IN   worker sessions at once, for the job that is running
//   pm:changed          OUT  one card's role or record moved (`PmChange`)
//
//   pm:getSettings / pm:setSettings / pm:resetSettings   IN   Settings > PM sessions
//   pm:settingsChanged  OUT  the settings, whole, after any change
//   pm:getTexts / pm:setText / pm:resetText              IN   the two Markdown files
//
// Asks answer `PmAnswer`: a code the window has words for, and a sentence.
// Settings answer the truth: what is held now, and what of the change was not
// taken. The rules are `PmSessions`' and `shared/pm.ts`'s; this is transport.
import { errorText } from '../../shared/error-text';
import {
  PM_SETTINGS_KEYS,
  PM_TEXTS,
  changePmSettings,
  isPmTextKey,
  resetPmSettings,
  type NewPmStart,
  type PmAnswer,
  type PmRecord,
  type PmSettings,
  type PmSettingsKey,
  type PmSettingsSave,
  type PmText,
  type PmTextSave,
} from '../../shared/pm';
import type { IpcBroker } from '../ipc/broker';
import type { Logger } from '../log/logger';
import type { PmSessions } from './pm-sessions';
import type { PmTexts } from './pm-texts';

export interface PmIpcDeps {
  broker: IpcBroker;
  pm: PmSessions;
  texts: PmTexts;
  store: { getPmSettings(): PmSettings; setPmSettings(next: PmSettings): PmSettings };
  /** tell the window the settings moved */
  pushSettings(settings: PmSettings): void;
  log: Logger;
}

export function registerPmIpc(deps: PmIpcDeps): void {
  const { broker, pm, texts, store, log } = deps;

  broker.handle('pm:all', (): PmRecord[] => pm.all());
  broker.handle('pm:setRole', (_e, cardId: unknown, on: unknown): PmAnswer => pm.setRole(cardId, on));
  broker.handle('pm:startJob', (_e, cardId: unknown, request: unknown): Promise<PmAnswer<{ jobId: string }>> =>
    pm.startJob(cardId, request)
  );
  broker.handle('pm:create', (_e, request: unknown): Promise<PmAnswer<NewPmStart>> => pm.create(request));
  broker.handle('pm:setAtOnce', (_e, cardId: unknown, n: unknown): PmAnswer => pm.setAtOnce(cardId, n));

  const save = (next: PmSettings): PmSettings => {
    const held = store.setPmSettings(next);
    try {
      deps.pushSettings(held);
    } catch (err) {
      log.warn('pm: telling the window about its settings threw', { error: errorText(err) });
    }
    return held;
  };
  broker.handle('pm:getSettings', (): PmSettings => store.getPmSettings());
  broker.handle('pm:setSettings', (_e, patch: unknown): PmSettingsSave => {
    const { settings, refused } = changePmSettings(store.getPmSettings(), patch);
    if (refused.length > 0) log.warn('pm:setSettings: some settings were not usable and keep what they had', { refused });
    return { settings: save(settings), refused };
  });
  // no list = all of them; a list with nothing usable in it resets NOTHING
  broker.handle('pm:resetSettings', (_e, keys?: unknown): PmSettings => {
    if (keys === undefined || keys === null) return save(resetPmSettings(store.getPmSettings()));
    const named = Array.isArray(keys) ? PM_SETTINGS_KEYS.filter((k: PmSettingsKey) => (keys as unknown[]).includes(k)) : [];
    if (named.length === 0) {
      log.warn('pm:resetSettings refused: no setting it names exists');
      return store.getPmSettings();
    }
    return save(resetPmSettings(store.getPmSettings(), named));
  });

  broker.handle('pm:getTexts', (): PmText[] => PM_TEXTS.map((key) => texts.read(key)));
  broker.handle('pm:setText', (_e, key: unknown, text: unknown): PmTextSave | null => {
    if (!isPmTextKey(key)) return null;
    return { saved: texts.write(key, text), text: texts.read(key) };
  });
  broker.handle('pm:resetText', (_e, key: unknown): PmTextSave | null => {
    if (!isPmTextKey(key)) return null;
    return { saved: texts.reset(key), text: texts.read(key) };
  });
}
