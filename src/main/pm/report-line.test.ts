import { expect, it } from 'vitest';
import { reportLine } from './report-line';

const a = (text: string) => ({ kind: 'assistant' as const, text });

it('is the first line with words of the last thing the session wrote, without its Markdown', () => {
  expect(reportLine([a('Working on it'), a('\n## **Exports** open in `Excel` again\n\n1. Try it')])).toBe('Exports open in Excel again');
  expect(reportLine([a('- See [the PR](https://x.dev/1) first')])).toBe('See the PR first');
  expect(reportLine([a('The result'), { kind: 'tool', text: 'x' }, a('  ')])).toBe('The result');
  expect(reportLine([a('w'.repeat(300))])).toBe(`${'w'.repeat(200)}...`);
});

it('an error is nobody’s report, and neither is what was written before it (issue 2345)', () => {
  expect(reportLine([a('Working on it'), { ...a('Codex failed: no answer'), fromApp: 'turn-failed' }])).toBeUndefined();
  expect(reportLine([a('Working on it'), { ...a('API Error: 500'), cliNotice: 'api-error' } as never])).toBeUndefined();
  // a line of the app's about something else is not one
  expect(reportLine([a('The result'), { ...a('Moved to another folder'), fromApp: 'note' }])).toBe('The result');
});

it('is nothing when nothing was written', () => {
  expect(reportLine([])).toBeUndefined();
  expect(reportLine([{ kind: 'user', text: 'hello' }, a('***')])).toBeUndefined();
});
