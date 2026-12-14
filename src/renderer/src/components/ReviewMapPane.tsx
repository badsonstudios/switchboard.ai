// The Review map tab's body (issue 1116, DESIGN §5.36): a session's change as a
// collapsible tree read left to right — the change, then folders, then files,
// then functions. Read-only. A click on a file or a function opens the Changes
// tab at that file, scrolled to the change.
//
// ⚠️ **AN EARLY VERSION, AND IT SAYS SO ON SCREEN.** This is the spike the ticket
// asks for: does a map beat the file list? Groups are by folder only, and there
// are no risk scores, explanations, relationship lines or comments — each of
// those needs Claude, and the spike may not spend subscription tokens.
// `spike/findings/1116-review-map.md` is the record.
//
// ⚠️ **IT KNOWS NOTHING ABOUT TABS.** `onOpen` is given by the host in
// `panels.tsx`, which is what knows that "open at a hunk" means the Changes
// tab's remembered place plus a view switch. Moving the map to a pop-out later
// is a new host, not a rewrite.
import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errorText } from '../../../shared/error-text';
import { buildMapFor, type MapAnswer } from '../lib/review-map/client';
import { countLevel, type MapNode } from '../lib/review-map/model';
import { markMapShowing } from '../lib/review-map/showing';
import '../theme/review-map.css';

const NL = String.fromCharCode(10);

const KIND_INK: Record<MapNode['kind'], string> = {
  added: 'var(--diff-added)',
  modified: 'var(--accent-indigo)',
  removed: 'var(--diff-removed)',
};

/** The folder boxes' ids: folding them all is "fold to folders". */
function groupIds(root: MapNode): string[] {
  return root.children.map((g) => g.id);
}

function extOf(path: string | undefined): string | null {
  if (!path) return null;
  const m = /\.([a-z0-9]+)$/i.exec(path);
  return m ? m[1].toUpperCase() : null;
}

export function ReviewMapPane(props: {
  folder: string;
  /** the card this map is on: while it shows, its tab stays enabled (`showing.ts`) */
  cardId?: string;
  /** open `path` in the Changes tab with `line` (modified side, 1-based) in view */
  onOpen: (path: string, line: number) => void;
  /** swapped in tests; the real one reads git and runs the worker */
  build?: (folder: string, signal: AbortSignal) => Promise<MapAnswer>;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [answer, setAnswer] = useState<MapAnswer | null>(null);
  const [builds, setBuilds] = useState(0);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const build = props.build ?? buildMapFor;

  useEffect(() => {
    markMapShowing(props.cardId, true);
    return () => markMapShowing(props.cardId, false);
  }, [props.cardId]);

  // another folder is another tree: what was folded in the last one means nothing
  useEffect(() => {
    setCollapsed(new Set());
  }, [props.folder]);

  useEffect(() => {
    // ABORTED on folder change, on redraw and on leaving the tab: the answer is
    // dropped (so a slower, older build cannot land last) AND the work stops —
    // reads and the worker — rather than running on unseen (found in review)
    const ctl = new AbortController();
    setAnswer(null);
    void build(props.folder, ctl.signal).then(
      (a) => {
        if (!ctl.signal.aborted) setAnswer(a);
      },
      (e: unknown) => {
        if (!ctl.signal.aborted) setAnswer({ kind: 'unavailable', why: 'worker', detail: errorText(e) });
      }
    );
    return () => ctl.abort();
    // `build` is stable: the module's own function, or one a test holds
  }, [props.folder, builds, build]);

  const map = answer?.kind === 'map' ? answer.map : null;
  const counts = useMemo(
    () =>
      map
        ? {
            files: countLevel(map, 'file'),
            groups: countLevel(map, 'group'),
            fns: countLevel(map, 'function'),
          }
        : null,
    [map]
  );

  const toggle = (id: string): void =>
    setCollapsed((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const renderNode = (n: MapNode): React.JSX.Element => {
    const open = !collapsed.has(n.id);
    const hasKids = n.children.length > 0;
    const label =
      n.level === 'change'
        ? t('reviewMap.change')
        : n.level === 'group'
          ? n.label || t('reviewMap.root')
          : n.level === 'other'
            ? t('reviewMap.other')
            : n.label;
    const clickable = n.path !== undefined && n.line !== undefined;
    const ext = n.level === 'file' ? extOf(n.path) : null;
    const title =
      n.level === 'other'
        ? t('reviewMap.otherCount', { count: n.hunks ?? 0 })
        : n.level === 'file' && n.noFunctions
          ? `${n.path}\n${t(`reviewMap.noFunctions.${n.noFunctions}`)}`
          : n.path;
    const body = (
      <>
        <span className="rmap-label">{label}</span>
        {ext && <span className="rmap-ext">{ext}</span>}
        <span className="rmap-meta">
          {n.level !== 'change' && n.level !== 'group' && (
            <span className="rmap-kind" style={{ color: KIND_INK[n.kind] }}>
              {t(`reviewMap.kind.${n.kind}`)}
            </span>
          )}
          {(n.adds ?? 0) > 0 && <span style={{ color: 'var(--diff-added)' }}>{t('scm.plus', { n: n.adds })}</span>}
          {(n.dels ?? 0) > 0 && <span style={{ color: 'var(--diff-removed)' }}>{t('scm.minus', { n: n.dels })}</span>}
        </span>
      </>
    );
    return (
      <div className="rmap-node" key={n.id} data-level={n.level}>
        <div
          className="rmap-box"
          data-testid="rmap-box"
          data-node={n.id}
          data-kind={n.kind}
          style={{ borderInlineStartColor: KIND_INK[n.kind] }}
          title={title}
        >
          {hasKids && (
            <button
              type="button"
              className="rmap-toggle"
              aria-expanded={open}
              aria-label={t(open ? 'reviewMap.fold' : 'reviewMap.unfold', { name: label })}
              onClick={() => toggle(n.id)}
            >
              {open ? '▾' : '▸'}
            </button>
          )}
          {clickable ? (
            // NO aria-label: the box's own words (name, kind, +/−) are its name,
            // and a label would hide them from a screen reader (found in review).
            // The hint is the tooltip.
            <button
              type="button"
              className="rmap-open"
              title={title ? `${title}${NL}${t('reviewMap.openHint')}` : t('reviewMap.openHint')}
              onClick={() => props.onOpen(n.path!, n.line!)}
            >
              {body}
            </button>
          ) : (
            <span className="rmap-open rmap-static">{body}</span>
          )}
          {hasKids && !open && <span className="rmap-hidden">{t('reviewMap.hidden', { count: n.children.length })}</span>}
        </div>
        {hasKids && open && <div className="rmap-children">{n.children.map(renderNode)}</div>}
      </div>
    );
  };

  return (
    <div className="rmap" data-testid="review-map">
      <div className="diff-toolbar rmap-toolbar">
        <span className="rmap-early" title={t('reviewMap.earlyHint')}>
          {t('reviewMap.early')}
        </span>
        {answer?.kind === 'map' && counts && (
          <span
            className="rmap-summary"
            data-testid="rmap-summary"
            title={t('reviewMap.timing', {
              total: Math.round(answer.stats.totalMs),
              read: Math.round(answer.stats.readMs),
              diff: Math.round(answer.stats.diffMs),
              parse: Math.round(answer.stats.parseMs),
            })}
          >
            {t('reviewMap.summary', counts)}
          </span>
        )}
        <span style={{ flex: 1 }} />
        {map && (
          <>
            <button type="button" className="diff-btn" onClick={() => setCollapsed(new Set())}>
              {t('reviewMap.expandAll')}
            </button>
            <button type="button" className="diff-btn" onClick={() => setCollapsed(new Set(groupIds(map)))}>
              {t('reviewMap.collapseAll')}
            </button>
          </>
        )}
        <button
          type="button"
          className="diff-btn"
          data-testid="rmap-refresh"
          title={t('reviewMap.refreshHint')}
          onClick={() => setBuilds((n) => n + 1)}
        >
          {t('reviewMap.refresh')}
        </button>
      </div>
      <div className="rmap-scroll">
        {answer === null && (
          <div className="rmap-note" role="status">
            {t('reviewMap.building')}
          </div>
        )}
        {answer?.kind === 'clean' && (
          <div className="rmap-note" role="status">
            {t('reviewMap.clean')}
          </div>
        )}
        {answer?.kind === 'unavailable' && (
          <div className="rmap-note" role="status" data-testid="rmap-unavailable">
            {t('reviewMap.unavailable', {
              reason: answer.detail
                ? `${t(`reviewMap.why.${answer.why}`)}: ${answer.detail}`
                : t(`reviewMap.why.${answer.why}`),
            })}
          </div>
        )}
        {answer?.kind === 'map' && (
          <>
            {renderNode(answer.map)}
            {answer.omitted > 0 && <div className="rmap-note">{t('reviewMap.omitted', { count: answer.omitted })}</div>}
          </>
        )}
      </div>
    </div>
  );
}
