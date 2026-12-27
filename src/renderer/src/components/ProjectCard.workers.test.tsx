// @vitest-environment jsdom
// A session's helpers (issues 1776 and 2256): counted on its row, and one slim
// line for each when that is opened.
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { HelperRows, HelpersLine, WorkerRollup } from './WorkerRow';
import { resetWorkersForTest, setWorkers } from '../lib/session-workers';
import type { SessionWorker } from '../../../shared/session-workers';

const worker = (id: string, over: Partial<SessionWorker> = {}): SessionWorker => ({
  id,
  description: `Ticket ${id}`,
  state: 'working',
  startedAt: Date.now() - 12 * 60_000,
  ...over,
});

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let host: HTMLElement;
let root: Root;
const render = (node: React.JSX.Element): void => act(() => root.render(node));
const click = (el: Element): void => act(() => void el.dispatchEvent(new MouseEvent('click', { bubbles: true })));
const rows = (): HTMLElement[] => [...host.querySelectorAll<HTMLElement>('[data-worker-row]')];

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});
beforeEach(() => {
  resetWorkersForTest();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('one line for each helper', () => {
  it('has its name, its state, how long, and what it is doing; and whose it is', () => {
    act(() =>
      setWorkers('c', [
        worker('a', { activity: 'running npm test' }),
        // in a worktree of its own or not, finished or not: it is here all the same
        worker('b', { worktree: 'c:/wt/beta/', state: 'done', endedAt: Date.now(), activity: 'opened the PR' }),
      ])
    );
    render(<HelperRows cardId="c" sessionTitle="Orchestrator" />);
    expect(rows().map((r) => [r.dataset.workerRow, r.dataset.workerState, r.dataset.workerOf])).toEqual([
      ['a', 'working', 'c'],
      ['b', 'done', 'c'],
    ]);
    const [a] = rows();
    expect(a.querySelector('[data-worker-name]')?.textContent).toBe('Ticket a');
    expect(a.querySelector('[data-worker-status]')?.textContent).toContain('working');
    expect(a.querySelector('[data-worker-status]')?.textContent).toContain('12 min');
    expect(a.querySelector('[data-worker-activity]')?.textContent).toBe('running npm test');
    // it sits under its session, so whose it is, is only said to a screen reader
    expect(a.textContent).not.toContain('Orchestrator');
    expect(a.outerHTML).toMatch(/aria-label="[^"]*Orchestrator/);
  });

  it('follows them as they end and new ones start, and has none of another session', () => {
    act(() => setWorkers('c', [worker('a')]));
    render(<HelperRows cardId="c" sessionTitle="O" />);
    act(() => setWorkers('elsewhere', [worker('x')]));
    act(() => setWorkers('c', [worker('a', { state: 'failed' }), worker('b')]));
    expect(rows().map((r) => r.dataset.workerState)).toEqual(['failed', 'working']);
    act(() => setWorkers('c', []));
    expect(rows()).toEqual([]);
  });

  it('a click opens the session that started it, at that helper, and nothing around it hears the press', () => {
    act(() => setWorkers('c', [worker('a')]));
    const onOpen = vi.fn();
    const around = vi.fn();
    render(
      <div onClick={around}>
        <HelperRows cardId="c" sessionTitle="O" onOpen={onOpen} />
      </div>
    );
    click(rows()[0]);
    expect(onOpen).toHaveBeenCalledWith('c', 'a');
    expect(around).not.toHaveBeenCalled();
  });
});

describe('the count on the row', () => {
  const three = (): void => act(() => setWorkers('c', [worker('a'), worker('b'), worker('d', { state: 'done' })]));

  it('is "3 helpers: 2 working · 1 done", on a button that says what it does', () => {
    three();
    const onToggle = vi.fn();
    render(<HelpersLine cardId="c" name="Shop" open={false} controls="list" onToggle={onToggle} />);
    const line = host.querySelector<HTMLElement>('[data-helpers-toggle="c"]')!;
    expect(line.textContent).toContain('3 helpers:2 working1 done');
    expect([line.getAttribute('aria-expanded'), line.title]).toEqual(['false', 'Show the helpers of Shop']);
    click(line);
    expect(onToggle).toHaveBeenCalledTimes(1);
    render(<HelpersLine cardId="c" name="Shop" open controls="list" onToggle={onToggle} />);
    expect(line.getAttribute('aria-expanded')).toBe('true');
  });

  it('is nothing for a session with none, there and where it is only a count', () => {
    render(
      <>
        <HelpersLine cardId="c" name="Shop" open={false} controls="list" onToggle={() => {}} />
        <WorkerRollup cardId="c" />
      </>
    );
    expect(host.textContent).toBe('');
    three();
    expect(host.querySelectorAll('[data-rail-workers="c"]')).toHaveLength(2);
  });
});
