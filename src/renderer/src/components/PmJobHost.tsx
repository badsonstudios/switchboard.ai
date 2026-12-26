// When the job form is open, and what its buttons do (issue 2143, part B).
//
// Mounted once by App. The + PM button and the session menu reach it through
// `lib/pm-role.ts`, and it is drawn in the window it was asked for in: a
// popped-out session's menu opens it there (`SessionGrid`'s `inDocument`, for
// its reason).
//
// THE USER'S WORDS OUTLIVE THE FORM. They are saved as they are typed and go
// only when `pm:changed` shows the job. A new session that opened and would
// not take its job brings the form back; one that never started has its job
// offered by the next + PM.
//
// WHERE it works is not one of those words (issue 2193): each + PM asks
// `lib/pm-project.ts` afresh, or is told by the project it was pressed on. Only
// a job that was started already, and never began, is for the project it was
// started for: another project's + PM does not see it.
import React from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { answered } from '../../../shared/ipc/refusal';
import { CLAUDE_PROVIDER_ID } from '../../../shared/claude-extra-args';
import { readModels, type CliModel } from '../../../shared/models';
import { pathKey } from '../../../shared/projects';
import { jobRunning, pmDefaults, type Job, type PmSettings } from '../../../shared/pm';
import type { PmRulesFile } from '../../../shared/pm-rules';
import type { RailProject, RailSession } from '../model/types';
import { announce } from '../lib/live-region';
import { baseName } from '../lib/document-kind';
import { nativeAlert } from '../lib/native-dialog';
import { getNewSessionMode } from '../lib/new-session-mode';
import {
  dropJobDraft,
  emptyDraft,
  handDraftTo,
  jobHandedBack,
  jobRequestOf,
  loadJobDraft,
  saveJobDraft,
  settleJobDrafts,
  undelivered,
  unsent,
  type JobDraft,
} from '../lib/pm-job-draft';
import { isChanged, noChanges, type JobChanges } from '../lib/pm-job-edit';
import { inProject, looseFolder, newPmFolder, type Clicked } from '../lib/pm-project';
import { pmRecordFor } from '../lib/pm-records';
import { applyPmChange, initPmRoles, pmRefusalWords, pmRoleOf, setPmActions } from '../lib/pm-role';
import { PmJobDialog, type PmJobFolder, type PmJobTarget } from './PmJobDialog';
import { PmJobEdit } from './PmJobEdit';

export interface PmJobHostProps {
  sessions: readonly RailSession[];
  projects: readonly RailProject[];
  activeCard: string | null | undefined;
  /** what was last clicked in the Sessions list, read when + PM is pressed */
  lastClicked?: () => Clicked;
  /** add the card that takes the start main is holding; its id, or null when there is nowhere to put one */
  openCard: (folder: string, title: string, startId: string) => Promise<string | null>;
}

type Note = 'notSent' | 'undelivered';
interface Ask {
  seq: number;
  /** absent: a new PM session */
  cardId?: string;
  /** the job of that session, to be changed: `PmJobEdit` has the form, and `draft` is not used */
  edit?: Job;
  /** what was changed in that form and is not saved: nothing keeps it but this */
  changes?: JobChanges;
  doc: Document | null;
  /** where the keyboard was, for when the form has done its work */
  from: HTMLElement | null;
  /** a new PM session for this project and no other: its own + PM was pressed */
  only?: { id: string; name: string };
  /** a new PM session, for a job this card was given and never began */
  owed?: string;
  draft: JobDraft;
  note?: Note;
}

/** The form is for a new job after all: what was owed is given up, or has begun. */
function ownAgain(a: Ask, draft: JobDraft): Ask {
  const own: Ask = { ...a, draft: unsent(draft) };
  delete own.owed;
  delete own.note;
  return own;
}

/** Something in this form would be lost with it. The words of a new job are saved; a change to a running one is not. */
const unsaved = (a: Ask): boolean => a.edit !== undefined && a.changes !== undefined && isChanged(a.changes);

const isRunning = (s: RailSession | undefined): boolean =>
  !!s?.liveId && s.status !== 'ended' && s.status !== 'suspended' && s.status !== 'not-started';

/** The projects, and the folder in use when it is not one of theirs. */
export function jobFolders(projects: readonly RailProject[], ...others: (string | undefined)[]): PmJobFolder[] {
  const out: PmJobFolder[] = projects.map((p) => ({ path: p.primaryPath, name: p.name }));
  for (const f of others) {
    if (f && !out.some((o) => pathKey(o.path) === pathKey(f))) out.push({ path: f, name: baseName(f) });
  }
  return out;
}

export function PmJobHost(props: PmJobHostProps): React.JSX.Element | null {
  const { t } = useTranslation();
  // the first is on screen; one behind it is a job that was handed back while
  // another form was open
  const [asks, setAsks] = React.useState<readonly Ask[]>([]);
  const [settings, setSettings] = React.useState<PmSettings | null>(null);
  const [models, setModels] = React.useState<readonly CliModel[]>([]);
  const [busy, setBusy] = React.useState(false);
  /** why the form `seq` would not start */
  const [error, setError] = React.useState<{ seq: number; words: string } | undefined>();
  /** the project rules of the folder the open form is for; `null` = none */
  const [rules, setRules] = React.useState<{ folder: string; file: PmRulesFile | null } | undefined>();
  const reading = React.useRef<{ folder: string; file: Promise<PmRulesFile | null> } | undefined>(undefined);
  const [picked, setPicked] = React.useState<string | undefined>();
  const seq = React.useRef(0);
  const now = React.useRef(props);
  now.current = props;
  const busyNow = React.useRef(false);
  const ask = asks[0] as Ask | undefined;
  const openForms = React.useRef(asks);
  openForms.current = asks;
  const waitText = t('pmJob.defaultText');
  const untouched = React.useCallback((d: JobDraft): boolean => d.text.trim() === waitText.trim(), [waitText]);
  // the text the form came with is not the user's: it is no draft
  const keep = (d: JobDraft, cardId?: string): void => {
    if (!cardId && untouched(d)) dropJobDraft();
    else saveJobDraft(d, cardId);
  };

  const close = React.useCallback((one: Ask): void => {
    setAsks((all) => all.filter((a) => a.seq !== one.seq));
  }, []);

  const open = React.useCallback(
    (cardId?: string, view?: Window, note?: Note, projectId?: string): void => {
      // a start under way owns the form until main has answered it
      if (busyNow.current && !note) return;
      const p = now.current;
      const only = cardId ? undefined : p.projects.find((x) => x.id === projectId);
      let draft = loadJobDraft(cardId);
      let owed: string | undefined;
      if (!cardId && !draft) {
        const found = undelivered(
          p.sessions,
          openForms.current.map((a) => a.cardId),
          (d, from) => {
            // with only the words the form came with, there is nothing to give back
            if (untouched(d)) dropJobDraft(from);
            else return !only || inProject(only, d.folder);
            return false;
          }
        );
        draft = found?.draft;
        owed = found?.cardId;
      }
      const why = note ?? (owed ? 'undelivered' : undefined);
      draft ??= emptyDraft();
      if (!cardId) {
        // only a job that was started before has a folder of its own
        const folder = draft.folder ?? only?.primaryPath ?? newPmFolder({ ...p, clicked: p.lastClicked?.() ?? null });
        draft = { ...draft, folder, text: draft.text.trim() === '' ? waitText : draft.text };
      }
      const doc = view && !view.closed ? view.document : null;
      const one: Ask = {
        seq: ++seq.current,
        ...(cardId ? { cardId } : {}),
        doc,
        from: (doc ?? document).activeElement as HTMLElement | null,
        ...(only ? { only: { id: only.id, name: only.name } } : {}),
        ...(owed ? { owed } : {}),
        draft,
        ...(why ? { note: why } : {}),
      };
      // asked for by hand it takes the screen (the one it replaces is saved, or
      // comes back after it); handed back, it waits its turn
      setAsks((all) => {
        const others = all.filter((a) => a.cardId !== cardId && (!cardId || a.owed !== cardId));
        return note ? [...others, one] : [one, ...others.filter((a) => a.note === 'notSent' || unsaved(a))];
      });
      // asked for in a popped-out window that then closes: the form goes with
      // it, and its words are kept
      if (doc) view?.addEventListener('pagehide', () => close(one), { once: true });
    },
    [close, untouched, waitText]
  );

  /** The form of the job that this PM session is on, to change it. */
  const edit = React.useCallback(
    (cardId: string, view?: Window): void => {
      const job = pmRecordFor(cardId)?.job;
      if (busyNow.current || !job || job.state === 'finished') return;
      const doc = view && !view.closed ? view.document : null;
      const same = (a: Ask): boolean => a.cardId === cardId && a.edit?.id === job.id;
      // open already, perhaps in another window: it comes here, with what is not saved
      const { changes } = openForms.current.find(same) ?? {};
      const one: Ask = {
        seq: ++seq.current,
        cardId,
        edit: job,
        ...(changes ? { changes } : {}),
        doc,
        from: (doc ?? document).activeElement as HTMLElement | null,
        draft: emptyDraft(),
      };
      setAsks((all) => [one, ...all.filter((a) => a.note === 'notSent' || (unsaved(a) && !same(a)))]);
      if (!doc) return;
      // that window closes: with something in it that is not saved, the form goes on in this one
      const gone = (): void =>
        setAsks((all) => all.flatMap((a) => (a.seq !== one.seq ? [a] : unsaved(a) ? [{ ...a, doc: null, from: null }] : [])));
      view?.addEventListener('pagehide', gone, { once: true });
    },
    []
  );

  // ── the role, and the news about a job ────────────────────────────────────
  React.useEffect(() => {
    const pm = window.switchboard?.pm;
    if (!pm) return;
    const off = pm.onChanged?.((c) => {
      if (typeof c?.cardId !== 'string') return;
      applyPmChange(c);
      if (jobRunning(c.record)) {
        dropJobDraft(c.cardId);
        setAsks((all) => all.map((a) => (a.owed === c.cardId ? ownAgain(a, a.draft) : a)));
      }
      if (typeof c.notSent === 'string') {
        jobHandedBack(c.cardId, c.notSent);
        open(c.cardId, undefined, 'notSent');
      }
    });
    void pm
      .all?.()
      .then((all) => {
        const list = answered(all);
        if (!Array.isArray(list)) return;
        initPmRoles(list);
        settleJobDrafts(list);
      })
      .catch(() => undefined); // fail-open: no role is known until the next push
    return off;
  }, [open]);

  React.useEffect(() => {
    // a bridge without PM sessions offers none of this
    if (!window.switchboard?.pm) return;
    setPmActions({
      openForm: (cardId, view, projectId) => open(cardId, view, undefined, projectId),
      editJob: edit,
      turnOff: (cardId, view) => {
        const refused = (words: string): void => nativeAlert(words, view);
        void Promise.resolve(window.switchboard.pm.setRole(cardId, false))
          .then((raw) => {
            const a = answered(raw);
            if (a?.ok) announce(t('pmJob.offDone'));
            else if (!a) refused(t('pmJob.offNoAnswer'));
            // the menu that was open had not heard of the job yet
            else refused(a.reason === 'job-running' ? t('pmJob.menu.offRunning') : pmRefusalWords(t, a));
          })
          .catch(() => refused(t('pmJob.offNoAnswer')));
      },
      resume: (cardId, view) => {
        const refused = (words: string): void => nativeAlert(words, view);
        void Promise.resolve(window.switchboard.pm.control(cardId, 'resume'))
          .then((raw) => {
            const a = answered(raw);
            if (a?.ok) announce(t('pmJob.resumed'));
            else if (!a) refused(t('pmJob.resumeNoAnswer'));
            else refused(a.reason === 'not-running' ? t('pmBoard.control.notRunning') : pmRefusalWords(t, a));
          })
          .catch(() => refused(t('pmJob.resumeNoAnswer')));
      },
    });
    return () => setPmActions(null);
  }, [open, edit, t]);

  // ── what the open form reads ──────────────────────────────────────────────
  const openSeq = ask?.seq;
  React.useEffect(() => {
    if (openSeq === undefined) return;
    setError(undefined);
    setPicked(undefined);
    let live = true;
    const pm = window.switchboard.pm;
    const off = pm.onSettingsChanged?.((s) => {
      if (live) setSettings(s);
    });
    void Promise.resolve(pm.getSettings?.())
      .then((raw) => answered(raw))
      .catch(() => undefined)
      // unreadable: the shipped settings, so the form still works, and main
      // checks whatever it sends
      .then((s) => {
        if (live) setSettings((held) => s ?? held ?? pmDefaults());
      });
    // any running Claude session can say which models this install has
    const asked = now.current.sessions.find((s) => s.providerId === CLAUDE_PROVIDER_ID && isRunning(s))?.liveId;
    if (asked) {
      void Promise.resolve(window.switchboard.sessions?.listModels?.(asked))
        .then((raw) => {
          const v = answered(raw);
          if (live && v?.ok) setModels(readModels(v.response));
        })
        .catch(() => undefined); // the names in Settings are offered instead
    }
    return () => {
      live = false;
      off?.();
    };
  }, [openSeq]);

  // read each time the form opens and each time its folder changes: the file
  // may have come in with a pull a minute ago
  const folder = ask && (ask.cardId ? props.sessions.find((s) => s.id === ask.cardId)?.folder : ask.draft.folder);
  React.useEffect(() => {
    if (openSeq === undefined || !folder) return;
    let live = true;
    const file = Promise.resolve(window.switchboard.pm.rulesFor?.(folder))
      .then((raw) => answered(raw) ?? null)
      .catch(() => null); // main reads them itself when the job starts
    reading.current = { folder, file };
    void file.then((got) => {
      if (live) setRules({ folder, file: got });
    });
    return () => {
      live = false;
    };
  }, [openSeq, folder]);

  if (!ask || !settings) return null;

  const session = props.sessions.find((s) => s.id === ask.cardId);
  const rulesFile = rules && rules.folder === folder ? (rules.file ?? undefined) : undefined;
  /** the card its words are kept under */
  const slot = ask.cardId ?? ask.owed;
  const setDraft = (next: JobDraft): void => {
    setError(undefined);
    // emptied, the job that never began is given up: what comes now is a new one
    const givenUp = ask.owed !== undefined && next.text.trim() === '';
    if (givenUp) dropJobDraft(ask.owed);
    else keep(next, slot);
    setAsks((all) => all.map((a) => (a.seq !== ask.seq ? a : givenUp ? ownAgain(a, next) : { ...a, draft: next })));
  };

  /** the one project it is for, by the name it has now, or had when the form opened */
  const onlyName = ask.only && (props.projects.find((p) => p.id === ask.only?.id)?.name ?? ask.only.name);
  const placeName = (folder = ''): string =>
    onlyName ?? jobFolders(props.projects, folder).find((f) => pathKey(f.path) === pathKey(folder))?.name ?? '';

  /** Null when it started, else why not. */
  const startIt = async (draft: JobDraft): Promise<string | null> => {
    // Start pressed before the file was read: wait for it, or the stages would be
    // those of a job without a start command
    const file = rulesFile ?? (reading.current?.folder === folder ? await reading.current?.file : null);
    // …and a file that cannot be used has a warning the user has not seen yet
    if (!rulesFile && file?.lock) return pmRefusalWords(t, { reason: 'rules-locked' });
    const request = jobRequestOf(draft, settings, file?.rules);
    if (ask.cardId) {
      const a = answered(await window.switchboard.pm.startJob(ask.cardId, request));
      if (!a?.ok) return pmRefusalWords(t, a ?? null);
      dropJobDraft(ask.cardId);
      return null;
    }
    const a = answered(
      await window.switchboard.pm.create({
        ...request,
        folder: draft.folder ?? '',
        mode: getNewSessionMode(),
        // a session is named after how its job starts, and this text says nothing there
        ...(draft.text.trim().startsWith(waitText.trim()) ? { title: t('pmJob.defaultName', { project: placeName(draft.folder) }) } : {}),
      })
    );
    if (!a?.ok) return pmRefusalWords(t, a ?? null);
    const cardId = await props.openCard(a.folder, a.title, a.startId);
    if (!cardId) return t('pmJob.refused.noCard');
    handDraftTo(cardId, draft);
    if (ask.owed) dropJobDraft(ask.owed);
    // the push may have beaten the line above
    if (['running', 'paused'].includes(pmRoleOf(cardId))) dropJobDraft(cardId);
    return null;
  };
  const start = async (): Promise<void> => {
    if (busyNow.current) return;
    busyNow.current = true;
    setBusy(true);
    setError(undefined);
    keep(ask.draft, slot);
    const refused = await startIt(ask.draft).catch(() => t('pmJob.refused.noAnswer'));
    busyNow.current = false;
    setBusy(false);
    if (refused !== null) return setError({ seq: ask.seq, words: refused });
    close(ask);
    announce(t('pmJob.started'));
    // a new session's card takes the keyboard itself
    if (ask.cardId) requestAnimationFrame(() => ask.from?.focus?.());
  };

  const pick = async (): Promise<void> => {
    const chosen = answered(await window.switchboard.sessions.pickFolder().catch(() => null));
    if (!chosen) return;
    // one already in the list is that entry, however the picker spelled it
    const folder = props.projects.find((p) => pathKey(p.primaryPath) === pathKey(chosen))?.primaryPath ?? chosen;
    setPicked(folder);
    setDraft({ ...ask.draft, folder });
  };

  const inItsWindow = (form: React.JSX.Element): React.JSX.Element =>
    ask.doc && ask.doc !== document && ask.doc.body ? createPortal(form, ask.doc.body) : form;

  if (ask.cardId && ask.edit) {
    return inItsWindow(
      <PmJobEdit
        key={ask.seq}
        cardId={ask.cardId}
        job={ask.edit}
        title={session?.title ?? ''}
        running={isRunning(session)}
        settings={settings}
        models={models}
        {...(rulesFile ? { rules: rulesFile } : {})}
        changes={ask.changes ?? noChanges()}
        onChanges={(changes) => setAsks((all) => all.map((a) => (a.seq === ask.seq ? { ...a, changes } : a)))}
        busy={busy}
        onBusy={(b) => {
          busyNow.current = b;
          setBusy(b);
        }}
        onClose={(saved) => {
          close(ask);
          if (saved) requestAnimationFrame(() => ask.from?.focus?.());
        }}
      />
    );
  }

  const target: PmJobTarget = ask.cardId
    ? {
        kind: 'session',
        title: session?.title ?? '',
        make: pmRoleOf(ask.cardId) === 'none',
        running: isRunning(session),
      }
    : { kind: 'new', ...(onlyName !== undefined ? { only: onlyName } : {}) };

  return inItsWindow(
    <PmJobDialog
      key={ask.seq}
      target={target}
      folders={jobFolders(props.projects, looseFolder(props), picked, ask.draft.folder)}
      waitText={waitText}
      onPickFolder={() => void pick()}
      settings={settings}
      models={models}
      {...(rulesFile ? { rules: rulesFile } : {})}
      draft={ask.draft}
      onDraft={setDraft}
      {...(ask.note ? { note: t(`pmJob.note.${ask.note}`) } : {})}
      {...(error?.seq === ask.seq ? { error: error.words } : {})}
      busy={busy}
      onStart={() => void start()}
      onCancel={() => close(ask)}
    />
  );
}
