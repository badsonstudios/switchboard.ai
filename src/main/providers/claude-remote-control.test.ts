// #1782: Claude's Remote Control on the wire — the request, the answer, and the
// one request the CLI may send back. Shapes from `spike/findings/1782-remote-control.md`.
import { describe, expect, it } from 'vitest';
import {
  readRemoteControlAnswer,
  remoteControlRequest,
  workSecretRefusal,
  workSecretRequestId,
  WORK_SECRET_REFUSAL,
} from './claude-remote-control';
import { createClaudeControls } from './claude-controls';
import { translateClaudeFrame } from './claude-events';

describe('remoteControlRequest', () => {
  it('turns it on with the name, and nothing else the CLI could act on', () => {
    expect(remoteControlRequest('sb-1', true, '  My   session ')).toEqual({
      type: 'control_request',
      request_id: 'sb-1',
      request: { subtype: 'remote_control', enabled: true, name: 'My session' },
    });
  });

  it('never sends a work secret, a reattach id or keep-on-exit', () => {
    const on = remoteControlRequest('sb-1', true, 'x')!;
    const off = remoteControlRequest('sb-2', false, 'x')!;
    for (const msg of [on, off]) {
      expect(msg.request).not.toHaveProperty('work_secret');
      expect(msg.request).not.toHaveProperty('reattach_session_id');
      expect(msg.request).not.toHaveProperty('keep_session_on_exit');
    }
  });

  it('turns it off with `enabled: false` alone', () => {
    expect(remoteControlRequest('sb-2', false, 'ignored')!.request).toEqual({ subtype: 'remote_control', enabled: false });
  });

  // the CLI reads `enabled` by truthiness: "false" or 1 would switch it ON
  it.each([['true'], ['false'], [1], [0], [null], [undefined], [{}]])('refuses enabled = %j before the wire', (v) => {
    expect(remoteControlRequest('sb-3', v, 'x')).toBeNull();
  });

  it('leaves an unusable name out rather than refusing', () => {
    expect(remoteControlRequest('sb-4', true, '   ')!.request).toEqual({ subtype: 'remote_control', enabled: true });
    expect(remoteControlRequest('sb-4', true, 42)!.request).toEqual({ subtype: 'remote_control', enabled: true });
    expect(remoteControlRequest('sb-4', true)!.request).toEqual({ subtype: 'remote_control', enabled: true });
  });

  it('caps a pasted-in name', () => {
    const name = String(remoteControlRequest('sb-5', true, 'a'.repeat(500))!.request.name);
    expect(name.length).toBe(80);
  });
});

describe('readRemoteControlAnswer', () => {
  const measured = {
    session_url: 'https://claude.ai/code/session_abc',
    connect_url: 'https://claude.ai/code?environment=env_abc',
    environment_id: 'env_abc',
    bridge_epoch: 2,
    bridge_session_id: 'session_abc',
    keeps_session_on_exit: false,
  };

  it('keeps the session address and the epoch, nothing else', () => {
    expect(readRemoteControlAnswer(measured)).toEqual({ link: 'https://claude.ai/code/session_abc', epoch: 2 });
  });

  it('drops an address that is not https, and an epoch that is not a number', () => {
    expect(readRemoteControlAnswer({ session_url: 'javascript:alert(1)', bridge_epoch: '2' })).toEqual({});
    expect(readRemoteControlAnswer({})).toEqual({});
  });
});

describe('the work-secret ask', () => {
  const ask = {
    type: 'control_request',
    request_id: 'cli-7',
    request: { subtype: 'remote_control_work_secret', session_id: 'session_abc' },
  };

  it('is recognised by its subtype, with the id at the top level', () => {
    expect(workSecretRequestId(ask)).toBe('cli-7');
    expect(workSecretRequestId({ ...ask, request_id: '' })).toBeNull();
    expect(workSecretRequestId({ type: 'control_request', request_id: 'x', request: { subtype: 'can_use_tool' } })).toBeNull();
    expect(workSecretRequestId({ type: 'control_response', request_id: 'x', request: ask.request })).toBeNull();
  });

  it('is answered with an error, nested the way every reply is', () => {
    expect(workSecretRefusal('cli-7')).toEqual({
      type: 'control_response',
      response: { subtype: 'error', request_id: 'cli-7', error: WORK_SECRET_REFUSAL },
    });
  });

  it("is refused by Claude's controls the moment it arrives, never left hanging", () => {
    const sent: unknown[] = [];
    const controls = createClaudeControls({ id: 's', send: (m) => (sent.push(m), true) });
    controls.receive!(ask);
    expect(sent).toEqual([workSecretRefusal('cli-7')]);
    // and nothing else is answered by that path
    controls.receive!({ type: 'control_request', request_id: 'cli-8', request: { subtype: 'can_use_tool' } });
    expect(sent).toHaveLength(1);
  });

  it('is reported by the translator, for the log', () => {
    expect(translateClaudeFrame(ask)).toEqual([{ type: 'remote-control', kind: 'refused-ask', what: 'work-secret' }]);
  });

  it('is not claimed as refused when it carries no id to answer', () => {
    expect(translateClaudeFrame({ ...ask, request_id: '' })).toEqual([]);
    expect(translateClaudeFrame({ type: 'control_request', request: ask.request })).toEqual([]);
  });
});

describe("Claude's remoteControl control", () => {
  /** a session whose CLI answers every request the way the probe measured */
  function session(answer: (req: Record<string, unknown>, id: string) => Record<string, unknown> | null) {
    const sent: Array<Record<string, unknown>> = [];
    const controls = createClaudeControls({
      id: 's',
      send: (m) => {
        const msg = m as Record<string, unknown>;
        sent.push(msg);
        const reply = answer(msg.request as Record<string, unknown>, msg.request_id as string);
        if (reply) queueMicrotask(() => controls.receive!(reply));
        return true;
      },
    });
    return { controls, sent };
  }
  const success = (id: string, response?: Record<string, unknown>) => ({
    type: 'control_response',
    response: { subtype: 'success', request_id: id, ...(response ? { response } : {}) },
  });

  it('on: answers the link and the epoch', async () => {
    const { controls, sent } = session((_r, id) =>
      success(id, { session_url: 'https://claude.ai/code/session_x', bridge_epoch: 1, bridge_session_id: 'session_x' })
    );
    await expect(controls.remoteControl!.set(true, 'Work')).resolves.toEqual({
      ok: true,
      response: { on: true, link: 'https://claude.ai/code/session_x', epoch: 1 },
    });
    expect(sent[0].request).toEqual({ subtype: 'remote_control', enabled: true, name: 'Work' });
  });

  it('off: the payload-free success reads as off', async () => {
    const { controls } = session((_r, id) => success(id));
    await expect(controls.remoteControl!.set(false)).resolves.toEqual({ ok: true, response: { on: false } });
  });

  it("a refusal passes the CLI's own sentence through", async () => {
    const { controls } = session((_r, id) => ({
      type: 'control_response',
      response: { subtype: 'error', request_id: id, error: 'Remote Control initialization failed' },
    }));
    await expect(controls.remoteControl!.set(true, 'Work')).resolves.toEqual({
      ok: false,
      reason: 'refused',
      message: 'Remote Control initialization failed',
    });
  });

  it('a non-boolean is refused before anything is written', async () => {
    const { controls, sent } = session(() => null);
    const verdict = await controls.remoteControl!.set('yes', 'Work');
    expect(verdict).toMatchObject({ ok: false, reason: 'invalid' });
    expect(sent).toEqual([]);
  });
});

describe('system:bridge_state', () => {
  it('becomes a remote-control link event, in the CLI’s word', () => {
    expect(
      translateClaudeFrame({ type: 'system', subtype: 'bridge_state', state: 'connected', bridge_epoch: 1 })
    ).toEqual([{ type: 'remote-control', kind: 'link', state: 'connected', epoch: 1 }]);
    expect(
      translateClaudeFrame({
        type: 'system',
        subtype: 'bridge_state',
        state: 'failed',
        detail: 'lost it',
        failure_kind: 'terminal',
        bridge_epoch: 3,
      })
    ).toEqual([
      { type: 'remote-control', kind: 'link', state: 'failed', detail: 'lost it', epoch: 3, failureKind: 'terminal' },
    ]);
    // a failure the CLI keeps the link through, and the rejoin after it
    expect(
      translateClaudeFrame({ type: 'system', subtype: 'bridge_state', state: 'failed', failure_kind: 'auth', bridge_epoch: 3 })
    ).toEqual([{ type: 'remote-control', kind: 'link', state: 'failed', epoch: 3, failureKind: 'auth' }]);
    expect(
      translateClaudeFrame({ type: 'system', subtype: 'bridge_state', state: 'connected', recovered: true, bridge_epoch: 3 })
    ).toEqual([{ type: 'remote-control', kind: 'link', state: 'connected', epoch: 3, recovered: true }]);
    // anything else in those fields is not passed on
    expect(
      translateClaudeFrame({ type: 'system', subtype: 'bridge_state', state: 'connected', recovered: 'yes', failure_kind: 7 })
    ).toEqual([{ type: 'remote-control', kind: 'link', state: 'connected' }]);
    // measured: `ready` arrives with no epoch
    expect(translateClaudeFrame({ type: 'system', subtype: 'bridge_state', state: 'ready' })).toEqual([
      { type: 'remote-control', kind: 'link', state: 'ready' },
    ]);
  });

  it('says nothing for a frame with no state', () => {
    const skipped: string[] = [];
    expect(translateClaudeFrame({ type: 'system', subtype: 'bridge_state' }, (w) => skipped.push(w))).toEqual([]);
    expect(skipped).toEqual(['stream bridge state ignored']);
  });
});
