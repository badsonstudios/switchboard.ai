// ONE session menu, in three places (#1281).
//
// Right-clicking a session offers the same things wherever the session is
// drawn: its row in the list on the left, its pill or row on the strip across
// the top, and its tab in the workspace. #1168 made the first two one menu by
// holding two hand-written lists to the same answer in a test; the tab is the
// third place, and a third copy is how the next item gets added to one and
// forgotten in the others. So the ITEMS are built here, once, and each place
// only says what running one means there (the rail moves focus one way, the
// strip another, the tab opens a rename box in itself).
//
// The tab's menu is LONGER, not different: it is every item the lists offer,
// with the same words, the same dimming and the same tick, plus the things
// that are about the tab (pop out, close the others beside it) and two that
// the owner asked for on the tab (Duplicate, and Fork beside it). The lists
// stay the short menu the owner picked in #1168.
//
// The rules the lists already had, kept exactly:
//   * Rename is dimmed for a session that never started (#687): main declines
//     the write for a card it has no record of, and an item must never be
//     offered and then do nothing.
//   * "Mark as seen" is there only while there is something to mark (#1219).
//   * Move to group is ABSENT when it could do nothing — no groups, or a
//     session that never started. One item unavailable right now dims; a
//     whole set that can do nothing goes.
import { editorAvailable, openFolderInEditor } from './editor';
import {
  canCloseFinishedWorkers,
  closeFinishedWorkers,
  finishedWorkerIds,
  openStarterOf,
  startedByFor,
  starterIsOpen,
} from './started-sessions';
import { handToPmMenuItems } from './hand-to-pm';
import { pmMenuItems } from './pm-role';
import React from 'react';
import type { DockviewApi } from 'dockview-react';
import type { RailGroupMenuItem } from '../components/RailGroupMenu';
import type { RailGroup, RailSession } from '../model/types';
import type { ConversationHandle } from '../../../shared/sessions';

type Translate = (key: string, vars?: Record<string, unknown>) => string;

/** what the menu needs to know about the session it is for, read NOW */
export interface SessionMenuFacts {
  session: {
    id: string;
    title: string;
    status?: string;
    /** which AI it is on (issue 2143): only a Claude session can be a PM session */
    providerId?: string;
    groupId?: string;
    /** the conversation main says a start would reopen (#1694); absent = none yet */
    conversation?: ConversationHandle;
  };
  groups: readonly RailGroup[];
  pinned: boolean;
  /** finished, and nobody has looked (#1219) */
  finished: boolean;
  /** drawn in a project (#1637): its project places it, so no group moves */
  inProject?: boolean;
  /**
   * The popped-out window the menu is drawn in, when it is one (#1844): a
   * question the menu leads to is asked there, not behind it in the main one.
   */
  view?: Window;
}

/** what running each shared item means in the place the menu was opened */
export interface SessionMenuRuns {
  diff: () => void;
  rename: () => void;
  pin: () => void;
  close: () => void;
  seen: () => void;
  /** `here` = the session is already in that group: the caller decides what
   *  choosing it again does (nothing, or just handing focus back) */
  move: (groupId: string | null, here: boolean) => void;
  /**
   * Put this text on the clipboard (#1694), from the window the menu is drawn
   * in: Chromium refuses a write from a document without focus, and a
   * popped-out tab's menu is in its own window.
   */
  copy: (text: string) => void;
  /**
   * Put the keyboard back where the menu was opened from, for an item that
   * opens a form (issue 2143): the form hands focus back to whatever had it,
   * and a menu item is gone by then.
   */
  back?: () => void;
}

/**
 * Write `text` to the clipboard of `view`, the window the menu was drawn in.
 * Fail-open: a write the platform refuses leaves the clipboard as it was and
 * throws nothing into a click handler.
 */
export function copyText(view: Window, text: string): void {
  void view.navigator?.clipboard?.writeText(text).catch(() => {
    /* fail-open: the clipboard was untouched */
  });
}

/** the tooltip that says why there is no resume command */
const NO_COMMAND_KEY: Record<NonNullable<ConversationHandle['noCommand']>, string> = {
  ai: 'rail.menuResumeNoAi',
  folder: 'rail.menuResumeNoFolder',
  id: 'rail.menuResumeNoId',
  cmd: 'rail.menuResumeNoCmd',
};

/**
 * "Copy conversation ID" and "Copy resume command" (#1694). Both dimmed, with
 * the reason as a tooltip, for a session with no conversation yet; the command
 * also for an AI with no confirmed terminal form, or a folder that cannot be
 * written on one line. When offered, each tooltip shows what will be copied.
 */
export function conversationMenuItems(
  conversation: ConversationHandle | undefined,
  run: Pick<SessionMenuRuns, 'copy'>,
  t: Translate
): RailGroupMenuItem[] {
  const none = t('rail.menuNoConversation');
  const c = conversation;
  const command = c?.resumeCommand;
  return [
    {
      id: 'copy-id',
      label: t('rail.menuCopyId'),
      can: !!c,
      title: c ? c.id : none,
      run: () => {
        if (c) run.copy(c.id);
      },
    },
    {
      id: 'copy-resume',
      label: t('rail.menuCopyResume'),
      can: !!command,
      title: !c
        ? none
        : command
          ? t(c.shell === 'powershell' ? 'rail.menuResumeForPowerShell' : 'rail.menuResumeForPosix', { command })
          : t(NO_COMMAND_KEY[c.noCommand ?? 'ai']),
      run: () => {
        if (command) run.copy(command);
      },
    },
  ];
}

/** The menu the LISTS show (rail row, strip pill, strip row), in their order. */
export function sessionMenuItems(
  f: SessionMenuFacts,
  run: SessionMenuRuns,
  t: Translate
): RailGroupMenuItem[] {
  const s = f.session;
  const started = s.status !== 'not-started';
  // #1844: the sessions THIS one started that have reported or ended. Counted
  // when the menu opens; the item is absent for a session with none (every
  // ordinary session), for the reason "Mark as seen" is.
  // Pinned ones are not counted: they are kept, so the number is what closes.
  const finishedWorkers = canCloseFinishedWorkers() ? finishedWorkerIds(s.id, true).length : 0;
  // Issue 1821: the way to a worker's starter WITHOUT the mouse. The "started
  // by" line on the row is a click target inside the row's own button, so the
  // keyboard cannot land on it; this menu opens from the keyboard. Absent for
  // a session a person started; dimmed, with the reason, once the starter's
  // card is closed.
  const startedBy = startedByFor(s.id);
  const starterOpen = startedBy ? starterIsOpen(s.id) : false;
  return [
    { id: 'diff', label: t('rail.menuDiff'), can: true, run: run.diff },
    // #1608: needs only the card, so it is the same item in every list and
    // tab; dimmed when no editor is set up, rather than a click that does nothing
    { id: 'editor', label: t('editor.openFolder'), can: editorAvailable(), run: () => openFolderInEditor(s.id) },
    { id: 'rename', label: t('rail.menuRename'), can: started, run: run.rename },
    // the label says which way it will go — pinning a not-started card DOES
    // work (the pin set is renderer state), which is why it is not dimmed
    { id: 'pin', label: t(f.pinned ? 'rail.menuUnpin' : 'rail.menuPin'), can: true, run: run.pin },
    // #1694: the way out to a plain terminal — the CLI's own id and flag
    ...conversationMenuItems(s.conversation, run, t),
    ...(startedBy
      ? [
          {
            id: 'go-starter',
            label: t('started.goToStarter', { session: startedBy.name }),
            can: starterOpen,
            title: t(starterOpen ? 'started.goToStarterHint' : 'started.starterClosed'),
            run: () => void openStarterOf(s.id),
          },
        ]
      : []),
    // the PM's own item, and a plain session's way to its project's PM (issue 2259)
    ...[...pmMenuItems(s, t, f.view), ...handToPmMenuItems(s.id, t, f.view)].map((item) => ({
      ...item,
      run: () => {
        run.back?.();
        item.run();
      },
    })),
    { id: 'close', label: t('rail.menuClose'), can: true, run: run.close },
    ...(finishedWorkers > 0
      ? [
          {
            id: 'close-workers',
            label: t('started.closeFinished', { count: finishedWorkers }),
            can: true,
            title: t('started.closeFinishedHint'),
            run: () => closeFinishedWorkers(s.id, f.view),
          },
        ]
      : []),
    ...(f.finished ? [{ id: 'seen', label: t('rail.menuSeen'), can: true, run: run.seen }] : []),
    // one choice out of a known set: each of your groups, and none. The
    // current one is checked. Auto-groups are not here — their membership is
    // computed from the folder, so an entry for one would do nothing.
    ...(f.groups.length > 0 && started && !f.inProject
      ? [
          ...f.groups.map(
            (g, i): RailGroupMenuItem => ({
              id: `move:${g.id}`,
              label: g.name,
              can: true,
              checked: s.groupId === g.id,
              ...(i === 0 ? { heading: t('rail.menuMove') } : {}),
              run: () => run.move(g.id, s.groupId === g.id),
            })
          ),
          {
            id: 'move:none',
            label: t('strip.menuNoGroup'),
            can: true,
            checked: !s.groupId,
            run: () => run.move(null, !s.groupId),
          },
        ]
      : []),
  ];
}

/** what only a TAB's menu offers; an absent entry is one that can never apply */
export interface SessionTabExtras {
  /** a fresh session in the same folder; absent when the card has no folder */
  duplicate?: () => void;
  /** a new session that continues this conversation; absent unless the fork
   *  experiment is on AND the session has a conversation id to fork from */
  fork?: () => void;
  /** pop out, or come back: `poppedOut` says which the label offers */
  popOut: { poppedOut: boolean; run: () => void };
  /** absent when the card has no folder */
  copyPath?: () => void;
  reveal?: { platform: string | undefined; run: () => void };
  /** dimmed when the tab is alone in its group */
  closeOthers: { can: boolean; run: () => void };
}

/** "Explorer" on Windows, "Finder" on a Mac, "file manager" elsewhere */
export function revealLabelKey(platform: string | undefined): string {
  if (platform === 'win32') return 'tabMenu.revealWindows';
  if (platform === 'darwin') return 'tabMenu.revealMac';
  return 'tabMenu.revealOther';
}

/**
 * The menu a SESSION'S TAB shows. Every item of `sessionMenuItems`, untouched,
 * placed in the tab's order: what you do to the session first (rename,
 * duplicate, fork), then what the lists offer, then where its window is, then
 * its folder, and closing last.
 */
export function sessionTabMenuItems(
  f: SessionMenuFacts,
  run: SessionMenuRuns,
  x: SessionTabExtras,
  t: Translate
): RailGroupMenuItem[] {
  const shared = sessionMenuItems(f, run, t);
  const take = (id: string): RailGroupMenuItem[] => shared.filter((i) => i.id === id);
  const moves = shared.filter((i) => i.id.startsWith('move:'));
  /** the first item of a section draws a hairline above it */
  const section = (items: RailGroupMenuItem[]): RailGroupMenuItem[] =>
    items.map((item, i) => (i === 0 && item.heading === undefined ? { ...item, divider: true } : item));
  return [
    ...take('rename'),
    ...(x.duplicate
      ? [{ id: 'duplicate', label: t('tabMenu.duplicate'), can: true, run: x.duplicate }]
      : []),
    ...(x.fork ? [{ id: 'fork', label: t('tabMenu.fork'), can: true, run: x.fork }] : []),
    ...section([...take('diff'), ...take('editor'), ...take('pin'), ...take('seen'), ...take('go-starter')]),
    ...section(shared.filter((i) => i.id.startsWith('pm-'))),
    ...moves,
    ...section([
      {
        id: 'popout',
        label: t(x.popOut.poppedOut ? 'tabMenu.dockIn' : 'tabMenu.popOut'),
        can: true,
        run: x.popOut.run,
      },
    ]),
    ...section([
      ...(x.copyPath ? [{ id: 'copy-path', label: t('tabMenu.copyPath'), can: true, run: x.copyPath }] : []),
      // beside the folder's path: the conversation's id and how to reopen it
      ...take('copy-id'),
      ...take('copy-resume'),
      ...(x.reveal
        ? [{ id: 'reveal', label: t(revealLabelKey(x.reveal.platform)), can: true, run: x.reveal.run }]
        : []),
    ]),
    ...section([
      { id: 'close-others', label: t('tabMenu.closeOthers'), can: x.closeOthers.can, run: x.closeOthers.run },
      ...take('close'),
      ...take('close-workers'),
    ]),
  ];
}

/**
 * The short menu of a tab with no session behind it — a document, a diff, a
 * comparison. Nothing about sessions; `popOut` absent for a tab that has no
 * window of its own to go to.
 */
export function plainTabMenuItems(
  x: {
    close: () => void;
    closeOthers: { can: boolean; run: () => void };
    popOut?: { poppedOut: boolean; run: () => void };
  },
  t: Translate
): RailGroupMenuItem[] {
  return [
    { id: 'close', label: t('tabMenu.close'), can: true, run: x.close },
    { id: 'close-others', label: t('tabMenu.closeOthers'), can: x.closeOthers.can, run: x.closeOthers.run },
    ...(x.popOut
      ? [
          {
            id: 'popout',
            label: t(x.popOut.poppedOut ? 'tabMenu.dockIn' : 'tabMenu.popOut'),
            can: true,
            divider: true,
            run: x.popOut.run,
          },
        ]
      : []),
  ];
}

/**
 * What a TAB's menu can ask of the app (#1281). A workspace tab is drawn by
 * dockview from a component map handed over once, so it receives a panel's
 * props and nothing else; the gestures it shares with the lists (rename, open
 * changes, move, pin) are App's, and the naming step for a new session is the
 * grid's. Both reach it through this context, which flows into dockview's
 * portals — popped-out windows included — the way `EmptyWorkspaceActions` does.
 *
 * `null` outside a provider: the menu still opens, and an item that needs one
 * of these simply does nothing (fail-open; only unit fakes mount it bare).
 */
export interface SessionMenuActions {
  rename: (cardId: string, name: string) => void;
  diff: (session: RailSession) => void;
  moveToGroup: (cardId: string, groupId: string | null) => void;
  togglePin: (cardId: string) => void;
  /** the naming dialog every human new session goes through (#1282) */
  askName?: (
    folder: string,
    /** `duplicate`: the ⋯ menu's Duplicate, which starts at ask (#1804) */
    place: { into: DockviewApi['groups'][number] | null; groupId?: string; duplicate?: boolean }
  ) => Promise<void>;
  /**
   * The ONE close question every ✕ asks (#1728): today's plain confirm, or —
   * when this is the last session in a project worktree — the dialog that
   * offers to remove the worktree too. Asked in `inWindow` (a popped-out
   * tab's own window, #1214); `close` runs when the answer is Close.
   * Absent (unit fakes): the tab asks the plain confirm itself.
   */
  askToClose?: (cardId: string, title: string, inWindow: Window | undefined, close: () => void) => void;
  /**
   * The bulk closes' question (#1746): `question` (the plain bulk confirm), or
   * the dialog listing the worktrees closing all of `cardIds` would leave
   * empty. `close` closes them and returns the ids it really closed (a tab
   * gone meanwhile is not). Absent (unit fakes): the tab asks the plain
   * confirm itself.
   */
  askToCloseMany?: (
    cardIds: readonly string[],
    question: string,
    inWindow: Window | undefined,
    close: () => readonly string[]
  ) => void;
}

export const SessionMenuActionsContext = React.createContext<SessionMenuActions | null>(null);
