// Application menu (P2-E9-01). Electron's DEFAULT menu registers accelerators
// in the browser process, ahead of the renderer — and two of them are hostile
// to a session host:
//
//   • Window > Close  = Ctrl/Cmd+W  — closes the WHOLE window, killing every
//     session in it. It also shadows the renderer's "close the focused
//     session" command, which is the one a user actually means.
//   • View > Reload   = Ctrl/Cmd+R  — reloads the renderer mid-session, tearing
//     down every terminal view and re-running the whole restore path.
//
// So we own the menu instead of inheriting it. Keyboard capability lives in the
// renderer's command registry (lib/commands.ts) — the menu exists for the
// things only the browser process can do, and deliberately claims no
// accelerator the registry wants.
//
// macOS needs a real menu for basic editing keys (Cmd+C/V/Z come FROM the menu
// there, unlike Windows/Linux where Chromium handles them natively), so the
// darwin template keeps the standard app + edit roles.
import type { BaseWindow, MenuItemConstructorOptions } from 'electron';

/** accelerators the renderer's command registry owns — never claim these */
export const RESERVED_ACCELERATORS = ['CommandOrControl+W', 'CommandOrControl+R'];

/**
 * Things the menu can ask the app to do.
 *
 * Optional, so the template stays pure data a test can build for any platform
 * without wiring. A menu item whose callback is absent is simply not added —
 * better a shorter Help menu than one with a dead entry in it.
 */
export interface MenuActions {
  /** manual "Check for updates…" (P2-E19-03) */
  checkForUpdates?: () => void;
  /**
   * Help > Report a Problem… (#815).
   *
   * Like `openFile` below, this does NOT do the work here: it delivers a
   * command id to the renderer, which owns the dialog. The menu and the palette
   * then reach one implementation rather than two that can drift.
   */
  reportProblem?: () => void;
  /**
   * Help > Feature request… (#1008).
   *
   * `reportProblem`'s arrangement exactly, for its reason: the dialog belongs
   * to the renderer and this delivers a command id, so the menu and the palette
   * reach one implementation rather than two that can drift.
   */
  featureRequest?: () => void;
  /**
   * Help > User Manual. `reportProblem`'s arrangement: the document viewer is
   * the renderer's, so this delivers a command id and the menu and the palette
   * are one implementation.
   */
  userManual?: () => void;
  /** Help ▸ What the Update Changed (issue 2260); absent = no upgrade changed anything here */
  whatChanged?: () => void;
  /**
   * File > Open File… (#569).
   *
   * Deliberately NOT "show a dialog here". The renderer already owns this
   * action end to end — `view.openFile` in the command registry picks a file
   * (which is also what GRANTS read scope for it) and opens the viewer where
   * the placement rule says. A menu item that re-implemented that sequence in
   * the browser process would be a second path to one action, and two paths to
   * one action is how they drift. So this fires the command the palette fires.
   *
   * `from` is the window the click came from — Electron hands it to every menu
   * click, and the app menu is SHARED with popped-out session windows, so a
   * click there must run in that window rather than in a main window nobody was
   * looking at (#569 review). Typed `BaseWindow` because that is what Electron
   * passes; the caller narrows.
   */
  openFile?: (from?: BaseWindow) => void;
  /**
   * File > Settings… (#908). The `openFile` arrangement exactly: the renderer
   * owns the Settings window (`view.settings`), so this delivers that command
   * id and takes the window the click came from for the same shared-menu
   * reason.
   */
  settings?: (from?: BaseWindow) => void;
}

export function buildMenuTemplate(
  platform: NodeJS.Platform,
  actions: MenuActions = {}
): MenuItemConstructorOptions[] {
  const isMac = platform === 'darwin';
  const template: MenuItemConstructorOptions[] = [];

  if (isMac) {
    // Cmd+Q / Hide / Services live here; without it macOS shows no app menu
    template.push({ role: 'appMenu' });
  }

  // FILE IS FIRST, to the left of View — where the owner asked for it and
  // where thirty years of desktop apps have put it (#569). §5.8 promises
  // capability is never out of reach: `Open file…` was in the palette all
  // along and nobody could find it, which is half of what #521 reports.
  //
  // BUILT FROM WHATEVER IS WIRED (#908), the Help menu's rule: gated on
  // `openFile` alone, a build that wired only Settings would lose it silently.
  const file: MenuItemConstructorOptions[] = [];
  if (actions.openFile) {
    file.push({
      label: 'Open File…',
      // SHOWN, NOT CLAIMED. `registerAccelerator: false` draws "Ctrl+O"
      // beside the item without the browser process taking the chord — the
      // renderer's command registry owns it instead (`view.openFile`).
      //
      // This is not a style choice. An application-menu accelerator is
      // consumed ahead of the page, and the hosted CLI binds `ctrl+o`
      // itself (`app:toggleTranscript`; it prints "ctrl+o to see" in its own
      // notices). Claiming it here would have switchboard answer the CLI's
      // own instruction with a file dialog — P7 broken in one keystroke, on
      // the one platform where it reaches the PTY.
      accelerator: 'CommandOrControl+O',
      registerAccelerator: false,
      click: (_item, from) => actions.openFile?.(from ?? undefined),
    });
  }
  if (actions.settings) {
    // The owner looked for Settings in the menu bar and it wasn't there (#908):
    // Ctrl+, and the palette can't be found by browsing.
    //
    // SHOWN, NOT CLAIMED, for Open File's reason: `Mod+,` belongs to the
    // registry (`view.settings`), which leaves it to a focused terminal.
    //
    // macOS convention puts Settings in the app menu. It stays HERE on every
    // platform: `role: 'appMenu'` takes no custom items, so honouring the
    // convention means hand-building that whole menu, and macOS is not a
    // shipped target yet. Revisit with the first mac build.
    file.push({
      label: 'Settings…',
      accelerator: 'CommandOrControl+,',
      registerAccelerator: false,
      click: (_item, from) => actions.settings?.(from ?? undefined),
    });
  }
  if (file.length > 0) {
    template.push({
      label: 'File',
      submenu: [
        ...file,
        // NO Exit on macOS: Quit lives in the app menu there, on Cmd+Q, and a
        // second one in File is a duplicate the platform does not have.
        ...(isMac
          ? []
          : ([
              { type: 'separator' },
              { role: 'quit', label: 'Exit' },
            ] as MenuItemConstructorOptions[])),
      ],
    });
  }

  if (isMac) {
    // Cmd+C / Cmd+V / Cmd+Z come FROM this menu on macOS — dropping it would
    // break copy-paste in the composer. After File, which is where macOS puts
    // it: App · File · Edit · View · Window · Help.
    template.push({ role: 'editMenu' });
  }

  template.push({
    label: 'View',
    submenu: [
      // NO Reload / Force Reload: a reload kills every hosted session's view.
      { role: 'toggleDevTools' },
      { type: 'separator' },
      // The accelerators are LABELS for what `window-zoom.ts` claims in
      // `before-input-event` (#1114): the stock `zoomIn` role shows and answers
      // Ctrl+Plus, a shifted key, which is why Ctrl+= did nothing. The claim
      // prevents the default, so the menu's own shortcut never also fires.
      { role: 'resetZoom', accelerator: 'CommandOrControl+0' },
      { role: 'zoomIn', accelerator: 'CommandOrControl+=' },
      { role: 'zoomOut', accelerator: 'CommandOrControl+-' },
      { type: 'separator' },
      { role: 'togglefullscreen' },
    ],
  });

  template.push({
    label: 'Window',
    submenu: isMac
      ? // NOT role:'windowMenu' — it would re-add Close on Cmd+W
        [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }]
      : [{ role: 'minimize' }],
  });

  // Help is in the menu as well as the palette because the menu is where every
  // desktop app has put it for thirty years, and §5.8's promise is that
  // capability is never out of reach — a user who has never opened the palette
  // still has to be able to ask.
  //
  // BUILT FROM WHATEVER EXISTS, rather than gated on one action. It used to be
  // `if (actions.checkForUpdates)` wrapping a one-item list, which quietly
  // meant a build wiring only the OTHER entry would have no Help menu at all.
  //
  // NO accelerator on any of these: the registry owns keys, and these are
  // once-in-a-while actions (`app-menu.test.ts` asserts the menu claims none of
  // the two the renderer needs).
  const help: MenuItemConstructorOptions[] = [];
  if (actions.userManual) {
    // FIRST, because it is the entry a new user opens Help looking for. No
    // ellipsis: it opens a document, it does not ask for anything first.
    help.push({ label: 'User Manual', click: () => actions.userManual?.() });
  }
  if (actions.whatChanged) {
    help.push({ label: 'What the Update Changed', click: () => actions.whatChanged?.() });
  }
  if (actions.checkForUpdates) {
    help.push({ label: 'Check for Updates…', click: () => actions.checkForUpdates?.() });
  }
  if (actions.reportProblem) {
    // ONE entry, not the two #815 first described ("Zip log files" / "Zip and
    // email log files"). The destination — GitHub issue, email, or just the zip
    // — is a choice INSIDE the dialog, alongside the subject and description it
    // collects, so two menu items would be two doors into one room.
    help.push({ label: 'Report a Problem…', click: () => actions.reportProblem?.() });
  }
  if (actions.featureRequest) {
    // Report a Problem's TWIN, and a separate entry rather than a third radio
    // inside that dialog (#1008). "Something is broken" and "I wish it did X"
    // are two different errands: one carries evidence and wants logs attached,
    // the other is a sentence someone thought of while using the app. Folding
    // them together would make every feature request collect a zip it has no
    // use for — and would hide the one under a heading that says the other.
    help.push({ label: 'Feature Request…', click: () => actions.featureRequest?.() });
  }
  if (help.length > 0) template.push({ label: 'Help', submenu: help });

  return template;
}

/**
 * Every accelerator this template registers, flattened — lets a test prove we
 * never take a key the command registry needs.
 */
export function acceleratorsIn(template: MenuItemConstructorOptions[]): string[] {
  const out: string[] = [];
  const walk = (items: MenuItemConstructorOptions[]): void => {
    for (const item of items) {
      if (item.accelerator) out.push(item.accelerator);
      const sub = item.submenu;
      if (Array.isArray(sub)) walk(sub);
    }
  };
  walk(template);
  return out;
}
