// An item of a PM's job that has no worker session open, as a line in the
// Sessions list (issue 2256): one the PM has not started yet, one whose session
// was closed. An item WITH a worker session is that session's own row
// (`SessionRow`, `line`), so the two are drawn alike: number, title, stage.
//
// There is no session to open, so a click shows the board, which says what the
// item is waiting for. That starts nothing (`showBoard`).
import React from 'react';
import { useTranslation } from 'react-i18next';
import { boardRow, stageWord } from '../../../shared/pm-board';
import { currentJobs } from '../../../shared/pm';
import { MAX_RAIL_DEPTH } from '../lib/dispatch-lineage';
import { useListLook } from '../lib/list-look';
import { usePmRecord, useWaiting } from '../lib/pm-records';
import { showBoard } from '../lib/pm-role';
import { chipWord } from '../lib/pm-view';
import { NeedMark } from './NeedMark';
import { FOLD_ROOM, namesItem } from './PmRow';

export function ItemLine(props: { pm: string; /** `jobId/itemId` */ itemKey: string; depth: number }): React.JSX.Element | null {
  const { t } = useTranslation();
  const { look, plain } = useListLook();
  const record = usePmRecord(props.pm);
  const waiting = useWaiting();
  const job = currentJobs(record).find((j) => props.itemKey.startsWith(`${j.id}/`));
  const item = job?.items.find((i) => `${job.id}/${i.id}` === props.itemKey);
  if (!job || !item) return null;
  const row = boardRow(job, item, waiting);
  const title = item.title.trim() || item.id;
  const stage = !row.needsYou && !item.ending;
  // spelled as on a line with a session on it
  const word = stage ? stageWord(chipWord(t, row)) : chipWord(t, row);
  const why = t(item.sessions.length > 0 ? 'rail.itemClosed' : 'rail.itemNotStarted');
  const need = plain && row.needsYou ? <NeedMark kind="other" /> : null;
  const id = !namesItem(title, item.id) && (
    <span className="pm-item-id" data-pm-item={item.id}>
      {item.id}
    </span>
  );
  const state = (
    <span
      data-rail-state={props.itemKey}
      data-tone={row.tone}
      data-stage={plain && stage ? 'true' : undefined}
      style={
        plain
          ? { ['--word' as string]: 'var(--tone-ink)' }
          : { flexShrink: 0, fontFamily: 'var(--font-ui)', fontSize: 9, fontWeight: 700, color: 'var(--tone-ink)', whiteSpace: 'nowrap' }
      }
    >
      {look === 'column' && stage ? t('rail.stage', { stage: word }) : word}
    </span>
  );
  return (
    <div
      className="rail-row"
      data-item-line={item.id}
      data-under-pm={props.pm}
      data-needs-you={!!row.needsYou}
      data-need={plain && row.needsYou ? 'other' : undefined}
      data-rail-depth={props.depth}
      onClick={() => showBoard(props.pm)}
      // its title first: the row may have cut it
      title={`${title}\n${why}`}
      style={
        plain
          ? { ['--lvl' as string]: Math.min(props.depth, MAX_RAIL_DEPTH) }
          : {
              position: 'relative',
              display: 'flex',
              alignItems: 'center',
              columnGap: 9,
              paddingBlock: 4,
              paddingInlineEnd: 8,
              paddingInlineStart: 13 + FOLD_ROOM,
              borderRadius: 7,
              marginBlockEnd: 2,
            }
      }
    >
      {look === 'column' && need}
      {plain && <i aria-hidden className="item-glyph" />}
      <button
        type="button"
        className="rail-row-open"
        data-item-open={props.itemKey}
        aria-label={t('rail.itemSpoken', { id: item.id, title, state: word, why })}
        onClick={(e) => {
          e.stopPropagation();
          showBoard(props.pm);
        }}
        style={{
          flex: 1,
          minInlineSize: 0,
          background: 'transparent',
          border: 'none',
          padding: 0,
          margin: 0,
          textAlign: 'start',
          font: 'inherit',
          color: 'inherit',
          cursor: 'pointer',
        }}
      >
        <div data-row-line style={{ display: 'flex', alignItems: 'baseline', gap: 6, inlineSize: '100%' }}>
          {plain ? (
            <span data-row-name>
              {id}
              <span data-rail-title={props.itemKey}>{title}</span>
            </span>
          ) : (
            <>
              {id}
              <span
                data-rail-title={props.itemKey}
                style={{
                  flex: 1,
                  minInlineSize: 0,
                  fontSize: 11.5,
                  fontWeight: row.needsYou ? 700 : 500,
                  color: 'var(--text)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {title}
              </span>
            </>
          )}
          {plain ? <span data-row-tail>{state}</span> : state}
        </div>
      </button>
      {look === 'tree' && need}
    </div>
  );
}
