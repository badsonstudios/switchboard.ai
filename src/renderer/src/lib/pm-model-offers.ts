// Which models and efforts the PM sessions page can offer (issue 2143).
//
// THE SAME SOURCE as the model picker and the footer's menu: a running
// session's own answer to `sessions.listModels`. Nothing else in the app knows
// the list, and a list typed in here would be wrong by the next model. So with
// no Claude session running there is nothing to ask, and the page says that.
//
// ANOTHER AI IS ASKED ITSELF (issue 2344), by main: it needs no session of it, and
// no turn.
import React from 'react';
import { CLAUDE_PROVIDER_ID } from '../../../shared/claude-extra-args';
import { readModels, startOffersOf, type CliModel } from '../../../shared/models';
import type { ControlVerdict } from '../../../shared/control';
import { ask } from './pm-settings';

export interface ModelOffer extends CliModel {
  /** its effort levels; empty for a model that has none */
  efforts: string[];
}

interface SessionsApi {
  cards?: () => Promise<Array<{ providerId?: string; liveId?: string }>>;
  listModels?: (liveId: string) => Promise<ControlVerdict>;
}

function api(): SessionsApi | undefined {
  return (globalThis as { window?: { switchboard?: { sessions?: SessionsApi } } }).window?.switchboard?.sessions;
}

/** the last list a session gave, for this run of the app */
let last: ModelOffer[] | null = null;

export function lastModelOffers(): ModelOffer[] | null {
  return last;
}

/** Ask the running Claude sessions, one after another, until one answers. Null when none did. */
export async function askModelOffers(): Promise<ModelOffer[] | null> {
  const cards = (await ask(() => api()?.cards?.())) ?? [];
  for (const card of cards) {
    const liveId = card.liveId;
    if (!liveId || card.providerId !== CLAUDE_PROVIDER_ID) continue;
    const v = await ask(() => api()?.listModels?.(liveId));
    if (!v?.ok) continue;
    const efforts = new Map(startOffersOf(v.response).map((o) => [o.value, o.efforts]));
    const offers = readModels(v.response).map((m) => ({ ...m, efforts: efforts.get(m.value) ?? [] }));
    if (offers.length > 0) return (last = offers);
  }
  return null;
}

/** The models of an AI other than Claude: undefined while it is asked, null when it could not say. */
export function useAiOffers(ai: string | undefined): ModelOffer[] | null | undefined {
  const [got, setGot] = React.useState<{ ai: string; offers: ModelOffer[] | null }>();
  React.useEffect(() => {
    if (ai === undefined) return;
    let alive = true;
    void ask(() => window.switchboard?.ais?.startOffers?.(ai)).then((offers) => {
      if (alive) setGot({ ai, offers: offers && offers.length > 0 ? offers : null });
    });
    return () => {
      alive = false;
    };
  }, [ai]);
  return got && got.ai === ai ? got.offers : undefined;
}

/** The list's own entry for a model, spelled as `start_session` matches it. */
export function offerFor(offers: readonly ModelOffer[], model: string): ModelOffer | undefined {
  return offers.find((o) => o.value.toLowerCase() === model.toLowerCase());
}

/** The efforts to offer beside a model: its own, or every one there is when its own are not known. */
export function effortsFor(offers: readonly ModelOffer[], model: string): string[] {
  const own = offerFor(offers, model);
  return own ? own.efforts : [...new Set(offers.flatMap((o) => o.efforts))];
}

/** Tests only: a module variable outlives the test that set it. */
export function resetModelOffersForTests(): void {
  last = null;
}
