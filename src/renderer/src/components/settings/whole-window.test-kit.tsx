// The whole Settings window for a test, with an answer behind every bridge, so
// that every section draws everything it has (issue 2191).
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { vi } from 'vitest';
import { pmDefaults, type PmText } from '../../../../shared/pm';
import type { AiListItem } from '../../../../shared/ais';
import type { PushConfig } from '../../../../shared/push';
import { builtinThemes } from '../../theme/builtin-themes';
import { SettingsDialog, type SettingsDialogProps } from '../SettingsDialog';

const AI: AiListItem = {
  kind: 'provider',
  entry: { id: 'claude-code', name: 'Claude Code' },
  providerId: 'claude-code',
  registered: true,
  detection: { installed: true, login: 'logged-out', probedAt: 1, version: '2.1.300' },
};
const text = (key: PmText['key']): PmText => ({ key, path: `/data/${key}.md`, text: `# ${key}`, builtIn: true });

/** A bridge call that answers `value`. */
const says = (value: unknown) => () => Promise.resolve(value);

/** Every bridge a section reads; `without` leaves some out. */
export function stubSettingsBridges(without: string[] = []): void {
  const all: Record<string, unknown> = {
    ais: {
      list: says([AI]),
      default: says({ id: 'claude-code', fellBack: false }),
      onChanged: () => () => undefined,
      custom: {},
    },
    files: { appLinkKinds: says(['vscode']), forgetAppLinkKind: says([]) },
    notifications: { getPrefs: says({}), setPrefs: (p: unknown) => Promise.resolve(p) },
    projects: { defaults: says({ worktreeRoot: 'D:/trees', defaultRoot: 'C:/trees' }), setDefaults: says(null) },
    sessions: { cards: says([]), folderDecisions: says([{ key: 'c:/a', folder: 'C:/a', use: true }]) },
    pm: {
      getSettings: says(pmDefaults()),
      getTexts: says([text('playbook'), text('workerBrief')]),
      onSettingsChanged: () => () => undefined,
    },
    testDisplay: {
      set: says(null),
      get: says({
        screens: [{ id: 1, number: 1, name: 'A', width: 1920, height: 1080, position: 'primary', primary: true }],
        saved: { kind: 'none' },
        noActivate: false,
        file: 'C:/x.env',
      }),
      onChanged: () => () => undefined,
    },
  };
  for (const key of without) delete all[key];
  (globalThis as { switchboard?: unknown }).switchboard = all;
}

export const pushConfig = (service: 'ntfy' | 'pushover'): PushConfig => ({
  prefs: { push: false, service, webhook: false },
  secrets: { 'ntfy.topic': false, 'pushover.token': false, 'pushover.user': false, 'webhook.url': false },
  storeAvailable: true,
});

export interface SettingsWindow {
  host: HTMLElement;
  onClose: ReturnType<typeof vi.fn>;
  render: (over?: Partial<SettingsDialogProps>) => Promise<void>;
  unmount: () => Promise<void>;
}

/** Lets the bridges' answers arrive and be drawn. */
export async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

export function settingsWindow(): SettingsWindow {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  const onClose = vi.fn();
  const no = (): void => undefined;
  let props: SettingsDialogProps = {
    open: true,
    onClose,
    pref: 'system',
    themes: builtinThemes,
    onTheme: no,
    lang: 'en',
    onLang: no,
    taskLabelSize: 'full',
    onSetTaskLabelSize: no,
    sessionsPlacement: 'left',
    onSetSessionsPlacement: no,
    workingLook: 'fill',
    onSetWorkingLook: no,
    contextMeter: 'percent',
    onSetContextMeter: no,
    quiet: { window: { start: '22:00', end: '07:00' }, active: false, heldCount: 0 },
    onSetQuietWindow: no,
    push: pushConfig('ntfy'),
    onSetPushPrefs: no,
    onSetPushSecret: no,
    onTestPush: () => Promise.resolve({ ok: true }),
    experimentalFork: false,
    onToggleExperimentalFork: no,
    dispatchRetire: 'linger',
    onSetDispatchRetire: no,
    autoCheckUpdates: true,
    onToggleAutoCheckUpdates: no,
    onToggleBetaUpdates: no,
    onToggleStatusPolling: no,
    perfCapture: false,
    onTogglePerfCapture: no,
    onRevealCapture: no,
    hasCapture: true,
  };
  return {
    host,
    onClose,
    render: async (over = {}) => {
      props = { ...props, ...over };
      act(() => root.render(<SettingsDialog {...props} />));
      await settle();
    },
    unmount: async () => {
      act(() => root.unmount());
      host.remove();
      await Promise.resolve();
    },
  };
}
