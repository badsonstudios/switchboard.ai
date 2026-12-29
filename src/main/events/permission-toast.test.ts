// P2-E14-04 — the routing behind an Allow/Deny toast.
//
// What only a unit test can cover: the button press itself. No harness can
// click a real OS notification, so the contract between "the OS said index 1"
// and "the CLI was told deny" is pinned here, and the e2e
// (`e2e/permission-toast.spec.ts`) proves the toast that carries those buttons
// is really built and really withdrawn.
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import type { Logger } from '../log/logger';
import {
  PermissionToasts,
  activationTag,
  toastActionsSupported,
  toastButtonActions,
  toastTag,
} from './permission-toast';
import type { ToastButton } from './permission-toast-text';
import { createMainI18n } from '../i18n';
import type { LanguageChoice, Translate } from '../../shared/i18n';
import { pseudolocalize } from '../../shared/i18n/pseudo';

// THE REAL TRANSLATOR, not a fake (#471): the labels are catalog keys, and a stub
// would not show a key that does not exist. What a toast SAYS, and which buttons
// a request gets, is `permission-toast-text.test.ts`.
//
// `lang` is a mutable module variable and `language` is a thunk over it, which
// is exactly how `main/index.ts` wires it: that is what lets the locale-switch
// block below flip languages between two calls with nothing to re-initialise.
let lang: LanguageChoice = 'en';
let t: Translate;
beforeAll(async () => {
  t = (await createMainI18n({ language: () => lang })).t;
});
// English unless a test says otherwise, so a locale left behind by one block
// cannot silently decide another one's assertions.
beforeEach(() => {
  lang = 'en';
});

/**
 * A real `Logger` whose four levels are spies, so the assertions below can read
 * `l.warn.mock.calls` while `PermissionToasts` receives the type it actually
 * declares — which is the point: the `as any` this replaced was suppressing the
 * argument check on every `toHaveBeenCalledWith` below, and those are now
 * checked against `Parameters<Logger['warn']>`.
 *
 * `child` is required by `Logger` and nothing in `permission-toast.ts` calls
 * it; returning the same object means a future chained logger would still
 * record into these spies rather than into a second, unwatched one.
 */
type MockLogger = Logger & {
  info: ReturnType<typeof vi.fn>;
  warn: ReturnType<typeof vi.fn>;
  error: ReturnType<typeof vi.fn>;
  debug: ReturnType<typeof vi.fn>;
};

function log(): MockLogger {
  const l: MockLogger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: () => l,
  };
  return l;
}

/**
 * vitest's asymmetric matchers are declared `any`. Same matcher, typed
 * `unknown`, so that `any` does not spread into the matcher around it —
 * identical object, identical matching, only the static type differs.
 */
const stringContaining = (str: string): unknown => expect.stringContaining(str);

/** a toast that records whether it was closed, standing in for `Notification` */
function fakeToast(): { close: ReturnType<typeof vi.fn> } {
  return { close: vi.fn() };
}

const ALLOW_DENY: readonly ToastButton[] = ['allow', 'deny'];
const OPEN_DENY: readonly ToastButton[] = ['open', 'deny'];

function harness(decide = vi.fn().mockReturnValue(true)) {
  const l = log();
  const reveal = vi.fn();
  const toasts = new PermissionToasts({ decide, reveal, log: l });
  return { toasts, decide, reveal, l };
}

describe('PermissionToasts — the button routing (P2-E14-04)', () => {
  it('button 0 allows and button 1 denies, on the app one decision path', () => {
    const { toasts, decide } = harness();
    toasts.track('req-a', fakeToast(), null, ALLOW_DENY);
    toasts.track('req-b', fakeToast(), null, ALLOW_DENY);
    toasts.press('req-a', 0);
    toasts.press('req-b', 1);
    expect(decide.mock.calls).toEqual([
      ['req-a', 'allow'],
      ['req-b', 'deny'],
    ]);
  });

  it('a press is read against the buttons THAT toast had (issue 2397)', () => {
    const { toasts, decide, reveal } = harness();
    const t = fakeToast();
    toasts.track('req-a', t, 'card-1', OPEN_DENY);
    toasts.press('req-a', 0);
    // the first button of this one opens the session, and allows nothing
    expect(decide).not.toHaveBeenCalled();
    expect(reveal).toHaveBeenCalledWith('card-1');
    expect(t.close).toHaveBeenCalledTimes(1);

    toasts.track('req-b', fakeToast(), 'card-1', OPEN_DENY);
    toasts.press('req-b', 1);
    expect(decide.mock.calls).toEqual([['req-b', 'deny']]);
  });

  it('a toast with no buttons, and one that is gone, decide nothing whatever is reported', () => {
    const { toasts, decide } = harness();
    toasts.track('req', fakeToast(), null, []);
    expect(toasts.press('req', 0)).toBe(false);
    expect(toasts.press('never shown', 0)).toBe(false);
    toasts.withdraw('req');
    expect(toasts.press('req', 0)).toBe(false);
    expect(decide).not.toHaveBeenCalled();
  });

  it('the answer goes to the request the toast showed, also with another one waiting', () => {
    const { toasts, decide } = harness();
    toasts.track('first', fakeToast(), null, ALLOW_DENY);
    toasts.withdraw('first'); // answered at the bar
    toasts.track('second', fakeToast(), null, OPEN_DENY);
    toasts.pressed('first', 0); // the press on the first one's Allow arrives late
    expect(decide).not.toHaveBeenCalled();
    expect(toasts.isLive('second')).toBe(true);
  });

  it('labels each button in the order it is pressed by', () => {
    expect(toastButtonActions(ALLOW_DENY, t)).toEqual([
      { type: 'button', text: 'Allow' },
      { type: 'button', text: 'Deny' },
    ]);
    expect(toastButtonActions(OPEN_DENY, t)).toEqual([
      { type: 'button', text: 'Open session' },
      { type: 'button', text: 'Deny' },
    ]);
  });

  it('an index this build never attached decides NOTHING', () => {
    const { toasts, decide, l } = harness();
    toasts.track('req', fakeToast(), null, ALLOW_DENY);
    expect(toasts.press('req', 2)).toBe(false);
    expect(toasts.press('req', -1)).toBe(false);
    expect(decide).not.toHaveBeenCalled();
    expect(l.warn).toHaveBeenCalledTimes(2);
  });

  it('deciding withdraws the toast it came from', () => {
    const { toasts } = harness();
    const t = fakeToast();
    toasts.track('req', t, null, ALLOW_DENY);
    toasts.press('req', 0);
    expect(t.close).toHaveBeenCalledTimes(1);
    expect(toasts.size).toBe(0);
  });

  it('a decision made ANYWHERE ELSE withdraws the toast (bar / Events / band)', () => {
    const { toasts, decide } = harness();
    const t = fakeToast();
    toasts.track('req', t, null, ALLOW_DENY);
    // this is what `onPermissionResolved` calls — no verdict of our own
    toasts.withdraw('req');
    expect(t.close).toHaveBeenCalledTimes(1);
    expect(decide).not.toHaveBeenCalled();
    // and it is idempotent: both routers fire, and teardown may fire again
    toasts.withdraw('req');
    expect(t.close).toHaveBeenCalledTimes(1);
  });

  it('a toast for a DEAD session decides nothing and logs instead of throwing', () => {
    // `decide` answers false when no router holds the request any more — a
    // session that exited, or a verdict that already landed elsewhere.
    const { toasts, l } = harness(vi.fn().mockReturnValue(false));
    const t = fakeToast();
    toasts.track('req', t, null, ALLOW_DENY);
    expect(() => toasts.press('req', 0)).not.toThrow();
    expect(toasts.press('req', 0)).toBe(false);
    expect(l.warn).toHaveBeenCalledWith(
      'a permission toast answered a request nobody is holding',
      expect.objectContaining({ requestId: 'req', decision: 'allow' })
    );
    // and it never claims a verdict landed — the withdrawal line is the only
    // `info` here, because the toast really did come down
    expect(l.info).not.toHaveBeenCalledWith(
      'permission decided from an OS toast',
      expect.anything()
    );
    expect(t.close).toHaveBeenCalled(); // the stale toast still goes away
  });

  it('a decide that THROWS is contained — an OS callback may not crash main', () => {
    const { toasts, l } = harness(
      vi.fn().mockImplementation(() => {
        throw new Error('router exploded');
      })
    );
    toasts.track('req', fakeToast(), null, ALLOW_DENY);
    expect(() => toasts.press('req', 1)).not.toThrow();
    expect(l.warn).toHaveBeenCalledWith(
      'a permission toast decision threw',
      expect.objectContaining({ error: stringContaining('router exploded') })
    );
  });

  it('a close() that throws does not cost the caller mid-decision', () => {
    const { toasts } = harness();
    toasts.track('req', {
      close: () => {
        throw new Error('already retired');
      },
    }, null, ALLOW_DENY);
    expect(() => toasts.withdraw('req')).not.toThrow();
    expect(toasts.size).toBe(0);
  });
});

describe('PermissionToasts — the click path', () => {
  it('a click REVEALS the card and never decides', () => {
    const { toasts, decide, reveal } = harness();
    const t = fakeToast();
    toasts.track('req', t, null, ALLOW_DENY);
    toasts.activate('req', 'card-7');
    expect(reveal).toHaveBeenCalledWith('card-7');
    // A click is how you dismiss a notification by reflex. Reflex must not be
    // able to grant a tool call.
    expect(decide).not.toHaveBeenCalled();
    expect(t.close).toHaveBeenCalled();
  });

  it('a reveal that throws is contained', () => {
    const l = log();
    const toasts = new PermissionToasts({
      decide: () => true,
      reveal: () => {
        throw new Error('window died');
      },
      log: l,
    });
    expect(() => toasts.activate('req', null)).not.toThrow();
    expect(l.warn).toHaveBeenCalledWith(
      'raising the window from a permission toast failed',
      expect.objectContaining({ requestId: 'req' })
    );
  });

  it('a second toast for the same request replaces the first', () => {
    const { toasts } = harness();
    const first = fakeToast();
    const second = fakeToast();
    toasts.track('req', first, null, ALLOW_DENY);
    toasts.track('req', second, null, ALLOW_DENY);
    expect(first.close).toHaveBeenCalledTimes(1);
    expect(toasts.size).toBe(1);
    toasts.withdraw('req');
    expect(second.close).toHaveBeenCalledTimes(1);
  });

  it('a toast is tracked until its REQUEST resolves, not until the OS closes it', () => {
    // Electron's docs: a Windows toast that times out emits `close` and then
    // lives on in the Action Center, where `close()` still removes it. So there
    // is no "the OS closed it, stop caring" path — the tracking is keyed to the
    // permission, and a verdict given at the bar long afterwards still reaches
    // the Action Center copy.
    const { toasts } = harness();
    const t = fakeToast();
    toasts.track('req', t, null, ALLOW_DENY);
    expect(toasts.size).toBe(1);
    toasts.withdraw('req');
    expect(t.close).toHaveBeenCalledTimes(1);
    expect(toasts.size).toBe(0);
  });

  it('withdrawAll takes every toast down (app quit)', () => {
    const { toasts } = harness();
    const a = fakeToast();
    const b = fakeToast();
    toasts.track('a', a, null, ALLOW_DENY);
    toasts.track('b', b, null, ALLOW_DENY);
    toasts.withdrawAll();
    expect(a.close).toHaveBeenCalled();
    expect(b.close).toHaveBeenCalled();
    expect(toasts.size).toBe(0);
  });
});

describe('toastActionsSupported — read off Electron 43 docs, not folklore', () => {
  it('macOS and Windows can carry buttons; Linux cannot', () => {
    expect(toastActionsSupported('darwin')).toBe(true);
    expect(toastActionsSupported('win32')).toBe(true);
    expect(toastActionsSupported('linux')).toBe(false);
    expect(toastActionsSupported('freebsd')).toBe(false);
  });
});

// The click path crosses main -> preload -> App, and no runtime test in this
// repo can reach it: a click on a real OS toast happens in the shell, and App
// is never mounted in a unit test (it is a 100vh shell over dockview — see
// `always-visible-notices.test.ts`, which reads App's source for exactly this
// reason). So the witness is the SOURCE TEXT, the established fallback here.
// Without it, `sessions:revealCard` could be deleted at any one of the three
// ends and everything would stay green while the only gesture a Linux user has
// stopped working.
describe('the click path is wired end to end (P2-E14-04)', () => {
  const read = (...p: string[]): string =>
    fs.readFileSync(path.join(__dirname, '..', '..', ...p), 'utf8');

  it('the channel is declared, or the broker would refuse main own push', () => {
    expect(read('shared', 'ipc', 'capabilities.ts')).toContain("'sessions:revealCard': 'sessions.read'");
  });

  it('the preload exposes it on that channel', () => {
    const preload = read('preload', 'index.ts');
    expect(preload).toContain('onRevealCard');
    expect(preload).toContain("ipcRenderer.on('sessions:revealCard'");
  });

  it('App subscribes and lands on the card, rather than merely raising a window', () => {
    const app = read('renderer', 'src', 'App.tsx');
    expect(app).toMatch(/onRevealCard\?\.\(\(r\) => \{[\s\S]{0,120}focusCard\(r\.cardId[,)]/);
    // ...at the question, which is on the conversation's tab (issue 2397)
    expect(app).toMatch(/focusCard\(r\.cardId, 'toast'\);[\s\S]{0,140}setPresentation\(r\.cardId, \{ view: DEFAULT_PANEL_ID \}\)/);
  });
});

// Main cannot be mounted in a unit test either, and this is the join the whole of
// issue 2397 hangs on: text and buttons from ONE request, at the moment of showing.
describe('the toast is made from the request it answers', () => {
  it('takes its text and its buttons from the same call, and tracks those buttons', () => {
    const main = fs.readFileSync(path.join(__dirname, '..', 'index.ts'), 'utf8');
    expect(main).toMatch(/const says = req \? permissionToastText\(req, i18n\.t\) : null;/);
    expect(main).toMatch(/const buttons = says && toastActionsSupported\(process\.platform\) \? says\.buttons : \[\];/);
    expect(main).toContain('body: says?.body ?? ctx.body,');
    expect(main).toContain('permissionToasts.track(requestId, toast, ctx.cardId ?? null, buttons);');
  });
});

describe('the buttons speak the user language (#471)', () => {
  it('translates each of them, in order', () => {
    lang = 'pseudo';
    const words = ['Open session', 'Deny', 'Allow'];
    expect(toastButtonActions(['open', 'deny', 'allow'], t).map((b) => b.text)).toEqual(words.map(pseudolocalize));
  });
});

// #675: a press in the Action Center arrives as a COM activation, a string
// Electron builds from its toast template (`type=action&action=<i>&tag=<tag>`,
// read out of electron.exe 43.1.1), not as an event on the toast object.
describe('PermissionToasts — a press from the Action Center (#675)', () => {
  const REQ = 'stream:6f1c0a52-7d0e-4c55-9d47-2a7c9c3e1b11:toolu_01ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const press = (index: number, req = REQ) => ({
    type: 'action',
    actionIndex: index,
    arguments: `type=action&action=${index}&tag=${toastTag(req)}`,
  });

  it('gives each request a short, stable tag Windows will accept', () => {
    expect(toastTag(REQ)).toBe(toastTag(REQ));
    expect(toastTag(REQ)).not.toBe(toastTag(REQ + 'x'));
    // a Windows toast Tag is at most 64 characters; the request id is longer
    expect(REQ.length).toBeGreaterThan(64);
    expect(toastTag(REQ).length).toBeLessThanOrEqual(64);
    expect(activationTag(`type=action&action=0&tag=${toastTag(REQ)}`)).toBe(toastTag(REQ));
    expect(activationTag('type=click')).toBeUndefined();
  });

  it('Allow and Deny from the Action Center reach the one decision path', () => {
    const { toasts, decide } = harness();
    toasts.track(REQ, fakeToast(), 'card-1', ALLOW_DENY);
    toasts.activated(press(0));
    expect(decide).toHaveBeenCalledWith(REQ, 'allow');
    toasts.track('other', fakeToast(), 'card-2', ALLOW_DENY);
    toasts.activated(press(1, 'other'));
    expect(decide).toHaveBeenCalledWith('other', 'deny');
  });

  it('a click on the body raises the card it was about, and decides nothing', () => {
    const { toasts, decide, reveal } = harness();
    toasts.track(REQ, fakeToast(), 'card-1', ALLOW_DENY);
    toasts.activated({ type: 'click', arguments: `type=click&tag=${toastTag(REQ)}` });
    expect(reveal).toHaveBeenCalledWith('card-1');
    expect(decide).not.toHaveBeenCalled();
  });

  it('one press reported twice is ONE verdict, and does not raise the window', () => {
    // Electron reports a press on a live toast to its object AND here
    const { toasts, decide, reveal } = harness();
    toasts.track(REQ, fakeToast(), 'card-1', ALLOW_DENY);
    toasts.press(REQ, 0); // the object's own 'action' got there first
    expect(toasts.isLive(REQ)).toBe(false);
    toasts.activated(press(0));
    expect(decide).toHaveBeenCalledTimes(1);
    expect(reveal).not.toHaveBeenCalled();
  });

  it('...and the other order: the Action Center report first, the object event second', () => {
    const { toasts, decide, reveal } = harness();
    toasts.track(REQ, fakeToast(), 'card-1', ALLOW_DENY);
    toasts.activated(press(1));
    toasts.pressed(REQ, 1);
    toasts.clicked(REQ);
    expect(decide).toHaveBeenCalledTimes(1);
    expect(decide).toHaveBeenCalledWith(REQ, 'deny');
    expect(reveal).not.toHaveBeenCalled();
  });

  it("ignores a toast that is not a permission toast (Electron's own tag)", () => {
    const { toasts, decide, reveal } = harness();
    toasts.activated({ type: 'click', arguments: 'type=click&tag=6b1d0d3e-0f5e-4a1e-9e1a-1f2b3c4d5e6f' });
    toasts.activated({ type: 'click', arguments: '' });
    expect(decide).not.toHaveBeenCalled();
    expect(reveal).not.toHaveBeenCalled();
  });

  it('a toast from an earlier run raises the app and decides nothing', () => {
    // its request died with that run; a cold start from the Action Center lands here too
    const { toasts, decide, reveal } = harness();
    toasts.activated(press(0, 'stream:gone:toolu_old'));
    expect(decide).not.toHaveBeenCalled();
    expect(reveal).toHaveBeenCalledWith(null);
  });

  it('an index this build never attached still decides nothing', () => {
    const { toasts, decide } = harness();
    toasts.track(REQ, fakeToast(), null, ALLOW_DENY);
    toasts.activated(press(7));
    expect(decide).not.toHaveBeenCalled();
  });
});
