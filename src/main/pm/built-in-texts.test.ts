// The two shipped texts go to every user's project, so nothing in them may be
// true only of the project they were generalised from (issue 2143).
import { describe, expect, it } from 'vitest';
import { PM_TEXT_MAX } from '../../shared/pm';
import { BUS_OPS } from '../bus/channel';
import { BUILT_IN_PLAYBOOK, BUILT_IN_WORKER_BRIEF } from './built-in-texts';

const TEXTS = { playbook: BUILT_IN_PLAYBOOK, brief: BUILT_IN_WORKER_BRIEF };

it('the playbook starts nothing in place of a worker session the user closed or restarted (issue 2223)', () => {
  const sweep = BUILT_IN_PLAYBOOK.slice(BUILT_IN_PLAYBOOK.indexOf('## 7.'), BUILT_IN_PLAYBOOK.indexOf('## 8.'));
  expect(sweep).toMatch(/The user closed it\.\*\* That settles it\. Start nothing in its place/);
  expect(sweep).toMatch(/The user restarted it, or switched its AI\.\*\* It may still carry on and report/);
  // before the part that replaces one
  expect(sweep.indexOf('The user closed it')).toBeLessThan(sweep.indexOf('start a fresh worker session'));
});

it('the playbook tells new work from steering and from a question, before it says how to split a job (issue 2254)', () => {
  const first = BUILT_IN_PLAYBOOK.slice(BUILT_IN_PLAYBOOK.indexOf('## 1.'), BUILT_IN_PLAYBOOK.indexOf('## 2.'));
  const at = ['**New work**', '**Steering**', '**A question', 'one-off instruction', '### Split the job into items'].map((s) => first.indexOf(s));
  expect(at.every((n) => n > 0)).toBe(true);
  expect([...at].sort((a, b) => a - b)).toEqual(at);
  expect(first).toContain('It never starts a job.');
  expect(first).toContain('add one item that says so');
});

describe.each(Object.entries(TEXTS))('the shipped %s', (_name, text) => {
  it('names no project, person, package manager, code host or operating system', () => {
    const only = [
      /\bdan\b/i, /\btanner\b/i, /badson/i, /PROGRESS\.md/, /CHANGELOG/i, /\bnpm\b/i, /\bnode\b/i, /vitest|playwright/i,
      /electron/i, /github|gitlab|bitbucket/i, /\bgh\b/, /windows|macos|linux/i, /powershell|\bbash\b/i, /[A-Z]:[\\/]/,
      /worktrees[\\/]/i, /\be2e\b/i, /\.claude/, /orch-\d/,
    ];
    for (const word of only) expect(text).not.toMatch(word);
  });

  it('calls the PM’s sessions worker sessions, never subagents or workers of another kind', () => {
    expect(text).not.toMatch(/sub-?agent/i);
  });

  it('fits, is Markdown with a title, and only names tools that exist', () => {
    expect(text.length).toBeLessThan(PM_TEXT_MAX);
    expect(text).toMatch(/^# /);
    const named = [...text.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map((m) => m[1]).filter((n) => n !== 'needs_you');
    expect(named.length).toBeGreaterThan(0);
    for (const tool of named) expect(BUS_OPS as readonly string[]).toContain(tool);
  });

  it('leaves the numbers and models to the settings', () => {
    expect(text).not.toMatch(/opus|sonnet|haiku|\d+ ?%/i);
  });
});
