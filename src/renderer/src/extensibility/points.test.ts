// @vitest-environment jsdom
// The DONE-WHEN of P2-E15-03, as an executable claim rather than a promise:
// "adding a new view tab or a new block renderer requires editing ONLY its own
// module plus the renderer bootstrap — no edit to SessionGrid.tsx or
// FeedView.tsx."
//
// These tests add a fourth panel and an eighth block renderer to a registry
// and assert they take effect. Neither consumer file is imported here, which
// is the point: if either still needed editing, there would be no way to write
// this file.
import { describe, it, expect } from 'vitest';

import { manifestFor, PanelContext, StatusBarContext } from './contributions';
import { listActivityViews, viewEnabled } from './activity-views';
import { createRendererRegistry } from '../bootstrap';
import { listPanels, panelBadge, panelEnabled, panelsFor } from './panels';
import { listStatusBarItems } from './status-bar-items';
import { renderFeedBlock } from './feed-render';
import { FeedBlockDto } from '../lib/feed';
import { markMapShowing } from '../lib/review-map/showing';

function ctx(over: Partial<PanelContext> = {}): PanelContext {
  return {
    sessionId: 's1',
    cardId: 'c1',
    visible: true,
    dockEpoch: 0,
    folder: 'C:/proj',
    theme: 'nordic',
    colorScheme: 'dark',
    changed: 0,
    controlsLock: null,
    setView: () => {},
    ...over,
  };
}

// NOTE: these call the same `listPanels` / `listStatusBarItems` the real
// consumers call. An earlier draft re-implemented the sort here, which meant
// the "done-when" test was asserting against its own copy of the rule and
// would have stayed green while the strip drifted.

describe('the built-in renderer points', () => {
  it('ships five panels in a fixed order', () => {
    // Terminal was a fifth, deliberately last. It went with the tab (#873);
    // the PTY code behind it stayed. `files` arrived with #521 layer 2 and left
    // with E43: the tree is the Explorer now, at the `activity-view` point.
    //
    // This comment used to end "AHEAD of History -- which is a permanently
    // disabled placeholder, and a working tab behind a dead one reads as the strip
    // trailing off." History works as of E24 Git v2 item 2, so the order is now
    // simply the order: the conversation, then the working tree, then the
    // repository behind it, then the Review map (issue 1116), where §5.36 puts it.
    // The Board (issue 2144) is second, and only on a PM session: see below.
    const ids = listPanels(createRendererRegistry()).map((p) => p.id);
    expect(ids).toEqual(['feed', 'pm-board', 'diff', 'history', 'review-map']);
  });

  it('a tab is never HIDDEN, only greyed — §5.8: you can see what exists', () => {
    // Changes has nothing to diff without a folder, but vanishing tabs teach
    // the user the app is unpredictable; a greyed one teaches them why. It
    // also keeps `view.changes` from selecting a tab that isn't there.
    const r = createRendererRegistry();
    const folderless = ctx({ folder: undefined });
    expect(panelsFor(r, folderless).map((p) => p.id)).toEqual(['feed', 'diff', 'history', 'review-map']);
    for (const id of ['diff', 'history']) {
      const panel = listPanels(r).find((p) => p.id === id)!;
      expect(panelEnabled(panel, folderless)).toBe(false);
      expect(panelEnabled(panel, ctx())).toBe(true);
    }
  });

  it('the Board is on a PM session and on no other (issue 2144), with a job or without one', () => {
    // Not the exception to "never hidden" it looks like: that rule is about a
    // tab that is not READY. This is a tab that means nothing on another kind
    // of session, and an ordinary session's strip is what it always was.
    const r = createRendererRegistry();
    const ids = (c: PanelContext): string[] => panelsFor(r, c).map((p) => p.id);
    expect(ids(ctx())).toEqual(['feed', 'diff', 'history', 'review-map']);
    for (const pmItems of [0, 8]) expect(ids(ctx({ pmItems }))).toEqual(['feed', 'pm-board', 'diff', 'history', 'review-map']);
    const board = listPanels(r).find((p) => p.id === 'pm-board')!;
    expect(panelEnabled(board, ctx({ pmItems: 0, folder: undefined }))).toBe(true);
    expect(panelBadge(board, ctx({ pmItems: 0 }))).toBeNull();
    expect(panelBadge(board, ctx({ pmItems: 8 }))).toBe(8);
  });

  it('a panel whose applies() throws is on no card, and the others stay', () => {
    const r = createRendererRegistry();
    r.register('panel', {
      manifest: manifestFor('panel-odd', 'Odd', 'panel.render'),
      id: 'odd',
      titleKey: 'x.odd',
      order: 1,
      applies: () => {
        throw new Error('boom');
      },
      render: () => null,
    });
    expect(panelsFor(r, ctx()).map((p) => p.id)).toEqual(['feed', 'diff', 'history', 'review-map']);
  });

  it('the activity bar ships Sessions, Explorer and Search; no Browser yet (E43)', () => {
    const views = listActivityViews(createRendererRegistry());
    expect(views.map((v) => v.id)).toEqual(['sessions', 'explorer', 'search']);
    expect(views.map(viewEnabled)).toEqual([true, true, true]);
  });

  it('⚠️ History is CLICKABLE now — it was a placeholder and two documents said it had shipped', () => {
    // This test used to read `toBe(false)` and was named "History is shown but
    // not clickable". It was right about the code and the code was wrong about
    // the product: `docs/DESIGN.md` §5.7 and `docs/plans/06-phase-3-ide.md`'s E24
    // both claimed the History tab's read-only log had shipped while this
    // assertion pinned it as permanently dead. The owner found out by clicking
    // the tab. E24 Git v2 items 1 and 2 built it; this is the assertion flipped.
    const history = listPanels(createRendererRegistry()).find((p) => p.id === 'history')!;
    expect(panelEnabled(history, ctx())).toBe(true);
    // And greyed without a folder, like the two tabs beside it — §5.8's rule that
    // a tab is never hidden, only disabled.
    expect(panelEnabled(history, ctx({ folder: undefined }))).toBe(false);
  });

  it('the History tab carries NO badge', () => {
    // Anything it could count would be about the REMOTE —
    // commits to pull or push — while the Changes badge is about the working tree.
    // Two meanings, one shape, on one strip.
    const history = listPanels(createRendererRegistry()).find((p) => p.id === 'history')!;
    expect(panelBadge(history, ctx({ changed: 7 }))).toBeNull();
  });

  it('the Review map is greyed until there is a change to map (§5.36), and says why', () => {
    // "A tab, always shown, disabled until the session has changed something."
    // It reads the Changes tab's own count, so the two cannot disagree.
    const map = listPanels(createRendererRegistry()).find((p) => p.id === 'review-map')!;
    expect(panelEnabled(map, ctx({ changed: 0 }))).toBe(false);
    expect(panelEnabled(map, ctx({ changed: 3 }))).toBe(true);
    expect(panelEnabled(map, ctx({ changed: 3, folder: undefined }))).toBe(false);
    // ...but a map ON SCREEN keeps its tab when the count drops to 0 (a commit,
    // one failed poll): greying it would throw the reader off mid-read
    markMapShowing('c1', true);
    try {
      expect(panelEnabled(map, ctx({ changed: 0 }))).toBe(true);
    } finally {
      markMapShowing('c1', false);
    }
    expect(panelEnabled(map, ctx({ changed: 0 }))).toBe(false);
    // its greyed tab does not claim to be "Coming soon": it is here, with nothing to show
    expect(map.disabledTitleKey).toBe('grid.viewReviewMapDisabled');
    // and no badge: the count is the Changes tab's
    expect(panelBadge(map, ctx({ changed: 7 }))).toBeNull();
  });

  it('a panel whose enabled() THROWS is greyed, not fatal', () => {
    const r = createRendererRegistry();
    r.register('panel', {
      manifest: { id: 'panel-bad', displayName: 'Bad', version: '1.0.0', capabilities: ['panel.render'] },
      id: 'bad',
      titleKey: 'x',
      order: 5,
      enabled: () => {
        throw new Error('boom');
      },
      render: () => null,
    });
    const bad = listPanels(r).find((p) => p.id === 'bad')!;
    expect(panelEnabled(bad, ctx())).toBe(false);
    expect(panelBadge(bad, ctx())).toBeNull();
  });

  it('nothing needs to survive being inactive any more', () => {
    // Terminal was the only panel that did: unmounting it threw away the xterm
    // view and the user's scrollback with it. It went with the tab (#873), so
    // every surviving panel mounts on demand. `keepMounted` stays on the
    // contract — it is the answer for the next panel that owns live state it
    // cannot rebuild — and this is what pins that nothing claims it today.
    const kept = listPanels(createRendererRegistry())
      .filter((p) => p.keepMounted)
      .map((p) => p.id);
    expect(kept).toEqual([]);
  });

  it('Changes badges the changed-file count, and nothing when clean', () => {
    const diff = listPanels(createRendererRegistry()).find((p) => p.id === 'diff')!;
    expect(panelBadge(diff, ctx({ changed: 3 }))).toBe(3);
    expect(panelBadge(diff, ctx({ changed: 0 }))).toBeNull();
  });

  it('the shipped block renderers keep the old chain precedence', () => {
    const r = createRendererRegistry();
    const pick = (b: Partial<FeedBlockDto>): string | undefined =>
      [...r.list('feed-block-renderer')]
        .sort((x, y) => x.order - y.order)
        .find((x) => x.matches({ seq: 1, kind: 'assistant', ...b } as FeedBlockDto))?.manifest.id;
    // all three of these are kind 'tool'; the specific ones must win
    expect(pick({ kind: 'tool', tool: { name: 'Bash', category: 'shell', summary: 'ls' } })).toBe('feed-block-bash');
    expect(pick({ kind: 'tool', tool: { name: 'Edit', summary: 'y.ts', newString: 'x' } })).toBe('feed-block-edit');
    expect(pick({ kind: 'tool', tool: { name: 'Read', summary: 'x.ts' } })).toBe('feed-block-tool');
    expect(pick({ kind: 'todos' })).toBe('feed-block-todos');
    expect(pick({ kind: 'thinking' })).toBe('feed-block-thinking');
    expect(pick({ kind: 'user' })).toBe('feed-block-user');
    expect(pick({ kind: 'assistant' })).toBe('feed-block-markdown');
  });

  it('status bar items split across the spacer, each side in order', () => {
    const r = createRendererRegistry();
    expect(listStatusBarItems(r, 'start').map((i) => i.manifest.id)).toEqual([
      'status-session-count',
      // §5.14's attention-queue count, built with P2-E14-01 — between the two
      // it was always spec'd between
      'status-attention-count',
      'status-usage',
      // keep-awake (#1670): next to the usage, shown only while active
      'status-keep-awake',
    ]);
    expect(listStatusBarItems(r, 'end').map((i) => i.manifest.id)).toEqual([
      'status-service-health',
      'status-ais',
      'status-theme',
    ]);
  });

  it('the usage item renders nothing when there is nothing to report', () => {
    const usage = createRendererRegistry()
      .list('status-bar-item')
      .find((i) => i.manifest.id === 'status-usage')!;
    const base: StatusBarContext = { count: 1, theme: 'nordic', themeNameKey: 'theme.nordic' };
    expect(usage.render(base)).toBeNull();
    expect(usage.render({ ...base, totalOutputTokens: 100 })).not.toBeNull();
  });

  it('every contribution carries an honest manifest', () => {
    for (const { point, manifest } of createRendererRegistry().manifests()) {
      expect(manifest.id, `${point} has an id`).toMatch(/^[a-z0-9-]+$/);
      expect(manifest.displayName.length, `${manifest.id} has a display name`).toBeGreaterThan(0);
      expect(manifest.version, `${manifest.id} has a version`).toMatch(/^\d+\.\d+\.\d+$/);
      expect(manifest.capabilities.length, `${manifest.id} declares a capability`).toBeGreaterThan(0);
    }
  });
});

describe('choosing the active panel', () => {
  // the rule SessionGrid applies to the persisted view id
  const active = (ids: string[], view: string, c: PanelContext) => {
    const panels = listPanels(createRendererRegistry()).filter((p) => ids.includes(p.id));
    return (panels.find((p) => p.id === view && panelEnabled(p, c)) ?? panels[0])?.id;
  };
  const all = ['feed', 'diff', 'history'];

  it('uses the persisted panel when it exists and is selectable', () => {
    expect(active(all, 'diff', ctx())).toBe('diff');
  });

  it('falls back when the persisted id names no panel at all', () => {
    // an id left behind by a contribution that has since been removed
    expect(active(all, 'notes-from-a-plugin-we-uninstalled', ctx())).toBe('feed');
    // 'terminal' is now a REAL instance of that, not a hypothetical: every
    // workspace upgrading past #873 holds cards persisted on a tab that no
    // longer exists. This is what stops them coming back to a blank card body
    // with no tab lit — and it is why the removal needed no ui-blob migration.
    expect(active(all, 'terminal', ctx())).toBe('feed');
    // and so is 'files' (E43): the tree is the Explorer now
    expect(active(all, 'files', ctx())).toBe('feed');
  });

  it('falls back when the persisted panel is DISABLED rather than blanking', () => {
    // Changes remembered, then the folder went away: rendering it would give a
    // blank card body with no tab lit and nothing explaining why
    expect(active(all, 'diff', ctx({ folder: undefined }))).toBe('feed');
    // History used to be the permanently-disabled case here and is now enabled
    // (E24 Git v2 item 2), so the folderless context is what makes it the DISABLED
    // one. Kept as a second example rather than deleted: the rule is about any
    // disabled panel, and a rule with one example is a rule that can be satisfied
    // by accident.
    expect(active(all, 'history', ctx({ folder: undefined }))).toBe('feed');
    expect(active(all, 'history', ctx())).toBe('history');
  });
});

describe('the done-when: extending needs no edit to the consumers', () => {
  it('a NEW panel appears in the strip without touching SessionGrid', () => {
    const r = createRendererRegistry();
    r.register('panel', {
      manifest: { id: 'panel-notes', displayName: 'Notes', version: '1.0.0', capabilities: ['panel.render'] },
      id: 'notes',
      titleKey: 'x.notes',
      order: 27, // between Changes and History
      render: () => null,
    });
    expect(listPanels(r).map((p) => p.id)).toEqual([
      'feed',
      'pm-board',
      'diff',
      'notes',
      'history',
      'review-map',
    ]);
  });

  it('a NEW activity view appears on the bar without touching ActivityBar or App (E43)', () => {
    const r = createRendererRegistry();
    r.register('activity-view', {
      manifest: manifestFor('activity-browser', 'Browser', 'activity-view.render'),
      id: 'browser',
      titleKey: 'x.browser',
      order: 40,
      icon: () => null,
      render: () => 'BROWSER',
    });
    const views = listActivityViews(r);
    expect(views.map((v) => v.id)).toEqual(['sessions', 'explorer', 'search', 'browser']);
    expect(viewEnabled(views[3])).toBe(true);
  });

  it('a NEW block renderer claims its blocks without touching FeedView', () => {
    const r = createRendererRegistry();
    r.register('feed-block-renderer', {
      manifest: { id: 'feed-block-web', displayName: 'Web fetch', version: '1.0.0', capabilities: ['feed.render'] },
      order: 35, // ahead of the generic tool row
      matches: (b) => b.kind === 'tool' && b.tool?.name === 'WebFetch',
      render: () => 'WEB',
    });
    const web = { seq: 1, kind: 'tool', tool: { name: 'WebFetch', summary: 'https://x' } } as FeedBlockDto;
    expect(renderFeedBlock(r, web)).toBe('WEB');
    // and it does NOT steal blocks it never claimed
    const read = { seq: 2, kind: 'tool', tool: { name: 'Read', summary: 'x.ts' } } as FeedBlockDto;
    expect(renderFeedBlock(r, read)).not.toBe('WEB');
  });

  it('a NEW status bar item appears without touching chrome', () => {
    const r = createRendererRegistry();
    r.register('status-bar-item', {
      manifest: { id: 'status-clock', displayName: 'Clock', version: '1.0.0', capabilities: ['statusbar.item'] },
      align: 'end',
      order: 5,
      render: () => 'CLOCK',
    });
    expect(listStatusBarItems(r, 'end').map((i) => i.manifest.id)).toEqual([
      'status-clock',
      'status-service-health',
      'status-ais',
      'status-theme',
    ]);
  });
});
