// The window's side of PM sessions (issue 2143).
//
//   pm:all              IN   every PM's record (its jobs, open and past)
//   pm:firstMessage     IN   what the user typed to a PM that has not started: (cardId, text)
//   pm:handOver         IN   a plain session's conversation as a message for the PM: (live session id)
//   pm:setAtOnce        IN   worker sessions at once, for this PM
//   pm:control          IN   Pause, Resume or Stop one PM's work: (cardId, JobControl)
//   pm:controlProject   IN   the same for every PM of a project: (projectId, JobControl)
//   pm:add              IN   + PM (issue 2352): (projectId, NewPm)
//   pm:make / pm:unmake / pm:remove   IN   a session's role, or the PM itself (issue 2380): (cardId)
//   pm:changed          OUT  one card's role or record moved (`PmChange`)
//
//   pm:getSettings / pm:setSettings / pm:resetSettings   IN   Settings > PM sessions
//   pm:settingsChanged  OUT  the settings, whole, after any change
//   pm:getTexts / pm:setText / pm:resetText              IN   the two Markdown files
//   pm:openText         IN   one of them in the user's editor, or in its folder: (key, where)
//
//   pm:getRules / pm:setRules / pm:openRules   IN   a project's rules file, by project id (issue 2145)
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
  type FirstMessage,
  type HandOver,
  type PmAnswer,
  type PmRecord,
  type PmSettings,
  type PmSettingsKey,
  type PmSettingsSave,
  type PmText,
  type PmTextOpened,
  type PmTextSave,
} from '../../shared/pm';
import type { PmRulesFile, PmRulesSave } from '../../shared/pm-rules';
import type { IpcBroker } from '../ipc/broker';
import type { Logger } from '../log/logger';
import { handOver, type HandOverDeps } from './hand-over';
import type { PmSessions } from './pm-sessions';
import type { ProjectPms } from './project-pm';
import type { PmRulesFiles } from './pm-rules-file';
import type { PmTexts } from './pm-texts';

export interface PmIpcDeps {
  broker: IpcBroker;
  pm: PmSessions;
  pms: Pick<ProjectPms, 'add' | 'make' | 'unmake' | 'remove'>;
  texts: PmTexts;
  rules: PmRulesFiles;
  handOver: HandOverDeps;
  store: { getPmSettings(): PmSettings; setPmSettings(next: PmSettings): PmSettings };
  /** tell the window the settings moved */
  pushSettings(settings: PmSettings): void;
  /** show a file outside the app; false when no editor could be found */
  openFile(file: string, where: 'editor' | 'folder'): boolean;
  log: Logger;
}

export function registerPmIpc(deps: PmIpcDeps): void {
  const { broker, pm, texts, rules, store, log } = deps;

  broker.handle('pm:all', (): PmRecord[] => pm.all());
  broker.handle('pm:firstMessage', async (_e, cardId: unknown, text: unknown): Promise<PmAnswer<FirstMessage>> =>
    // whether its AI is signed in may have to be looked at again (issue 2345)
    (await pm.aiRefusal(cardId)) ?? pm.firstMessage(cardId, text)
  );
  broker.handle('pm:handOver', (_e, asked: unknown): HandOver => {
    const sessionId = typeof asked === 'string' ? asked : '';
    try {
      const made = handOver(deps.handOver, sessionId);
      log.info('pm: a conversation for the PM', { sessionId, ...(made.ok ? { chars: made.text.length } : { refused: made.reason }) });
      return made;
    } catch (err) {
      log.warn('pm:handOver threw', { sessionId, error: errorText(err) });
      return { ok: false, reason: 'unreadable' };
    }
  });
  broker.handle('pm:setAtOnce', (_e, cardId: unknown, n: unknown): PmAnswer => pm.setAtOnce(cardId, n));
  broker.handle('pm:control', (_e, cardId: unknown, what: unknown) => pm.control(cardId, what));
  broker.handle('pm:controlProject', (_e, projectId: unknown, what: unknown) => pm.controlProject(projectId, what));
  broker.handle('pm:add', (_e, projectId: unknown, ask: unknown): Promise<PmAnswer<{ cardId: string }>> => deps.pms.add(projectId, ask));
  broker.handle('pm:make', (_e, cardId: unknown): Promise<PmAnswer> => deps.pms.make(cardId));
  broker.handle('pm:unmake', (_e, cardId: unknown): PmAnswer => deps.pms.unmake(cardId));
  broker.handle('pm:remove', (_e, cardId: unknown): PmAnswer => deps.pms.remove(cardId));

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
  broker.handle('pm:setText', (_e, key: unknown, text: unknown, seen?: unknown): PmTextSave | null =>
    isPmTextKey(key) ? texts.change(key, { text }, seen) : null
  );
  broker.handle('pm:resetText', (_e, key: unknown, seen?: unknown): PmTextSave | null =>
    isPmTextKey(key) ? texts.change(key, 'shipped', seen) : null
  );
  // by PROJECT, never by path: only a project the user has open has a file here
  broker.handle('pm:getRules', (_e, projectId: unknown): PmRulesFile | null => rules.read(projectId));
  broker.handle('pm:setRules', (_e, projectId: unknown, next: unknown, seen: unknown): PmRulesSave | null =>
    rules.change(projectId, next, seen)
  );
  broker.handle('pm:openRules', (_e, projectId: unknown, where: unknown): PmTextOpened => {
    const file = rules.fileFor(projectId);
    if (!file) return 'no-file';
    return deps.openFile(file, where === 'folder' ? 'folder' : 'editor') ? 'opened' : 'no-editor';
  });

  // by KEY, never by path: `editor:openFile` and `fs:reveal` are held to the
  // sessions' folders, and these two files are in the app's own
  broker.handle('pm:openText', (_e, key: unknown, where: unknown): PmTextOpened => {
    const file = isPmTextKey(key) ? texts.fileFor(key) : null;
    if (!file) return 'no-file';
    return deps.openFile(file, where === 'folder' ? 'folder' : 'editor') ? 'opened' : 'no-editor';
  });
}
