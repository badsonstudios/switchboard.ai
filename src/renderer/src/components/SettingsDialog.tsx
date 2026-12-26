// Settings (#885) — the one place every set-it-once preference lives.
//
// **Why this exists.** `QuietHoursDialog.tsx` predicted it in its own header:
// the title bar had eleven chips and "a twelfth would be a settings screen
// assembled one control at a time by whoever shipped last, which is how a title
// bar becomes a toolbar nobody can read." Three such dialogs had accumulated by
// #877, and the bar was measurably out of room — 19 controls, 1577px of content
// in a 1009px bar, 568px of overflow at the 1024px CI uses (#879).
//
// **What moved, and what deliberately did not.** Eight controls left the bar:
// five theme buttons, two language buttons and `⑂ fork sessions`. The fast
// off-switches stayed — labels, session sounds, speak announcements,
// auto-trust, notifications — because the rule that earns a chip is "the person
// who needs it off needs it off NOW", mid screen-share, without hunting (§5.11
// litmus #4). Burying one of those would be a regression this item caused
// rather than a tidy-up.
//
// **The MCP manager is NOT here**, though it was in the "absorb the existing
// dialogs" decision. It is session-scoped and read-only — an inspector (§5.19),
// not a preference — so a global settings modal would misstate its scope, and
// absorbing it would strand `/mcp` typed in the composer (#633).
//
// **The shape is TABS since #1199**, one per subject, in the same single
// window. It was one scrolling column until fourteen settings had piled up in
// it. What the column was chosen for is kept: every panel is mounted the whole
// time (the inactive ones are `hidden`), so nothing a section fetched or had
// typed into it is lost by looking at another tab, and "open at a section" is
// "open on its tab".
//
// The modal shape — scrim, click-away, focus capture, Escape — is
// `QuietHoursDialog.tsx`'s, which was `PushSetupDialog.tsx`'s, which was
// `AboutPanel.tsx`'s. Declared ONCE here now, for all of it: three near-copies
// of the same nine lines was the other half of the problem this closes.
import React from 'react';
import { useModalLayer } from '../lib/modal-layer';
import { useFocusKeeper } from '../lib/focus-keeper';
import { useTranslation } from 'react-i18next';
import { ThemeDefinition, ThemePreference } from '../theme/theme';
import { LanguageChoice } from '../i18n';
import type { QuietState } from '../../../shared/quiet-hours';
import type { PushConfig, PushSecretKey, PushSendResult, PushService } from '../../../shared/push';
import type { TaskLabelSize } from '../../../shared/task-label-size';
import {
  DEFAULT_SETTINGS_SECTION,
  SETTINGS_SECTIONS,
  stepSettingsSection,
  type SettingsSection,
} from '../lib/settings-sections';
import { SettingsIndex, SettingsIndexContext, type PlacedSetting } from '../lib/settings-index';
import { landOnSetting } from '../lib/settings-landing';
import { SettingsButton } from './settings/controls';
import { SettingsSearch, type SettingsSearchHandle } from './settings/SettingsSearch';
import { ThemeSection } from './settings/ThemeSection';
import { NotePlacementSection } from './settings/NotePlacementSection';
import { GroupColoursSection } from './settings/GroupColoursSection';
import { GroupStyleSection } from './settings/GroupStyleSection';
import { ListLookSection } from './settings/ListLookSection';
import { ProjectGroupStyleSection } from './settings/ProjectGroupStyleSection';
import { NoteColoursSection } from './settings/NoteColoursSection';
import { TaskLabelSizeSection } from './settings/TaskLabelSizeSection';
import { ConversationTextSizeSection } from './settings/ConversationTextSizeSection';
import { LeftOffSection } from './settings/LeftOffSection';
import { SessionsPlacementSection } from './settings/SessionsPlacementSection';
import type { SessionsPlacement } from '../lib/sessions-placement';
import { WorkingLookSection } from './settings/WorkingLookSection';
import type { WorkingLook } from '../lib/working-look';
import { ContextMeterSection } from './settings/ContextMeterSection';
import type { ContextMeterForm } from '../lib/context-meter';
import { QuietHoursSection } from './settings/QuietHoursSection';
import { AppBadgeSection } from './settings/AppBadgeSection';
import { KeepAwakeSection } from './settings/KeepAwakeSection';
import { RepeatedFailureSection } from './settings/RepeatedFailureSection';
import { EditorSection } from './settings/EditorSection';
import { ChangesFoldSection } from './settings/ChangesFoldSection';
import { FileLanguagesSection } from './settings/FileLanguagesSection';
import { ProjectsSection } from './settings/ProjectsSection';
import { AppLinksSection } from './settings/AppLinksSection';
import { NeedsYouSoundSection } from './settings/NeedsYouSoundSection';
import { SpeakVoiceSection } from './settings/SpeakVoiceSection';
import { PushSection } from './settings/PushSection';
import { AdvancedSection } from './settings/AdvancedSection';
import { DispatchRetireSection } from './settings/DispatchRetireSection';
import type { DispatchRetirePolicy } from '../lib/dispatch-ephemeral';
import { DiagnosticsSection } from './settings/DiagnosticsSection';
import { AisSection } from './settings/AisSection';
import { ClaudeExtraArgsSection } from './settings/ClaudeExtraArgsSection';
import { TestDisplaySection } from './settings/TestDisplaySection';
import { QuickPhrasesSection } from './settings/QuickPhrasesSection';
import { EditNoteSection } from './settings/EditNoteSection';
import { PasteFoldSection } from './settings/PasteFoldSection';
import { ComposerListsSection } from './settings/ComposerListsSection';
import { PromptSuggestionsSection } from './settings/PromptSuggestionsSection';
import { RemoteControlAutoSection } from './settings/RemoteControlAutoSection';
import { ApiKeyBadgeSection } from './settings/ApiKeyBadgeSection';
import { StartedSessionsSection } from './settings/StartedSessionsSection';
import { CacheCountdownSection } from './settings/CacheCountdownSection';
import { NewSessionModeSection } from './settings/NewSessionModeSection';
import { PinnedCardsSection } from './settings/PinnedCardsSection';
import { PmSessionsSection } from './settings/PmSessionsSection';

/** One setting to open scrolled to, and which ask this is (see `item`). */
export interface SettingsItemRequest {
  name: string;
  n: number;
}

export interface SettingsDialogProps {
  open: boolean;
  /**
   * Open on this section's tab. `null` means the tab last shown.
   *
   * This is what keeps muscle memory working: `Ctrl+Shift+P` → *quiet hours*
   * still lands on the quiet-hours controls rather than on a screen where you
   * have to go and find them again.
   */
  section?: SettingsSection | null;
  /**
   * One setting on that section's tab to open scrolled to (#1712): its
   * `data-settings-item`. "Edit phrases…" under the prompt box names Quick
   * phrases, which is not at the top of its tab. Beats the remembered scroll
   * position, like a named section does.
   *
   * A REQUEST, not just a name: `n` is new for every ask. "Edit phrases…" can
   * be picked in a popped-out window while Settings is already open in the
   * main one, and the same name asked for twice must still be gone to.
   */
  item?: SettingsItemRequest | null;
  onClose: () => void;

  // ── Appearance ──────────────────────────────────────────────────────────
  pref: ThemePreference;
  themes: readonly ThemeDefinition[];
  onTheme: (p: ThemePreference) => void;
  lang: LanguageChoice;
  onLang: (l: LanguageChoice) => void;
  taskLabelSize: TaskLabelSize;
  onSetTaskLabelSize: (size: TaskLabelSize) => void;
  /** where the sessions are listed (#1143). REQUIRED for `dispatchRetire`'s
   *  reason below: it is renderer state with a default of its own, so an
   *  omission could only be a caller that forgot. */
  sessionsPlacement: SessionsPlacement;
  onSetSessionsPlacement: (placement: SessionsPlacement) => void;
  /** how a working session looks in the list and on the strip (#718) */
  workingLook: WorkingLook;
  onSetWorkingLook: (look: WorkingLook) => void;
  /** how the context meter under the prompt box is drawn (#715) */
  contextMeter: ContextMeterForm;
  onSetContextMeter: (form: ContextMeterForm) => void;

  // ── Attention ───────────────────────────────────────────────────────────
  quiet: QuietState | null;
  onSetQuietWindow: (window: { start: string; end: string } | null) => void;
  push: PushConfig | null;
  pushWrite?: { key: string; problem: string } | null;
  onSetPushPrefs: (patch: {
    push?: boolean;
    webhook?: boolean;
    service?: PushService;
    ntfyServer?: string;
  }) => void;
  onSetPushSecret: (key: PushSecretKey, value: string) => void;
  onTestPush: (channel: 'push' | 'webhook') => Promise<PushSendResult>;

  // ── Advanced ────────────────────────────────────────────────────────────
  experimentalFork: boolean;
  onToggleExperimentalFork: () => void;
  /** §5.15's ephemerality (#951). REQUIRED, unlike the two optional switches
   *  below: the value is renderer state with a default of its own, so there is no
   *  bridge that can be missing — an omission here would only be a caller that
   *  forgot, and a missing radio group is a setting the user cannot change. */
  dispatchRetire: DispatchRetirePolicy;
  onSetDispatchRetire: (policy: DispatchRetirePolicy) => void;
  autoCheckUpdates?: boolean;
  onToggleAutoCheckUpdates?: (on: boolean) => void;
  /** #1380 — "Get beta releases"; optional like the auto-check switch */
  betaUpdates?: boolean;
  onToggleBetaUpdates?: (on: boolean) => void;
  /** the running version when it is a beta, for the "turning this off" sentence */
  runningBeta?: string;
  statusPolling?: boolean;
  onToggleStatusPolling?: (on: boolean) => void;

  // ── Diagnostics (#923) ───────────────────────────────────────
  perfCapture: boolean;
  onTogglePerfCapture: (on: boolean) => void;
  /** optional for the fail-open reason the two switches above give */
  onRevealCapture?: () => void;
  hasCapture?: boolean;
}

/** the tab last shown, for this run of the app (see `tab` below) */
let lastTab: SettingsSection = DEFAULT_SETTINGS_SECTION;
/**
 * How far down the scroller was, for this run of the app (#1711). It is always
 * `lastTab`'s position: every change of tab puts the scroller at the top and
 * writes that here (see the scroll effect below).
 */
let lastScrollTop = 0;

/** The room left above a setting the window was opened scrolled to (#1712). */
const ITEM_HEADROOM = 8;

/** Tests only: a module variable outlives the test that set it. */
export function resetSettingsTabForTests(): void {
  lastTab = DEFAULT_SETTINGS_SECTION;
  lastScrollTop = 0;
}

export function SettingsDialog(props: SettingsDialogProps): React.JSX.Element | null {
  const { t } = useTranslation();
  // only the top modal is modal (#1020, `lib/modal-layer`)
  const { top, lift } = useModalLayer(props.open);
  const returnFocusTo = React.useRef<HTMLElement | null>(null);
  const dialog = React.useRef<HTMLDivElement | null>(null);
  const ids = React.useId();

  // A LAYOUT effect, so the dialog has the keyboard in the same commit that
  // shows it (#1171). As a passive effect it ran a task later, and an Escape
  // pressed in between went to the prompt box. `lib/modal-dismiss.ts` has the
  // measurement.
  React.useLayoutEffect(() => {
    if (!props.open) return;
    returnFocusTo.current = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
  }, [props.open]);

  /**
   * WHICH TAB IS SHOWING (#1199).
   *
   * It opens on the section it was asked for (a palette entry such as "Quiet
   * hours" names one), otherwise on the tab you were last on in this run, and
   * the first time on Appearance. LAST-USED rather than always the first tab:
   * settings are changed in bursts (try a theme, look, come back), and being
   * returned to the top of a different tab each time is the scroll this item
   * exists to remove.
   */
  const [tab, setTab] = React.useState<SettingsSection>(lastTab);
  const body = React.useRef<HTMLDivElement | null>(null);
  // A LAYOUT effect: the component stays mounted while the window is shut, so
  // `tab` is whatever the last opening showed. Corrected after paint, the
  // window would flash that tab before the one it was opened for.
  React.useLayoutEffect(() => {
    if (!props.open) return;
    const next = props.section ?? lastTab;
    // "the tab you were last on" includes one a palette entry took you to
    lastTab = next;
    setTab(next);
    // a new item request is a new ask for the tab too, already open or not
  }, [props.open, props.section, props.item]);
  // EVERY TAB STARTS AT ITS TOP. The six panels share one scroller, so without
  // this the place you had scrolled to on one tab would be where you landed on
  // the next. Before paint, so there is no jump to see.
  //
  // ...EXCEPT WHEN IT REOPENS WHERE YOU LEFT IT (#1711). Tuning one setting is
  // change it, close, look, reopen; scrolling back down to it every time is the
  // hunt this removes. Only in the commit that OPENS the window, and only when
  // nobody named a section: a palette entry such as "Quiet hours" asked for a
  // place, and that place is the top of its tab. Opened with no section it is
  // on `lastTab`, the tab the position was taken on.
  const wasOpen = React.useRef(false);
  // A SETTING TO SCROLL TO (#1712), named by the opening and kept until its
  // tab is the one showing. That is often the NEXT commit, not this one: the
  // tab is switched by the layout effect above, so the commit that opens the
  // window can still have the last tab's panel showing and the item hidden.
  const aimAt = React.useRef<string | null>(null);
  /** the item request last taken up, so each one is gone to exactly once */
  const aimedFor = React.useRef<SettingsItemRequest | null>(null);
  /** a setting picked in the search box (issue 2191): gone to like `item`, and landed on */
  const [picked, setPicked] = React.useState<{ name: string } | null>(null);
  const wentTo = React.useRef(picked);
  const landing = React.useRef(false);
  React.useLayoutEffect(() => {
    const opening = props.open && !wasOpen.current;
    wasOpen.current = props.open;
    const asked = props.item ?? null;
    if (opening || (props.open && asked && asked !== aimedFor.current)) {
      aimAt.current = asked?.name ?? null;
      aimedFor.current = asked;
    }
    if (picked !== wentTo.current) {
      wentTo.current = picked;
      aimAt.current = picked?.name ?? null;
      landing.current = true;
    }
    if (!props.open) aimAt.current = null;
    const el = body.current;
    if (!el) return;
    // matched by value rather than built into a selector: no escaping to get
    // wrong, and jsdom (the unit tests) has no `CSS.escape`
    const aim = aimAt.current;
    const target = aim
      ? (Array.from(el.querySelectorAll<HTMLElement>('[data-settings-item], [data-settings-part]')).find(
          (n) => (n.getAttribute('data-settings-item') ?? n.getAttribute('data-settings-part')) === aim
        ) ?? null)
      : null;
    const shown = target && !target.closest('[hidden]') ? target : null;
    if (shown) aimAt.current = null;
    // where the item's top is, in the scroller's own coordinates; measured
    // again as the content grows, because what is above it may grow too
    const itemTop = (): number =>
      shown
        ? Math.max(0, shown.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - ITEM_HEADROOM)
        : 0;
    let want = shown ? itemTop() : opening && props.section == null ? lastScrollTop : 0;
    el.scrollTop = want;
    // ...and say so here rather than wait for the scroll event: none is fired
    // when the value did not change, so a switch to a tab that was already at
    // its top would otherwise leave the old tab's position behind
    lastScrollTop = el.scrollTop;
    if (shown && landing.current) landOnSetting(shown);
    landing.current = false;
    if (el.scrollTop >= want - 1 || typeof ResizeObserver === 'undefined') return;
    // CUT SHORT BY CONTENT THAT HAS NOT ARRIVED YET. Several sections fetch on
    // every opening (quiet hours, the AIs, the voices), and the browser clamps
    // a scroll position to what is there. Go the rest of the way as they grow,
    // until you scroll yourself or it gets there. Ended by the next tab or the
    // window shutting, through the cleanup.
    let set = el.scrollTop;
    const grow = new ResizeObserver(() => {
      if (Math.abs(el.scrollTop - set) > 1) {
        // you moved it: from here on it is yours
        grow.disconnect();
        return;
      }
      if (shown) want = itemTop();
      el.scrollTop = want;
      set = el.scrollTop;
      lastScrollTop = set;
      if (set >= want - 1) grow.disconnect();
    });
    for (const child of Array.from(el.children)) grow.observe(child);
    return () => grow.disconnect();
  }, [tab, props.open, props.item, picked]);
  const [index] = React.useState(() => new SettingsIndex());
  const search = React.useRef<SettingsSearchHandle | null>(null);
  // a tab chosen while the results are up is a way out of them
  const choose = (next: SettingsSection): void => {
    search.current?.clear();
    lastTab = next;
    setTab(next);
  };
  const go = (setting: PlacedSetting): void => {
    choose(setting.section);
    setPicked({ name: setting.name });
  };
  const tabs = React.useRef<Partial<Record<SettingsSection, HTMLButtonElement | null>>>({});

  const close = (): void => {
    props.onClose();
    const el = returnFocusTo.current;
    requestAnimationFrame(() => el?.focus?.());
  };
  // THE KEYBOARD STAYS IN HERE (#1745). A button that greys itself out or is
  // taken away after its press (Save, Reset, Forget, a test that is running)
  // used to drop focus to the page, where Escape no longer closed this window.
  // One safeguard for every section; see `lib/focus-keeper`.
  // Escape empties the search box first, wherever in the window the keyboard is
  const escape = (): void => {
    if (search.current?.clear()) search.current.focus();
    else close();
  };
  useFocusKeeper(dialog, props.open && top, escape);

  if (!props.open) return null;

  /**
   * One tab's panel.
   *
   * EVERY PANEL IS ALWAYS MOUNTED, and the ones not showing are `hidden`. A
   * section keeps what you typed into it when you look at another tab (the
   * credential boxes under Phone push have a Save, so there is something to
   * lose), and each one's own effects run once per opening rather than once
   * per visit. `hidden` takes it out of the tab order and the accessibility
   * tree, which is all "not showing" has to mean.
   */
  const heading = (id: SettingsSection, children: React.ReactNode): React.JSX.Element => (
    <section
      role="tabpanel"
      // a literal id is on an allow-list for a reason (two dialogs, one id);
      // these are derived from the dialog's own
      id={`${ids}-panel-${id}`}
      aria-labelledby={`${ids}-tab-${id}`}
      data-settings-section={id}
      hidden={tab !== id}
    >
      {children}
    </section>
  );

  return (
    <div
      onMouseDown={close}
      style={{
        position: 'fixed',
        inset: 0,
        // above whatever modal was already open (#1020): paint order follows the stack
        zIndex: 51 + lift,
        background: 'var(--scrim)',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'flex-start',
        paddingBlockStart: '8vh',
      }}
    >
      <div
        ref={dialog}
        role="dialog"
        aria-modal={top ? 'true' : undefined}
        inert={!top}
        aria-label={t('settings.title')}
        tabIndex={-1}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') {
            // it only takes back a word that is being composed
            if (e.nativeEvent.isComposing) return;
            e.preventDefault();
            // held down is one press: it clears the search and does not go on to close
            if (!e.repeat) escape();
          } else if (e.key.toLowerCase() === 'f' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
            e.preventDefault();
            search.current?.focus();
          }
        }}
        style={{
          // wide enough for the eight tabs on one row, Linux's wider fonts included
          inlineSize: 'min(660px, 94vw)',
          // ONE height for every tab (#1199): a window that grows and shrinks
          // under the pointer as you move along the tabs moves the tabs too.
          // A column of three: the title and tabs, the part that scrolls, and
          // Done. Only the middle scrolls, so the tabs and the way out are
          // always where they were.
          blockSize: 'min(640px, 84vh)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          background: 'var(--panel)',
          border: '1px solid var(--border)',
          borderRadius: 10,
          boxShadow: 'var(--tab-lift)',
          fontFamily: 'var(--font-ui)',
          color: 'var(--text)',
          outline: 'none',
        }}
      >
        <SettingsIndexContext.Provider value={index}>
        <SettingsSearch
          ref={search}
          index={index}
          title={t('settings.title')}
          onGo={go}
          tabs={
          /* THE TABS (#1199). A real tab list: one tab stop, the arrow keys
              move along it (and wrap), Home and End go to the ends, and the
              panel follows the tab that has focus, which is the pattern for
              tabs whose panels are already there. */
          <div
            role="tablist"
            // its own name: the dialog around it is already "Settings"
            aria-label={t('settings.tabsLabel')}
            style={{ display: 'flex', flexWrap: 'wrap', gap: 2, paddingInline: 10 }}
          >
            {SETTINGS_SECTIONS.map((id) => {
              const on = tab === id;
              return (
                <button
                  key={id}
                  ref={(el) => {
                    tabs.current[id] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`${ids}-tab-${id}`}
                  aria-selected={on}
                  aria-controls={`${ids}-panel-${id}`}
                  data-settings-tab={id}
                  tabIndex={on ? 0 : -1}
                  className="settings-tab"
                  onClick={() => choose(id)}
                  onKeyDown={(e) => {
                    // a chord is somebody else's shortcut, not a move along the tabs
                    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
                    const next = stepSettingsSection(
                      id,
                      e.key,
                      getComputedStyle(e.currentTarget).direction === 'rtl'
                    );
                    if (!next) return;
                    e.preventDefault();
                    choose(next);
                    tabs.current[next]?.focus();
                  }}
                >
                  {t(`settings.section.${id}`)}
                </button>
              );
            })}
          </div>
          }
        >
        <div
          ref={body}
          data-settings-body
          // where to reopen (#1711): taken as you scroll, so every way out of
          // the window (Escape, Done, a click outside, the app closing it)
          // leaves it right, and nothing has to run on the way out
          onScroll={(e) => {
            lastScrollTop = e.currentTarget.scrollTop;
          }}
          style={{ flex: '1 1 auto', minBlockSize: 0, overflowY: 'auto' }}
        >
        {/* What the screen promises, including the ONE exception to it. Every
            control here writes through on the interaction — except the
            credential boxes in Phone push, which have a Save because the value
            goes straight to the OS store and the renderer must not keep a
            second copy. Saying "nothing here has a Save button" would be a
            pleasing sentence and a lie about the one field where losing your
            input costs you something. */}
        <p style={{ margin: 0, padding: '10px 16px 0', fontSize: 11.5, color: 'var(--muted)' }}>
          {t('settings.intro')}
        </p>

        {heading(
          'appearance',
          <div style={{ display: 'grid', gap: 16, padding: '14px 16px' }}>
            <ThemeSection
              show="theme"
              pref={props.pref}
              themes={props.themes}
              onTheme={props.onTheme}
              lang={props.lang}
              onLang={props.onLang}
            />
            <SessionsPlacementSection
              placement={props.sessionsPlacement}
              onSet={props.onSetSessionsPlacement}
            />
            <ListLookSection />
            <GroupStyleSection />
            <ProjectGroupStyleSection />
            <GroupColoursSection />
            <WorkingLookSection look={props.workingLook} onSet={props.onSetWorkingLook} />
            <ContextMeterSection form={props.contextMeter} onSet={props.onSetContextMeter} />
            <TaskLabelSizeSection
              size={props.taskLabelSize}
              onSet={props.onSetTaskLabelSize}
            />
            <ConversationTextSizeSection />
            <LeftOffSection />
            <NotePlacementSection />
            <NoteColoursSection />
          </div>
        )}

        {/* The things you set once: what language, and the two things the app
            does over the network on its own. */}
        {heading(
          'general',
          <div style={{ display: 'grid', gap: 16, padding: '14px 16px' }}>
            <ThemeSection
              show="language"
              pref={props.pref}
              themes={props.themes}
              onTheme={props.onTheme}
              lang={props.lang}
              onLang={props.onLang}
            />
            <EditorSection open={props.open} />
            <ChangesFoldSection />
            <FileLanguagesSection />
            <ProjectsSection open={props.open} />
            <AppLinksSection open={props.open} />
            <AdvancedSection
              show="network"
              experimentalFork={props.experimentalFork}
              onToggleExperimentalFork={props.onToggleExperimentalFork}
              {...(props.autoCheckUpdates !== undefined
                ? { autoCheckUpdates: props.autoCheckUpdates }
                : {})}
              {...(props.onToggleAutoCheckUpdates
                ? { onToggleAutoCheckUpdates: props.onToggleAutoCheckUpdates }
                : {})}
              {...(props.betaUpdates !== undefined ? { betaUpdates: props.betaUpdates } : {})}
              {...(props.onToggleBetaUpdates
                ? { onToggleBetaUpdates: props.onToggleBetaUpdates }
                : {})}
              {...(props.runningBeta ? { runningBeta: props.runningBeta } : {})}
              {...(props.statusPolling !== undefined
                ? { statusPolling: props.statusPolling }
                : {})}
              {...(props.onToggleStatusPolling
                ? { onToggleStatusPolling: props.onToggleStatusPolling }
                : {})}
            />
          </div>
        )}

        {/* Which AI new sessions start on, and which AIs are here (E40 item
            09, #1292). Self-contained: it reads `switchboard.ais` itself, so
            nothing new is threaded through this dialog's props. */}
        {heading(
          'ais',
          <>
            <AisSection open={props.open} />
            {/* issue 1651: Claude's own extra command-line options */}
            <ClaudeExtraArgsSection />
          </>
        )}

        {heading(
          'attention',
          <>
            <NeedsYouSoundSection open={props.open} />
            <AppBadgeSection />
            <KeepAwakeSection />
            <RepeatedFailureSection />
            <SpeakVoiceSection open={props.open} />
            <QuietHoursSection
              open={props.open}
              state={props.quiet}
              onSet={props.onSetQuietWindow}
            />
            <PushSection
              open={props.open}
              config={props.push}
              write={props.pushWrite ?? null}
              onSetPrefs={props.onSetPushPrefs}
              onSetSecret={props.onSetPushSecret}
              onTest={props.onTestPush}
            />
          </>
        )}

        {/* What a session may do on its own lives here: the mode a new one
            starts in first (#1804). Room is still left for the focus-stealing
            rule when it gets a control of its own. */}
        {heading(
          'sessions',
          <div style={{ display: 'grid', gap: 16, padding: '14px 16px' }}>
            {/* the mode a brand-new session starts at (#1804). Self-contained:
                its own store, no props here. */}
            <NewSessionModeSection />
            {/* a strip of their own, or in each project's workspace (issue 2253) */}
            <PinnedCardsSection />
            <DispatchRetireSection
              policy={props.dispatchRetire}
              onSet={props.onSetDispatchRetire}
            />
            {/* the phrases button under the prompt box (#1712). Self-contained
                like the AIs tab: the list is its own store, no props here. */}
            <QuickPhrasesSection />
            {/* how long a paste must be before the prompt box folds it into a
                chip (issue 1661). Self-contained: its own store. */}
            <PasteFoldSection />
            <ComposerListsSection />
            {/* the AI's suggested next prompt in the prompt box (#1635). Main's
                switch, read and written by the section itself. */}
            <PromptSuggestionsSection />
            {/* the note about a file the user changed (issue 2108). Its own store. */}
            <EditNoteSection />
            <RemoteControlAutoSection />
            {/* the footer's "Billing an API key" badge (issue 1920). Self-contained:
                its own store, no props here. */}
            <ApiKeyBadgeSection />
            {/* how many sessions a session may start (#1800); 0 = off */}
            <StartedSessionsSection />
            <CacheCountdownSection />
          </div>
        )}

        {/* How PM sessions run a job (issue 2143). Self-contained: main holds it
            all. Told when it is the tab showing, because its two texts are files
            that can change outside the app and are read again each time. */}
        {heading('pm', <PmSessionsSection shown={tab === 'pm'} />)}

        {heading(
          'diagnostics',
          <div style={{ display: 'grid', gap: 16, padding: '14px 16px' }}>
            <DiagnosticsSection
              perfCapture={props.perfCapture}
              onTogglePerfCapture={props.onTogglePerfCapture}
              {...(props.onRevealCapture ? { onRevealCapture: props.onRevealCapture } : {})}
              {...(props.hasCapture !== undefined ? { hasCapture: props.hasCapture } : {})}
            />
            <p data-settings-diagnostics-pointer style={{ margin: 0, fontSize: 11.5, color: 'var(--muted)' }}>
              {t('settings.diagnosticsPointer')}
            </p>
          </div>
        )}

        {heading(
          'advanced',
          <div style={{ display: 'grid', gap: 16, padding: '14px 16px' }}>
            <AdvancedSection
              show="fork"
              experimentalFork={props.experimentalFork}
              onToggleExperimentalFork={props.onToggleExperimentalFork}
            />
            {/* LAST on the last tab, i.e. the bottom of Settings (#1331): it is
                for the people who run this project's own tests, nobody else.
                Self-contained like the AIs tab — no props through here. */}
            <TestDisplaySection />
          </div>
        )}

        </div>
        </SettingsSearch>
        </SettingsIndexContext.Provider>
        <div
          style={{
            flexShrink: 0,
            display: 'flex',
            justifyContent: 'flex-end',
            padding: '10px 16px',
            borderBlockStart: '1px solid var(--border)',
            background: 'var(--panel)',
          }}
        >
          {/* A VISIBLE WAY OUT. Every control on this screen writes through on
              the click — there is nothing to save, so Done only closes, and
              saying anything stronger would be a lie about what it does. */}
          <SettingsButton onClick={close}>{t('settings.close')}</SettingsButton>
        </div>
      </div>
    </div>
  );
}
