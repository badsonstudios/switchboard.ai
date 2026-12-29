// Who Codex says reviews the approvals of a session, read without a model turn
// (issue 2155). For `check:codex` only.
//
// THE SOURCE is the adapter's own log of its traffic with Codex, which it writes
// when `APP_SERVER_LOGS` names a folder (read and measured on 2.18.0): a line per
// message, `[IN]` to Codex and `[OUT]` from it. Nothing the adapter says over ACP
// carries the reviewer.
//
// TWO ANSWERS, because two things keep the user the reviewer and each hides the
// loss of the other from an approval turn:
//   opened  what Codex answers to `thread/start`, before our engine has said
//           anything: `CODEX_CONFIG`'s doing
//   set     what Codex says back after a `thread/settings/update` that named a
//           reviewer: the mode the engine sets on every open

export interface ReviewersSeen {
  opened: string[];
  set: string[];
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | undefined => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : undefined);

export function reviewersInLog(log: string): ReviewersSeen {
  const seen: ReviewersSeen = { opened: [], set: [] };
  const starts = new Set<unknown>();
  let asked = 0;
  for (const line of log.split(/\r?\n/)) {
    const m = /\[(IN|OUT)\] (\{.*\})\s*$/.exec(line);
    if (!m) continue;
    let msg: Obj | undefined;
    try {
      msg = obj(JSON.parse(m[2]));
    } catch {
      continue;
    }
    if (!msg) continue;
    if (m[1] === 'IN') {
      if (msg.method === 'thread/start') starts.add(msg.id);
      if (msg.method === 'thread/settings/update' && obj(msg.params)?.approvalsReviewer !== undefined) asked += 1;
    } else if (msg.method === undefined && starts.delete(msg.id)) {
      seen.opened.push(named(obj(msg.result)?.approvalsReviewer) ?? 'not named');
    } else if (msg.method === 'thread/settings/updated' && asked > 0) {
      asked -= 1;
      seen.set.push(reviewerIn(msg.params) ?? 'not named');
    }
  }
  return seen;
}

const named = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/** The notification nests the settings; where exactly is the adapter's affair. */
function reviewerIn(v: unknown): string | undefined {
  const o = obj(v);
  if (!o) return undefined;
  const here = named(o.approvalsReviewer);
  if (here !== undefined) return here;
  for (const inner of Object.values(o)) {
    const found = reviewerIn(inner);
    if (found !== undefined) return found;
  }
  return undefined;
}
