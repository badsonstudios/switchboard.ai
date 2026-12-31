// The AIs in use on a PM's board, and how much of the week of each that is not Claude is
// used (issue 2345). Main pauses for those weeks and no others. Such an AI gives its windows with a session's usage; Claude
// says its own on another line (`usePlanReports`). The limit is the account's, so any
// session on that AI speaks for all of them. Main pauses by the same numbers
// (`main/pm/ai-weeks.ts`).
import React from 'react';
import { useTranslation } from 'react-i18next';
import { CLAUDE_AI_ID } from '../../../shared/ais';
import { answered } from '../../../shared/ipc/refusal';
import { aisInUse, type PmRecord } from '../../../shared/pm';
import type { PlanLimitWindow } from '../../../shared/usage-report';
import { sessionStore } from '../store/session-store';
import { aiItemFor, aiLook, getAisState, subscribeAis } from './ais-store';
import { resetWhen } from './plan-limit-view';
import { sessionExited } from './session-link';
import { startedByFor, subscribeStarted } from './started-sessions';

const WEEK_MINUTES = 7 * 24 * 60;

/** The weekly window among them that still stands, as `AiWeeks` reads it. */
export function weekIn(windows: readonly PlanLimitWindow[] | undefined, now: number): { percent: number; resetsAt: number } | undefined {
  const w = windows?.find((x) => x.windowMinutes === WEEK_MINUTES);
  const resetsAt = w?.resetsAt === undefined ? NaN : Date.parse(w.resetsAt);
  if (!w || !Number.isFinite(w.usedPercent) || !(resetsAt > now)) return undefined;
  return { percent: Math.min(100, Math.floor(w.usedPercent)), resetsAt };
}

const subscribeCards = (l: () => void): (() => void) => {
  const offs = [sessionStore.subscribe(l), subscribeStarted(l)];
  return () => offs.forEach((off) => off());
};

/** The AIs in use on this board, by id and the PM's own first, by the rule main pauses by (`aisInUse`). */
export function useAisInUse(record: PmRecord): readonly string[] {
  const ids = React.useSyncExternalStore(subscribeCards, () => {
    const { sessions } = sessionStore.getState();
    const card = (id: string): (typeof sessions)[number] | undefined => sessions.find((s) => s.id === id);
    return JSON.stringify(
      aisInUse(record, card(record.cardId)?.providerId ?? CLAUDE_AI_ID, (id) => {
        const c = card(id);
        return c && { ai: c.providerId ?? CLAUDE_AI_ID, reported: startedByFor(id)?.reported !== undefined, running: !sessionExited(c) };
      })
    );
  });
  return React.useMemo(() => JSON.parse(ids) as string[], [ids]);
}

export interface WeekOnAi {
  id: string;
  text: string;
  hint: string;
}

/** The weeks of those of these AIs that are not Claude. The array is to stay the same one while its AIs do. */
export function useWeeksOnAis(ids: readonly string[], now: number): WeekOnAi[] {
  const { t } = useTranslation();
  const ais = React.useSyncExternalStore(subscribeAis, getAisState);
  const [weeks, setWeeks] = React.useState<Readonly<Record<string, readonly PlanLimitWindow[]>>>({});
  /** the AIs a push has come for: newer than any pull, also one after another AI came into use */
  const pushedFor = React.useRef(new Set<string>());
  React.useEffect(() => {
    if (ids.every((ai) => ai === CLAUDE_AI_ID)) return;
    let alive = true;
    const pushed = pushedFor.current;
    const take = (raw: unknown, pulled: boolean): void => {
      const s = raw as { sessionId?: unknown; limits?: PlanLimitWindow[] } | null;
      const limits = s?.limits;
      if (!alive || !s || !Array.isArray(limits)) return;
      const ai = sessionStore.getState().sessions.find((c) => c.liveId === s.sessionId)?.providerId;
      if (ai === undefined || !ids.includes(ai) || (pulled && pushed.has(ai))) return;
      if (!limits.some((w) => w.windowMinutes === WEEK_MINUTES)) return;
      if (!pulled) pushed.add(ai);
      setWeeks((prev) => ({ ...prev, [ai]: limits }));
    };
    const api = window.switchboard?.sessions;
    const off = api?.onUsage?.((snap) => take(snap, false));
    void api?.usageAll?.()?.then(
      (raw) => {
        const all = answered(raw);
        if (Array.isArray(all)) for (const s of all) take(s, true);
      },
      () => undefined
    );
    return () => {
      alive = false;
      off?.();
    };
  }, [ids]);
  return ids
    .filter((id) => id !== CLAUDE_AI_ID)
    .map((id) => {
      const ai = aiLook(ais, id, '').name;
      if (!aiItemFor(ais.items, id)?.weekLimit) {
        return { id, text: t('pmBoard.week.unreadable'), hint: t('pmBoard.week.unreadableHint', { ai }) };
      }
      const w = weekIn(weeks[id], now);
      if (!w) return { id, text: t('pmBoard.week.unknown'), hint: t('pmBoard.week.hintOf', { ai }) };
      return {
        id,
        text: w.percent >= 100 ? t('pmBoard.week.reached') : t('pmBoard.week.used', { n: w.percent }),
        hint: t('pmBoard.week.resetsOf', { ai, when: resetWhen(w.resetsAt, now) }),
      };
    });
}
