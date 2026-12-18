// @vitest-environment jsdom
// The CLI's own question, as a rendered contract (#563).
//
// `shared/ask-user-question` pins the WIRE RULE and is where the joining,
// substitution and completeness live. This file pins the claims only a rendered
// DOM can make:
//
//   • what reaches `onDecide` after a real sequence of clicks is the exact
//     `updatedInput` the CLI accepted in the probe — the whole feature is that
//     round trip, and a component that built a beautiful panel and sent the
//     wrong payload would pass every test in the other file;
//   • pick-one and multi-select really render as radios and checkboxes, and
//     really behave like them;
//   • the Other field exists on EVERY question, takes free text, and is what
//     goes on the wire in place of the word;
//   • §5.32: the thing is answerable from the keyboard alone;
//   • Submit does not light up until every question has an answer;
//   • #566: a multi-question call is a TAB STRIP, and the hazard that comes
//     with one — an unanswered question now being off screen — is answered by
//     the tabs themselves rather than inherited from the extension.
import { describe, it, expect, beforeAll, beforeEach, afterEach, onTestFinished } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import {
  forgetQuestionDraft,
  nextUnanswered,
  PREVIEW_BESIDE_MIN_PX,
  PREVIEW_FENCE,
  QuestionPanel,
  revealPastPinned,
} from './QuestionPanel';
import { parseAskUserQuestion } from '../../../shared/ask-user-question';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;

async function mount(tree: React.ReactNode): Promise<HTMLElement> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(tree);
  });
  return host;
}

/** The captured `AskUserQuestion` input, verbatim from the probe artifact. */
const REAL_INPUT = {
  questions: [
    {
      question: 'Which colour do you prefer?',
      header: 'Colour',
      options: [
        { label: 'Red', description: 'Prefer red' },
        { label: 'Green', description: 'Prefer green' },
        { label: 'Blue', description: 'Prefer blue' },
      ],
      multiSelect: false,
    },
    {
      question: 'Which of these languages do you use?',
      header: 'Languages',
      options: [
        { label: 'TypeScript', description: 'You use TypeScript' },
        { label: 'Rust', description: 'You use Rust' },
        { label: 'Go', description: 'You use Go' },
        { label: 'Python', description: 'You use Python' },
      ],
      multiSelect: true,
    },
  ],
};

const ONE_INPUT = { questions: [REAL_INPUT.questions[0]] };

type Decision = { decision: string; allowAll?: boolean; updatedInput?: unknown };

/** the shape a real held request id has (`stream-permissions.ts`) */
const DRAFT_ID = 'stream:live-A:req-q';

async function mountPanel(
  input: Record<string, unknown>,
  calls: Decision[] = [],
  requestId = DRAFT_ID
): Promise<HTMLElement> {
  const questions = parseAskUserQuestion(input);
  if (!questions) throw new Error('fixture does not parse — fix the fixture, not the parser');
  return mount(
    <QuestionPanel
      requestId={requestId}
      questions={questions}
      input={input}
      queued={0}
      onDecide={(decision, allowAll, updatedInput) =>
        calls.push({ decision, allowAll, updatedInput })
      }
    />
  );
}

/** every option row, in render order, across every question */
function rows(host: HTMLElement): HTMLElement[] {
  return Array.from(host.querySelectorAll<HTMLElement>('[role="radio"],[role="checkbox"]'));
}

function optionRow(host: HTMLElement, questionIndex: number, label: string): HTMLElement {
  const block = host.querySelector<HTMLElement>(`[data-question-index="${questionIndex}"]`);
  if (!block) throw new Error(`no question block ${questionIndex}`);
  const row = block.querySelector<HTMLElement>(`[data-question-option="${label}"]`);
  if (!row) throw new Error(`no option ${label} in question ${questionIndex}`);
  return row;
}

/** the tab for question `i` (#566) — only present when the call carries several */
function tab(host: HTMLElement, i: number): HTMLElement {
  const el = host.querySelector<HTMLElement>(`[data-question-tab="${i}"]`);
  if (!el) throw new Error(`no tab ${i} — is this a multi-question panel?`);
  return el;
}

/** the question block currently on screen, or null if that one is behind a tab */
const blockOf = (host: HTMLElement, i: number): HTMLElement | null =>
  host.querySelector<HTMLElement>(`[data-question-index="${i}"]`);

async function click(el: HTMLElement): Promise<void> {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

async function press(el: HTMLElement, key: string): Promise<void> {
  await act(async () => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
}

async function type(input: HTMLInputElement, text: string): Promise<void> {
  await act(async () => {
    // React's onChange rides the native input event; setting `.value` alone is
    // invisible to it, which is why this goes through the value-setter dance.
    // Kept as the DESCRIPTOR: `PropertyDescriptor.set` is declared a METHOD in
    // lib.es5.d.ts, so pulling it out into a variable is `unbound-method`
    // (#255 T4). Calling through it with an explicit `this` is the same write.
    const valueProp = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
    valueProp?.set?.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** open question `i` — with tabs, this is what a user must do before answering it */
async function openTab(host: HTMLElement, i: number): Promise<void> {
  await click(tab(host, i));
}

const submitButton = (host: HTMLElement): HTMLButtonElement =>
  host.querySelector<HTMLButtonElement>('[data-testid="question-submit"]')!;

beforeAll(async () => {
  await initI18nForTests();
});

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  // the draft map is module state and outlives a test — clear it, or one test's
  // half-answer seeds the next one's panel
  forgetQuestionDraft(DRAFT_ID);
  forgetQuestionDraft('stream:live-A:other-request');
});

afterEach(async () => {
  if (root) {
    const r = root;
    root = null;
    await act(async () => r.unmount());
  }
});

describe('rendering the CLI question verbatim (#563)', () => {
  it('shows every question, every option and every description, unedited', async () => {
    const host = await mountPanel(REAL_INPUT);

    expect(host.textContent).toContain('Which colour do you prefer?');
    for (const label of ['Red', 'Green', 'Blue']) expect(host.textContent).toContain(label);
    expect(host.textContent).toContain('Prefer red'); // the CLI's own gloss, not dropped
    // the second question is BEHIND ITS TAB now (#566) — and the tab is
    // labelled by the CLI's own `header`, which is what that field is for
    expect(host.textContent).toContain('Colour');
    expect(host.textContent).toContain('Languages');

    await openTab(host, 1);
    expect(host.textContent).toContain('Which of these languages do you use?');
    for (const label of ['TypeScript', 'Rust', 'Go', 'Python']) {
      expect(host.textContent).toContain(label);
    }
    expect(host.textContent).toContain('You use Rust');
  });

  it('renders pick-one as radios and multi-select as checkboxes', async () => {
    const host = await mountPanel(REAL_INPUT);

    const first = blockOf(host, 0)!;
    expect(first.querySelector('[role="radiogroup"]')).not.toBeNull();
    // 3 options + Other
    expect(first.querySelectorAll('[role="radio"]')).toHaveLength(4);
    // …and the other question really is absent, not merely hidden: an inert
    // copy in the DOM would still be in every arrow-key walk and every query
    expect(blockOf(host, 1)).toBeNull();

    await openTab(host, 1);
    const second = blockOf(host, 1)!;
    expect(second.querySelector('[role="group"]')).not.toBeNull();
    // 4 options + Other
    expect(second.querySelectorAll('[role="checkbox"]')).toHaveLength(5);
    expect(blockOf(host, 0)).toBeNull();
  });

  it('offers Other on EVERY question — the owner asked for it by name', async () => {
    const host = await mountPanel(REAL_INPUT);
    expect(blockOf(host, 0)!.querySelectorAll('[data-question-option="__other__"]')).toHaveLength(1);
    await openTab(host, 1);
    expect(blockOf(host, 1)!.querySelectorAll('[data-question-option="__other__"]')).toHaveLength(1);
  });
});

describe('answering', () => {
  it('sends exactly the updatedInput the CLI accepted in the probe', async () => {
    const calls: Decision[] = [];
    const host = await mountPanel(REAL_INPUT, calls);

    await click(optionRow(host, 0, 'Red'));
    await openTab(host, 1);
    await click(optionRow(host, 1, 'TypeScript'));
    await click(optionRow(host, 1, 'Rust'));
    await click(submitButton(host));

    expect(calls).toEqual([
      {
        decision: 'allow',
        allowAll: false,
        updatedInput: {
          questions: REAL_INPUT.questions,
          answers: {
            'Which colour do you prefer?': 'Red',
            'Which of these languages do you use?': 'TypeScript, Rust',
          },
        },
      },
    ]);
  });

  it('pick-one replaces rather than accumulates', async () => {
    const calls: Decision[] = [];
    const host = await mountPanel(ONE_INPUT, calls);

    await click(optionRow(host, 0, 'Red'));
    await click(optionRow(host, 0, 'Blue'));
    await click(submitButton(host));

    expect((calls[0].updatedInput as { answers: Record<string, string> }).answers).toEqual({
      'Which colour do you prefer?': 'Blue',
    });
    expect(optionRow(host, 0, 'Red').getAttribute('aria-checked')).toBe('false');
    expect(optionRow(host, 0, 'Blue').getAttribute('aria-checked')).toBe('true');
  });

  it('sends the typed text, never the word "Other"', async () => {
    const calls: Decision[] = [];
    const host = await mountPanel(ONE_INPUT, calls);

    await click(optionRow(host, 0, '__other__'));
    const field = host.querySelector<HTMLInputElement>('[data-question-other-input="0"]')!;
    await type(field, 'teal, obviously');
    await click(submitButton(host));

    const answers = (calls[0].updatedInput as { answers: Record<string, string> }).answers;
    expect(answers).toEqual({ 'Which colour do you prefer?': 'teal, obviously' });
    expect(JSON.stringify(answers)).not.toContain('"Other"');
  });

  it('refusing is a plain deny that carries no answers', async () => {
    const calls: Decision[] = [];
    const host = await mountPanel(REAL_INPUT, calls);

    await click(host.querySelector<HTMLElement>('[data-testid="question-dismiss"]')!);

    expect(calls).toEqual([{ decision: 'deny', allowAll: false, updatedInput: undefined }]);
  });

  it('never asks for a standing grant — allowAll is false on every path', async () => {
    // "Allow all (this session)" answers future calls at the server with no
    // answers at all, which for a question means silently skipping it.
    const calls: Decision[] = [];
    const host = await mountPanel(ONE_INPUT, calls);
    await click(optionRow(host, 0, 'Red'));
    await click(submitButton(host));
    await click(host.querySelector<HTMLElement>('[data-testid="question-dismiss"]')!);

    expect(calls.every((c) => c.allowAll === false)).toBe(true);
  });
});

describe('submit is gated on ONE answer, not all of them (#567)', () => {
  it('lights up as soon as a single question is answered', async () => {
    // Was `allAnswered` (#563/#566), on the stated grounds that a partial map
    // was unmeasured. It is measured now — findings §3a, the CLI reads the
    // omitted question as skipped — so the gate is `anyAnswered`.
    const host = await mountPanel(REAL_INPUT);
    expect(submitButton(host).disabled).toBe(true);

    await click(optionRow(host, 0, 'Red'));
    expect(submitButton(host).disabled).toBe(false); // one of two is enough

    await openTab(host, 1);
    await click(optionRow(host, 1, 'Go'));
    expect(submitButton(host).disabled).toBe(false);
  });

  it('sends a SHORT answers map — the skipped key omitted, not empty', async () => {
    // The distinction the whole probe was about: an unanswered question is
    // absent from the map, never present as `""`.
    const calls: Decision[] = [];
    const host = await mountPanel(REAL_INPUT, calls);

    await click(optionRow(host, 0, 'Red'));
    await click(submitButton(host));

    expect(calls).toHaveLength(1);
    const answers = (calls[0].updatedInput as { answers: Record<string, string> }).answers;
    expect(answers).toEqual({ 'Which colour do you prefer?': 'Red' });
    expect('Which of these languages do you use?' in answers).toBe(false);
    // and the CLI's own input still travels back whole — a partial answer is
    // not a partial input (P7)
    expect((calls[0].updatedInput as { questions: unknown }).questions).toEqual(
      REAL_INPUT.questions
    );
  });

  it('goes back to dead if the one answer is un-ticked again', async () => {
    const host = await mountPanel(REAL_INPUT);
    await click(optionRow(host, 0, 'Red'));
    expect(submitButton(host).disabled).toBe(false);

    await openTab(host, 0); // the answer walked the panel on to Languages (#733)
    await click(optionRow(host, 0, 'Red')); // pick-one un-ticks on a re-click
    expect(submitButton(host).disabled).toBe(true);
  });

  it('a ticked Other with nothing typed does not count as an answer', async () => {
    // The word never crosses the wire, so an empty Other would send `""` —
    // a different and worse thing than not answering.
    const host = await mountPanel(ONE_INPUT);
    await click(optionRow(host, 0, '__other__'));

    expect(submitButton(host).disabled).toBe(true);

    await type(host.querySelector<HTMLInputElement>('[data-question-other-input="0"]')!, 'x');
    expect(submitButton(host).disabled).toBe(false);
  });

  it('clicking a disabled submit sends nothing', async () => {
    const calls: Decision[] = [];
    const host = await mountPanel(REAL_INPUT, calls);
    await click(submitButton(host));
    expect(calls).toEqual([]);
  });
});

describe('keyboard-complete (§5.32)', () => {
  it('every option row is focusable and answers to Space and Enter', async () => {
    const host = await mountPanel(ONE_INPUT);
    for (const row of rows(host)) expect(row.tabIndex).toBe(0);

    await press(optionRow(host, 0, 'Green'), ' ');
    expect(optionRow(host, 0, 'Green').getAttribute('aria-checked')).toBe('true');

    await press(optionRow(host, 0, 'Blue'), 'Enter');
    expect(optionRow(host, 0, 'Blue').getAttribute('aria-checked')).toBe('true');
    expect(optionRow(host, 0, 'Green').getAttribute('aria-checked')).toBe('false');
  });

  it('Up and Down walk the options of ONE question and wrap', async () => {
    const host = await mountPanel(REAL_INPUT);
    const red = optionRow(host, 0, 'Red');
    red.focus();

    await press(red, 'ArrowDown');
    expect(document.activeElement).toBe(optionRow(host, 0, 'Green'));

    // and never across the boundary into the next question: Other is the last
    // row of question 0, so Down from there wraps to Red. Since #566 the next
    // question is not even in the DOM — this stays as the proof that the walk
    // is scoped to one question's list rather than to whatever is on screen
    optionRow(host, 0, '__other__').focus();
    await press(optionRow(host, 0, '__other__'), 'ArrowDown');
    expect(document.activeElement).toBe(optionRow(host, 0, 'Red'));

    // and Up from the top wraps to the bottom of the SAME question
    await press(optionRow(host, 0, 'Red'), 'ArrowUp');
    expect(document.activeElement).toBe(optionRow(host, 0, '__other__'));
  });

  it('Enter in the Other field submits when the panel is complete', async () => {
    const calls: Decision[] = [];
    const host = await mountPanel(ONE_INPUT, calls);
    await click(optionRow(host, 0, '__other__'));
    const field = host.querySelector<HTMLInputElement>('[data-question-other-input="0"]')!;
    await type(field, 'chartreuse');

    await press(field, 'Enter');

    expect(calls).toHaveLength(1);
    expect((calls[0].updatedInput as { answers: Record<string, string> }).answers).toEqual({
      'Which colour do you prefer?': 'chartreuse',
    });
  });

  it('typing a space in Other does not toggle the row it sits in', async () => {
    const host = await mountPanel(ONE_INPUT);
    await click(optionRow(host, 0, '__other__'));
    const field = host.querySelector<HTMLInputElement>('[data-question-other-input="0"]')!;

    await press(field, ' ');

    expect(optionRow(host, 0, '__other__').getAttribute('aria-checked')).toBe('true');
  });

  it('announces itself, because it arrives without anyone navigating to it', async () => {
    const host = await mountPanel(ONE_INPUT);
    const live = host.querySelector('[role="status"]');
    expect(live?.getAttribute('aria-live')).toBe('polite');
  });
});

// ── review follow-up: a half-answered question survives a remount ────────────
describe('an answer in progress is not thrown away by a remount (#563 review)', () => {
  // The Session panel is NOT keepMounted, so clicking Changes to look at the
  // diff before answering "which of these three approaches?", collapsing the
  // card, or a dockview move all unmount this component. With the selections in
  // component state alone, every tick and every typed word would be gone —
  // silently, on the single most likely thing a person does mid-question.
  it('keeps the ticks and the typed Other text across an unmount', async () => {
    const calls: Decision[] = [];
    let host = await mountPanel(REAL_INPUT, calls);
    await click(optionRow(host, 0, 'Red'));
    await openTab(host, 1);
    await click(optionRow(host, 1, '__other__'));
    await type(host.querySelector<HTMLInputElement>('[data-question-other-input="1"]')!, 'Zig');

    // the tab switch: this component goes away entirely and comes back
    const r = root;
    root = null;
    await act(async () => r!.unmount());
    document.body.innerHTML = '';
    host = await mountPanel(REAL_INPUT, calls);

    // both answered, so the panel comes back on the first tab
    expect(tab(host, 0).getAttribute('aria-selected')).toBe('true');
    expect(optionRow(host, 0, 'Red').getAttribute('aria-checked')).toBe('true');
    // and it is still a COMPLETE answer, so Submit is live where it was left
    expect(submitButton(host).disabled).toBe(false);

    await openTab(host, 1);
    expect(optionRow(host, 1, '__other__').getAttribute('aria-checked')).toBe('true');
    // the typed words are still in the box, not just remembered internally
    expect(host.querySelector<HTMLInputElement>('[data-question-other-input="1"]')!.value).toBe('Zig');

    await click(submitButton(host));
    expect((calls[0].updatedInput as { answers: Record<string, string> }).answers).toEqual({
      'Which colour do you prefer?': 'Red',
      'Which of these languages do you use?': 'Zig',
    });
  });

  it('does not outlive the request — a NEW question starts blank', async () => {
    let host = await mountPanel(REAL_INPUT);
    await click(optionRow(host, 0, 'Red'));
    // one answer is a real send since #567, and answering is what forgets the
    // draft — the panel's own `finish`, not a poke from the test
    await click(submitButton(host));

    const r = root;
    root = null;
    await act(async () => r!.unmount());
    document.body.innerHTML = '';
    host = await mountPanel(REAL_INPUT);

    expect(optionRow(host, 0, 'Red').getAttribute('aria-checked')).toBe('false');
  });

  it('a different request never sees another question answer', async () => {
    const first = await mountPanel(REAL_INPUT);
    await click(optionRow(first, 0, 'Red'));
    const r = root;
    root = null;
    await act(async () => r!.unmount());
    document.body.innerHTML = '';

    const second = await mountPanel(ONE_INPUT, [], 'stream:live-A:other-request');
    expect(optionRow(second, 0, 'Red').getAttribute('aria-checked')).toBe('false');
  });
});

// ── #566: tabs for a multi-question call ─────────────────────────────────────
describe('a multi-question call is a tab strip (#566)', () => {
  /** the same call, but the first question has no `header` of its own */
  const NO_HEADER = {
    questions: [
      {
        question: 'Which colour do you prefer?',
        options: [{ label: 'Red' }, { label: 'Blue' }],
        multiSelect: false,
      },
      REAL_INPUT.questions[1],
    ],
  };

  const remaining = (host: HTMLElement): HTMLElement | null =>
    host.querySelector<HTMLElement>('[data-testid="question-remaining"]');

  it('ONE question gets no tab furniture at all', async () => {
    // The overwhelmingly common call. It must look exactly as #563 shipped it —
    // a strip of one tab is a strip that only ever costs a line of height.
    const host = await mountPanel(ONE_INPUT);
    expect(host.querySelector('[data-testid="question-tabs"]')).toBeNull();
    expect(host.querySelectorAll('[role="tab"]')).toHaveLength(0);
    expect(host.querySelectorAll('[role="tabpanel"]')).toHaveLength(0);
    // …including the header chip inside the block, which the tab would have
    // taken over
    expect(host.textContent).toContain('Colour');
    // and nothing telling the user what is missing — the Submit title says it
    expect(remaining(host)).toBeNull();
  });

  it('one tab per question, labelled by the CLI header, wired to its panel', async () => {
    const host = await mountPanel(REAL_INPUT);
    const strip = host.querySelector<HTMLElement>('[data-testid="question-tabs"]')!;
    expect(strip.getAttribute('role')).toBe('tablist');
    expect(strip.querySelectorAll('[role="tab"]')).toHaveLength(2);
    expect(tab(host, 0).textContent).toContain('Colour');
    expect(tab(host, 1).textContent).toContain('Languages');

    // the selected tab points at a tabpanel that is actually in the DOM; the
    // unselected one points at nothing, because a dangling aria-controls is
    // worse than none (§5.32, as-built)
    const panelId = tab(host, 0).getAttribute('aria-controls')!;
    expect(host.querySelector(`[id="${panelId}"]`)?.getAttribute('role')).toBe('tabpanel');
    expect(tab(host, 1).getAttribute('aria-controls')).toBeNull();
  });

  it('a question with no header of its own gets a numbered tab, not a blank one', async () => {
    const host = await mountPanel(NO_HEADER);
    expect(tab(host, 0).textContent).toContain('Question 1');
    expect(tab(host, 1).textContent).toContain('Languages');
  });

  it('every tab says whether it is answered — in its NAME, not just a dot', async () => {
    // The whole hazard #566 inherits from the extension: with the questions
    // stacked, "which one have I not done?" was answered by looking. Off
    // screen, a subtle dot is the only thing left — so the tab has to SAY it.
    const host = await mountPanel(REAL_INPUT);
    expect(tab(host, 0).getAttribute('data-question-tab-answered')).toBe('false');
    expect(tab(host, 0).getAttribute('aria-label')).toBe('Colour — not answered yet');
    expect(tab(host, 1).getAttribute('aria-label')).toBe('Languages — not answered yet');

    await click(optionRow(host, 0, 'Red'));

    expect(tab(host, 0).getAttribute('data-question-tab-answered')).toBe('true');
    expect(tab(host, 0).getAttribute('aria-label')).toBe('Colour — answered');
    // and the one still missing has changed its story, because what it MEANS
    // has changed: sending is possible now, so it is no longer a to-do (#567)
    expect(tab(host, 1).getAttribute('aria-label')).toBe(
      'Languages — not answered, will be sent as skipped'
    );
  });

  it('names what is still missing, whether Submit is dead or live', async () => {
    const host = await mountPanel(REAL_INPUT);
    expect(remaining(host)?.textContent).toContain('Still to answer');
    expect(remaining(host)?.textContent).toContain('Colour');
    expect(remaining(host)?.textContent).toContain('Languages');

    await click(optionRow(host, 0, 'Red'));
    // same element, opposite job (#567): it explained a dead button, now it
    // explains a live one
    expect(remaining(host)?.textContent).toContain('Sending now skips');
    expect(remaining(host)?.textContent).not.toContain('Colour');
    expect(remaining(host)?.textContent).toContain('Languages');

    await openTab(host, 1);
    await click(optionRow(host, 1, 'Go'));
    expect(submitButton(host).disabled).toBe(false);
    expect(remaining(host)).toBeNull();
  });

  it('opens on the first question that still needs an answer, after a remount', async () => {
    // Coming back from the Changes tab onto a question you already answered,
    // with the unanswered one hidden behind it, IS the off-screen hazard.
    let host = await mountPanel(REAL_INPUT);
    await click(optionRow(host, 0, 'Red'));

    const r = root;
    root = null;
    await act(async () => r!.unmount());
    document.body.innerHTML = '';
    host = await mountPanel(REAL_INPUT);

    expect(tab(host, 1).getAttribute('aria-selected')).toBe('true');
    expect(blockOf(host, 1)).not.toBeNull();
    expect(blockOf(host, 0)).toBeNull();
  });

  it('clicking a tab shows that question and never touches the answers', async () => {
    const calls: Decision[] = [];
    const host = await mountPanel(REAL_INPUT, calls);
    await click(optionRow(host, 0, 'Red'));
    await openTab(host, 1);
    await click(optionRow(host, 1, 'Go'));
    await openTab(host, 0);

    expect(optionRow(host, 0, 'Red').getAttribute('aria-checked')).toBe('true');
    expect(calls).toEqual([]); // walking the tabs is not answering anything
  });
});

// ── #567: what you are choosing not to say has to be visible ────────────────
describe('an unanswered question is VISIBLY skipped, not merely un-ticked (#567)', () => {
  // The hazard the lower gate buys: sending with a question still unanswered
  // BEHIND A TAB is the extension's own failure arriving through the front
  // door. Every assertion here is one of the affordances that stops it.
  const remaining = (host: HTMLElement): HTMLElement | null =>
    host.querySelector<HTMLElement>('[data-testid="question-remaining"]');
  const skipNote = (host: HTMLElement): HTMLElement | null =>
    host.querySelector<HTMLElement>('[data-testid="question-skip-note"]');
  const skipWord = (t: HTMLElement): HTMLElement | null =>
    t.querySelector<HTMLElement>('[data-question-tab-skip-word]');

  it('marks the unanswered TAB as skipping — attribute, name and a WORD', async () => {
    const host = await mountPanel(REAL_INPUT);
    // nothing answered: nothing is being skipped, because nothing can be sent
    expect(tab(host, 1).getAttribute('data-question-tab-skipping')).toBe('false');
    expect(skipWord(tab(host, 1))).toBeNull();

    await click(optionRow(host, 0, 'Red'));

    expect(tab(host, 0).getAttribute('data-question-tab-skipping')).toBe('false');
    expect(tab(host, 1).getAttribute('data-question-tab-skipping')).toBe('true');
    expect(tab(host, 1).getAttribute('aria-label')).toContain('will be sent as skipped');
    // and to the EYE as well as to a screen reader — in a literal word since
    // #733, because the strikethrough it replaced read as a rendering glitch.
    // Still shape rather than hue (§5.32): a word is not a colour.
    expect(skipWord(tab(host, 1))?.textContent).toBe('skipped');
    expect(skipWord(tab(host, 0))).toBeNull(); // answered: nothing to warn about
  });

  it('never strikes anything through, and never dashes a tab, in ANY state (#733)', async () => {
    // The owner read the #567 strike + dash as a glitch. This pins that neither
    // comes back — and settles the issue's "is line-through leaking into
    // answered or active tabs?" question for every state at once, not one.
    const host = await mountPanel(REAL_INPUT);
    const noDecoration = (): void => {
      for (const el of Array.from(host.querySelectorAll<HTMLElement>('*'))) {
        expect(el.style.textDecoration).not.toContain('line-through');
        expect(el.style.border).not.toContain('dashed');
      }
    };
    noDecoration(); // nothing answered
    await click(optionRow(host, 0, 'Red'));
    noDecoration(); // skipping
    await click(optionRow(host, 1, 'Go'));
    noDecoration(); // complete
  });

  it('stops marking anything once every question is answered', async () => {
    const host = await mountPanel(REAL_INPUT);
    await click(optionRow(host, 0, 'Red'));
    await openTab(host, 1);
    await click(optionRow(host, 1, 'Go'));

    expect(tab(host, 0).getAttribute('data-question-tab-skipping')).toBe('false');
    expect(tab(host, 1).getAttribute('data-question-tab-skipping')).toBe('false');
    expect(tab(host, 1).getAttribute('aria-label')).toBe('Languages — answered');
    expect(remaining(host)).toBeNull();
    expect(skipNote(host)).toBeNull();
  });

  it('says it in words on the question you are LOOKING at', async () => {
    // The tab strip covers the ones off screen; this covers the one on screen,
    // whose only previous marker was a faint `·` — exactly the "merely
    // un-ticked" the issue named.
    const host = await mountPanel(REAL_INPUT);
    expect(skipNote(host)).toBeNull(); // nothing sendable, nothing skipped

    await click(optionRow(host, 0, 'Red'));
    // the answer walked the panel on to Languages (#733), which is unanswered
    expect(blockOf(host, 1)).not.toBeNull();
    expect(skipNote(host)?.textContent).toBe('Not answered — will be sent as skipped');

    await openTab(host, 0);
    expect(skipNote(host)).toBeNull(); // this one IS answered

    await openTab(host, 1);
    expect(skipNote(host)?.textContent).toBe('Not answered — will be sent as skipped');
    // not aria-hidden, unlike the decorative tick it replaces: a skipped
    // answer is not a decorative state
    expect(skipNote(host)?.getAttribute('aria-hidden')).toBeNull();

    await click(optionRow(host, 1, 'Go'));
    expect(skipNote(host)).toBeNull();
  });

  it('a single-question panel can never be in the skip state at all', async () => {
    // With one question, sendable and complete are the same thing — so none of
    // the furniture above may appear, and the #563 layout is untouched.
    const host = await mountPanel(ONE_INPUT);
    expect(submitButton(host).disabled).toBe(true);
    expect(skipNote(host)).toBeNull();
    expect(remaining(host)).toBeNull();

    await click(optionRow(host, 0, 'Red'));
    expect(submitButton(host).disabled).toBe(false);
    expect(skipNote(host)).toBeNull();
    expect(remaining(host)).toBeNull();
    expect(submitButton(host).getAttribute('data-question-submit-partial')).toBe('false');
  });

  it("the button's own tooltip changes with what it is about to do", async () => {
    const host = await mountPanel(REAL_INPUT);
    expect(submitButton(host).title).toBe('Answer at least one question first');

    await click(optionRow(host, 0, 'Red'));
    expect(submitButton(host).getAttribute('data-question-submit-partial')).toBe('true');
    // the WHOLE string, apostrophe included: ICU treats `'` as an escape when
    // it meets a brace, and a hint that silently lost half of itself is the
    // kind of thing only a full-string assertion catches
    expect(submitButton(host).title).toBe(
      "Sends the answers you've given; the rest go back marked as skipped"
    );

    await openTab(host, 1);
    await click(optionRow(host, 1, 'Go'));
    expect(submitButton(host).getAttribute('data-question-submit-partial')).toBe('false');
    expect(submitButton(host).title).toBe('');
  });
});

describe('the tab strip is keyboard-complete (§5.32, #566)', () => {
  it('Left and Right walk the strip and wrap, and selection follows focus', async () => {
    const host = await mountPanel(REAL_INPUT);
    tab(host, 0).focus();

    await press(tab(host, 0), 'ArrowRight');
    expect(document.activeElement).toBe(tab(host, 1));
    // AUTOMATIC activation: a question costs nothing to show, and an arrow that
    // only moved focus would leave the user looking at a tab they had not
    // selected — the off-screen hazard, back in through the keyboard
    expect(tab(host, 1).getAttribute('aria-selected')).toBe('true');
    expect(blockOf(host, 1)).not.toBeNull();

    // wraps at the end, as APG specifies for a tab strip
    await press(tab(host, 1), 'ArrowRight');
    expect(document.activeElement).toBe(tab(host, 0));
    expect(tab(host, 0).getAttribute('aria-selected')).toBe('true');

    // and the other way
    await press(tab(host, 0), 'ArrowLeft');
    expect(document.activeElement).toBe(tab(host, 1));
    expect(tab(host, 1).getAttribute('aria-selected')).toBe('true');
  });

  it('Home and End jump to the ends', async () => {
    const host = await mountPanel(REAL_INPUT);
    tab(host, 0).focus();

    await press(tab(host, 0), 'End');
    expect(tab(host, 1).getAttribute('aria-selected')).toBe('true');

    await press(tab(host, 1), 'Home');
    expect(tab(host, 0).getAttribute('aria-selected')).toBe('true');
  });
  // (the Left/Right test above is also the guard that ONLY an advance moves
  // focus into the options: a strip walk must leave focus on the tab it
  // reached, and a focus-on-every-tab-change would fail it)

  it('keeps ONE tab stop, on the selected tab — the roving stop a tablist owes', async () => {
    const host = await mountPanel(REAL_INPUT);
    expect(tab(host, 0).tabIndex).toBe(0);
    expect(tab(host, 1).tabIndex).toBe(-1);

    await openTab(host, 1);
    expect(tab(host, 0).tabIndex).toBe(-1);
    expect(tab(host, 1).tabIndex).toBe(0);
  });

  it('Up and Down stay inside the open question and never change the tab', async () => {
    const host = await mountPanel(REAL_INPUT);
    const red = optionRow(host, 0, 'Red');
    red.focus();

    await press(red, 'ArrowDown');
    expect(document.activeElement).toBe(optionRow(host, 0, 'Green'));
    expect(tab(host, 0).getAttribute('aria-selected')).toBe('true');

    await press(optionRow(host, 0, 'Green'), 'ArrowUp');
    expect(document.activeElement).toBe(red);
    expect(tab(host, 0).getAttribute('aria-selected')).toBe('true');
  });
});

// ── #733: the panel walks you through a multi-question call ─────────────────
/** three pick-ones — enough to tell "next unanswered" from "i + 1" */
const THREE_RADIO = {
  questions: [
    REAL_INPUT.questions[0],
    {
      question: 'Which size?',
      header: 'Size',
      options: [{ label: 'S' }, { label: 'M' }, { label: 'L' }],
      multiSelect: false,
    },
    {
      question: 'Which shape?',
      header: 'Shape',
      options: [{ label: 'Circle' }, { label: 'Square' }],
      multiSelect: false,
    },
  ],
};

const selected = (host: HTMLElement): number =>
  Array.from(host.querySelectorAll('[role="tab"]')).findIndex(
    (t) => t.getAttribute('aria-selected') === 'true'
  );

const nextButton = (host: HTMLElement): HTMLButtonElement | null =>
  host.querySelector<HTMLButtonElement>('[data-testid="question-next"]');

describe('nextUnanswered — the one rule both advance triggers read (#733)', () => {
  const sel = (answered: boolean) => ({ labels: answered ? ['x'] : [], other: false, otherText: '' });

  it('finds the next UNANSWERED question, not the next question', () => {
    expect(nextUnanswered([sel(true), sel(true), sel(false)], 0)).toBe(2);
  });

  it('wraps past the end, still skipping answered ones', () => {
    expect(nextUnanswered([sel(true), sel(false), sel(false)], 2)).toBe(1);
  });

  it('never returns where you already are — that is "nowhere to go"', () => {
    expect(nextUnanswered([sel(true), sel(false), sel(true)], 1)).toBe(-1);
  });

  it('has nowhere to go when everything is answered, or there is one question', () => {
    expect(nextUnanswered([sel(true), sel(true)], 0)).toBe(-1);
    expect(nextUnanswered([sel(false)], 0)).toBe(-1);
  });

  it('an Other ticked with nothing typed is still unanswered — still a destination', () => {
    const emptyOther = { labels: [], other: true, otherText: '  ' };
    expect(nextUnanswered([sel(true), emptyOther], 0)).toBe(1);
  });
});

describe('a pick-one answer moves on to the next unanswered question (#733)', () => {
  it('opens the next question and puts focus on its first option', async () => {
    const host = await mountPanel(REAL_INPUT);
    await click(optionRow(host, 0, 'Red'));

    expect(selected(host)).toBe(1);
    expect(blockOf(host, 1)).not.toBeNull();
    expect(blockOf(host, 0)).toBeNull();
    // the block that held focus just unmounted — focus is PLACED, not dropped
    // on <body>, and it lands on the new question rather than on the strip
    expect(document.activeElement).toBe(optionRow(host, 1, 'TypeScript'));
    // and the roving tab stop followed the selection, as a tablist owes
    expect(tab(host, 1).tabIndex).toBe(0);
    expect(tab(host, 0).tabIndex).toBe(-1);
  });

  it('goes to the next UNANSWERED question, not blindly to i + 1', async () => {
    const host = await mountPanel(THREE_RADIO);
    await openTab(host, 1);
    await click(optionRow(host, 1, 'M'));
    expect(selected(host)).toBe(2);

    await openTab(host, 0);
    await click(optionRow(host, 0, 'Red'));
    expect(selected(host)).toBe(2); // not 1 — that one is done
  });

  it("a RE-answer moves on too — the issue's own example, Q1 of 3 with Q2 done", async () => {
    // Changing your mind on an answered radio is still an answer, so it walks
    // on; what it must not do is walk to the next TAB, which is already done.
    const host = await mountPanel(THREE_RADIO);
    await click(optionRow(host, 0, 'Red')); // → Size
    await click(optionRow(host, 1, 'M')); // → Shape
    await openTab(host, 0);

    await click(optionRow(host, 0, 'Blue')); // re-answer: Red → Blue
    expect(selected(host)).toBe(2);
    await openTab(host, 0);
    expect(optionRow(host, 0, 'Blue').getAttribute('aria-checked')).toBe('true');
    expect(optionRow(host, 0, 'Red').getAttribute('aria-checked')).toBe('false');
  });

  it('a destination with Other ticked and nothing typed focuses the FIELD', async () => {
    // unanswered, so a real destination — and the text box is the one thing
    // that question is waiting for
    const host = await mountPanel(REAL_INPUT);
    await openTab(host, 1);
    await click(optionRow(host, 1, '__other__'));
    await openTab(host, 0);

    await click(optionRow(host, 0, 'Red'));
    expect(selected(host)).toBe(1);
    expect(document.activeElement).toBe(
      host.querySelector<HTMLInputElement>('[data-question-other-input="1"]')
    );
  });

  it('wraps back to an earlier unanswered question, skipping answered ones', async () => {
    const host = await mountPanel(THREE_RADIO);
    await click(optionRow(host, 0, 'Red')); // → Size
    await openTab(host, 2);
    await click(optionRow(host, 2, 'Circle'));
    // past the end and round: Colour is done, so Size — not Colour
    expect(selected(host)).toBe(1);
    expect(document.activeElement).toBe(optionRow(host, 1, 'S'));
  });

  it('answering the LAST unanswered question stays put — and does not send', async () => {
    const calls: Decision[] = [];
    const host = await mountPanel(REAL_INPUT, calls);
    await openTab(host, 1);
    await click(optionRow(host, 1, 'Go'));
    await openTab(host, 0);
    await click(optionRow(host, 0, 'Red'));

    expect(selected(host)).toBe(0);
    expect(optionRow(host, 0, 'Red').getAttribute('aria-checked')).toBe('true');
    // Send answer is the whole story now, and pressing it is the user's call
    expect(submitButton(host).disabled).toBe(false);
    expect(calls).toEqual([]);
  });

  it('a re-click that DESELECTS the radio stays put', async () => {
    const host = await mountPanel(REAL_INPUT);
    await click(optionRow(host, 0, 'Red'));
    await openTab(host, 0);

    await click(optionRow(host, 0, 'Red')); // un-ticks: the question is open again
    expect(optionRow(host, 0, 'Red').getAttribute('aria-checked')).toBe('false');
    expect(selected(host)).toBe(0);
  });

  it('ticking Other does NOT advance — the field it opens keeps the caret', async () => {
    const host = await mountPanel(REAL_INPUT);
    await click(optionRow(host, 0, '__other__'));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0)); // pickOther focuses after the commit
    });

    expect(selected(host)).toBe(0);
    const field = host.querySelector<HTMLInputElement>('[data-question-other-input="0"]')!;
    expect(document.activeElement).toBe(field);

    // and typing, which DOES make it an answer, does not yank the tab either
    await type(field, 'teal');
    expect(selected(host)).toBe(0);
    expect(document.activeElement).toBe(field);
  });

  it('a checkbox tick stays put — more ticks may follow', async () => {
    const host = await mountPanel(REAL_INPUT);
    await openTab(host, 1);
    await click(optionRow(host, 1, 'Go'));
    await click(optionRow(host, 1, 'Rust'));

    expect(selected(host)).toBe(1);
    expect(optionRow(host, 1, 'Rust').getAttribute('aria-checked')).toBe('true');
  });

  it('Space and Enter on a radio advance exactly like a click', async () => {
    const host = await mountPanel(THREE_RADIO);
    optionRow(host, 0, 'Red').focus();

    await press(optionRow(host, 0, 'Red'), ' ');
    expect(selected(host)).toBe(1);
    expect(document.activeElement).toBe(optionRow(host, 1, 'S'));

    await press(optionRow(host, 1, 'S'), 'Enter');
    expect(selected(host)).toBe(2);
    expect(document.activeElement).toBe(optionRow(host, 2, 'Circle'));
  });

  it('a single question never moves anything — focus included', async () => {
    const host = await mountPanel(ONE_INPUT);
    const red = optionRow(host, 0, 'Red');
    red.focus();
    await press(red, ' ');
    expect(red.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(red);
    expect(host.querySelectorAll('[role="tab"]')).toHaveLength(0);
  });
});

describe('the Next question button (#733)', () => {
  it('is not there at all on a single-question panel (#563, untouched)', async () => {
    const host = await mountPanel(ONE_INPUT);
    expect(nextButton(host)).toBeNull();
  });

  it("sits first, in the order the owner listed: Next · Send · Don't answer", async () => {
    const host = await mountPanel(REAL_INPUT);
    const order = Array.from(host.querySelectorAll('button:not([role="tab"])')).map((b) =>
      b.getAttribute('data-testid')
    );
    expect(order).toEqual(['question-next', 'question-submit', 'question-dismiss']);
    expect(nextButton(host)?.textContent).toBe('Next question');
  });

  it('moves to the next unanswered question and focuses its first option', async () => {
    const calls: Decision[] = [];
    const host = await mountPanel(REAL_INPUT, calls);
    expect(nextButton(host)?.disabled).toBe(false); // skipping ahead unanswered is fine

    await click(nextButton(host)!);
    expect(selected(host)).toBe(1);
    expect(document.activeElement).toBe(optionRow(host, 1, 'TypeScript'));
    expect(calls).toEqual([]); // walking is not answering
  });

  it('is the way OFF a checkbox question', async () => {
    const host = await mountPanel(REAL_INPUT);
    await openTab(host, 1);
    await click(optionRow(host, 1, 'Go'));
    expect(selected(host)).toBe(1); // the tick stayed put…

    await click(nextButton(host)!); // …and the button moves on
    expect(selected(host)).toBe(0);
    expect(document.activeElement).toBe(optionRow(host, 0, 'Red'));
  });

  it('uses the same routing as the auto-advance — next UNANSWERED, wrapping', async () => {
    const host = await mountPanel(THREE_RADIO);
    await openTab(host, 1);
    await click(optionRow(host, 1, 'M')); // → Shape
    await openTab(host, 0);
    await click(nextButton(host)!);
    expect(selected(host)).toBe(2); // Size is done
  });

  it('is disabled, and says why, when the only unanswered question is this one', async () => {
    const host = await mountPanel(REAL_INPUT);
    await click(optionRow(host, 0, 'Red')); // → Languages, the only one left

    expect(nextButton(host)?.disabled).toBe(true);
    // a button that wrapped you back to an ANSWERED tab would read as a bug —
    // the disabled state is the assertion; `advance`'s own -1 guard is pinned
    // by the nextUnanswered cases above
    expect(nextButton(host)?.title).toBe('Every other question is already answered');
  });

  it('is disabled once everything is answered, on every tab', async () => {
    const host = await mountPanel(REAL_INPUT);
    await click(optionRow(host, 0, 'Red'));
    await click(optionRow(host, 1, 'Go'));
    expect(nextButton(host)?.disabled).toBe(true);
    await openTab(host, 0);
    expect(nextButton(host)?.disabled).toBe(true);
  });

  it('is live on an answered tab while another is still open', async () => {
    const host = await mountPanel(REAL_INPUT);
    await click(optionRow(host, 0, 'Red'));
    await openTab(host, 0);
    expect(nextButton(host)?.disabled).toBe(false);
    expect(nextButton(host)?.title).toBe('');

    await click(nextButton(host)!);
    expect(selected(host)).toBe(1);
  });

  it("leaves Send answer and Don't answer exactly as they were", async () => {
    const calls: Decision[] = [];
    const host = await mountPanel(REAL_INPUT, calls);
    await click(nextButton(host)!);
    expect(submitButton(host).disabled).toBe(true); // #567: still gated on one answer
    await click(host.querySelector<HTMLElement>('[data-testid="question-dismiss"]')!);
    expect(calls).toEqual([{ decision: 'deny', allowAll: false, updatedInput: undefined }]);
  });
});

describe('Next question LOOKS live while it is live (#1471)', () => {
  const dismissButton = (host: HTMLElement): HTMLButtonElement =>
    host.querySelector<HTMLButtonElement>('[data-testid="question-dismiss"]')!;

  it('is the blue secondary fill while it can be clicked', async () => {
    const host = await mountPanel(REAL_INPUT);
    const next = nextButton(host)!;
    expect(next.disabled).toBe(false);
    expect(next.style.background).toBe('var(--btn-secondary-bg)');
    expect(next.style.color).toBe('var(--btn-secondary-text)');
    // the edge is the fill's own colour, not the panel hairline
    expect(next.getAttribute('style')).toContain('var(--btn-secondary-bg)');
    expect(next.getAttribute('style')).not.toContain('var(--border)');
    expect(next.style.cursor).toBe('pointer');
  });

  it('keeps the muted look, and its reason, once it is dead', async () => {
    const host = await mountPanel(REAL_INPUT);
    await click(optionRow(host, 0, 'Red')); // → Languages, the only one left
    const next = nextButton(host)!;
    expect(next.disabled).toBe(true);
    expect(next.style.background).toBe('var(--panel)');
    expect(next.style.color).toBe('var(--muted)');
    expect(next.getAttribute('style')).not.toContain('btn-secondary');
    expect(next.style.cursor).toBe('not-allowed');
    expect(next.title).toBe('Every other question is already answered');
  });

  it("never looks like Send answer or Don't answer", async () => {
    const host = await mountPanel(REAL_INPUT);
    await click(optionRow(host, 0, 'Red')); // Send live (green)…
    await openTab(host, 0); // …and Next live (blue)
    const next = nextButton(host)!;
    expect(next.disabled).toBe(false);
    expect(submitButton(host).style.background).toBe('var(--btn-primary-bg)');
    expect(dismissButton(host).style.background).toBe('var(--panel)');
    expect(next.style.background).not.toBe(submitButton(host).style.background);
    expect(next.style.background).not.toBe(dismissButton(host).style.background);
  });
});

// #1751 — in a short docked pane the panel is squeezed, and what gives must be
// the options, never the answer. jsdom has no layout, so the geometry is
// `e2e/question-short-pane.spec.ts`'s; this pins the STRUCTURE that geometry
// depends on — the panel can shrink and scrolls, the button row and the tab
// strip are pinned outside what scrolls, nothing on the path clips — and the
// arithmetic of keeping a focused option clear of the pinned strips.
describe('a short pane squeezes the options, never the answer (#1751)', () => {
  const part = (host: HTMLElement, id: string): HTMLElement =>
    host.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;

  for (const [name, input] of [
    ['one question', ONE_INPUT],
    ['a tabbed call', REAL_INPUT],
  ] as const) {
    it(`${name}: every option is in the part that moves, every button is outside it`, async () => {
      const host = await mountPanel(input);
      const options = part(host, 'question-options');
      const actions = part(host, 'question-actions');
      expect(options).not.toBeNull();
      expect(actions).not.toBeNull();
      // the option rows, Other included
      const all = rows(host);
      expect(all.length).toBeGreaterThan(1);
      for (const r of all) expect(options.contains(r)).toBe(true);
      expect(options.querySelector('[data-question-option="__other__"]')).not.toBeNull();
      // and the answer is never among them
      expect(options.contains(actions)).toBe(false);
      for (const id of ['question-submit', 'question-dismiss']) {
        expect(actions.contains(part(host, id))).toBe(true);
      }
      const tabs = host.querySelector('[data-testid="question-tabs"]');
      if (tabs) expect(options.contains(tabs)).toBe(false);
    });
  }

  it('the panel can be squeezed and scrolls; the button row and the tab strip are pinned', async () => {
    const host = await mountPanel(REAL_INPUT);
    const panel = part(host, 'question-panel');
    // `flexShrink: 0` here was the bug: the pane clipped what would not shrink
    expect(panel.style.flex).toBe('0 1 auto');
    // …down to a floor that still holds the button row and an option (#1751)
    expect(panel.style.minBlockSize).toBe('84px');
    expect(panel.style.overflowY).toBe('auto');
    const actions = part(host, 'question-actions');
    expect(actions.style.position).toBe('sticky');
    expect(actions.style.insetBlockEnd).toBe('0px');
    // opaque, or the options would show through the row they scroll behind
    expect(actions.style.background).toContain('color-mix');
    const tabs = part(host, 'question-tabs');
    expect(tabs.style.position).toBe('sticky');
    expect(tabs.style.insetBlockStart).toBe('0px');
  });

  it('nothing on the path to a button clips: the panel scrolls rather than hides', async () => {
    const host = await mountPanel(REAL_INPUT);
    for (let el: HTMLElement | null = part(host, 'question-submit'); el && el !== host; el = el.parentElement) {
      expect(el.style.overflow, el.outerHTML.slice(0, 60)).not.toBe('hidden');
      expect(el.style.overflowY, el.outerHTML.slice(0, 60)).not.toBe('hidden');
    }
  });

  describe('revealPastPinned: a focused option is not left under a pinned strip', () => {
    /** a fake box, top and bottom only — all the function reads */
    const boxed = <T extends HTMLElement>(el: T, top: number, bottom: number): T => {
      el.getBoundingClientRect = () => ({ top, bottom }) as DOMRect;
      return el;
    };

    /** panel 0..100, tab strip pinned 0..20, button row pinned 75..100 */
    function rig(): { panel: HTMLElement; option: HTMLElement; button: HTMLElement } {
      const panel = boxed(document.createElement('div'), 0, 100);
      const tabs = boxed(document.createElement('div'), 0, 20);
      tabs.setAttribute('data-testid', 'question-tabs');
      const option = document.createElement('div');
      const actions = boxed(document.createElement('div'), 75, 100);
      actions.setAttribute('data-testid', 'question-actions');
      const button = boxed(document.createElement('button'), 80, 95);
      actions.appendChild(button);
      panel.append(tabs, option, actions);
      document.body.appendChild(panel);
      panel.scrollTop = 50;
      return { panel, option, button };
    }

    it('scrolls DOWN an option the button row is covering, by exactly the overlap', () => {
      const { panel, option } = rig();
      boxed(option, 60, 90); // 15px under the row
      revealPastPinned(panel, option);
      expect(panel.scrollTop).toBe(65);
    });

    it('scrolls UP an option the tab strip is covering', () => {
      const { panel, option } = rig();
      boxed(option, 10, 40); // 10px under the strip
      revealPastPinned(panel, option);
      expect(panel.scrollTop).toBe(40);
    });

    it('leaves alone an option already in the clear, and the pinned buttons themselves', () => {
      const { panel, option, button } = rig();
      boxed(option, 30, 60);
      revealPastPinned(panel, option);
      expect(panel.scrollTop).toBe(50);
      revealPastPinned(panel, button);
      expect(panel.scrollTop).toBe(50);
    });

    it('an option taller than the gap keeps its TOP in view', () => {
      const { panel, option } = rig();
      boxed(option, 30, 120); // 90px tall in a 55px gap
      revealPastPinned(panel, option);
      // moved up by 10 — its top lands on the strip's bottom edge, not past it
      expect(panel.scrollTop).toBe(60);
    });
  });
  // CI run 48631937646: squeezed to ~94px, the tab strip pinned above and a
  // button row that wrapped to two lines below left no band for the option you
  // are on. Below `TIGHT_PX` the panel stops pinning the strip and keeps the
  // sentence to one line. jsdom has neither layout nor ResizeObserver, so both
  // are stood in for here: the panel's height is a number this test sets.
  describe('a TIGHT panel gives up the pinned strip and the second line, never the buttons', () => {
    let height = 0;
    const fire: Array<() => void> = [];
    const realRO = (window as { ResizeObserver?: unknown }).ResizeObserver;
    const realClient = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');

    beforeEach(() => {
      fire.length = 0;
      (window as { ResizeObserver?: unknown }).ResizeObserver = class {
        constructor(cb: () => void) {
          fire.push(cb);
        }
        observe(): void {}
        disconnect(): void {}
      };
      Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
        configurable: true,
        get(this: HTMLElement) {
          return this.getAttribute('data-testid') === 'question-panel' ? height : 0;
        },
      });
    });

    afterEach(() => {
      (window as { ResizeObserver?: unknown }).ResizeObserver = realRO;
      if (realClient) Object.defineProperty(HTMLElement.prototype, 'clientHeight', realClient);
    });

    const resize = async (to: number): Promise<void> => {
      height = to;
      await act(async () => {
        for (const cb of fire) cb();
      });
    };

    it('squeezed: the strip stops sticking and the sentence keeps to one line, whole in its tooltip', async () => {
      height = 94; // what the issue's own layout gave the panel on CI
      const host = await mountPanel(REAL_INPUT);
      expect(part(host, 'question-panel').getAttribute('data-question-tight')).toBe('true');
      expect(part(host, 'question-tabs').style.position).toBe('static');
      const sentence = part(host, 'question-remaining');
      expect(sentence.style.whiteSpace).toBe('nowrap');
      expect(sentence.style.textOverflow).toBe('ellipsis');
      expect(sentence.title).toBe(sentence.textContent);
      expect(sentence.title).toContain('Colour');
      // the button row is pinned whatever happens: it is the answer
      expect(part(host, 'question-actions').style.position).toBe('sticky');
    });

    it('given room again, it is the tall-pane panel exactly', async () => {
      height = 94;
      const host = await mountPanel(REAL_INPUT);
      await resize(260);
      expect(part(host, 'question-panel').getAttribute('data-question-tight')).toBe('false');
      expect(part(host, 'question-tabs').style.position).toBe('sticky');
      const sentence = part(host, 'question-remaining');
      expect(sentence.style.whiteSpace).toBe('');
      expect(sentence.title).toBe('');
    });

    it('a panel with no layout at all (height 0) is not tight', async () => {
      height = 0;
      const host = await mountPanel(REAL_INPUT);
      expect(part(host, 'question-panel').getAttribute('data-question-tight')).toBe('false');
    });
  });
});

// #1986 — an option's PREVIEW, shown for the option you are on before you pick
// it. jsdom has no layout, so the geometry (beside vs under, scrolling) is
// pinned as STRUCTURE here: which option the pane follows, what it draws, which
// layout it declares, and that nothing about the answer changes.
describe("an option's preview, before you pick it (#1986)", () => {
  const PREVIEW_INPUT = {
    questions: [
      {
        question: 'Which draft should I use?',
        header: 'Draft',
        multiSelect: false,
        options: [
          { label: 'Short', description: 'The terse one', preview: 'Dear team,\n  Ship it.\n<b>not markup</b>' },
          {
            label: 'Long',
            description: 'The detailed one',
            preview: '## Plan\n\n```ts\nconst steps = 3;\n```',
          },
          { label: 'Neither', description: 'No draft at all' },
        ],
      },
    ],
  };
  const pane = (host: HTMLElement): HTMLElement | null =>
    host.querySelector<HTMLElement>('[data-testid="question-preview"]');
  const panelEl = (host: HTMLElement): HTMLElement =>
    host.querySelector<HTMLElement>('[data-testid="question-panel"]')!;

  async function hover(el: HTMLElement): Promise<void> {
    await act(async () => {
      // React builds onMouseEnter out of mouseover/mouseout pairs
      el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }));
    });
  }
  async function focus(el: HTMLElement): Promise<void> {
    await act(async () => el.focus());
  }

  it('a question without previews draws no pane and keeps its old height cap', async () => {
    const host = await mountPanel(ONE_INPUT);
    expect(pane(host)).toBeNull();
    expect(host.querySelector('[data-question-preview-layout]')).toBeNull();
    expect(panelEl(host).style.maxBlockSize).toBe('320px');
  });

  it('shows the first option preview on arrival, beside the list, in a taller panel', async () => {
    const host = await mountPanel(PREVIEW_INPUT);
    const p = pane(host)!;
    expect(p).not.toBeNull();
    expect(p.getAttribute('data-question-preview-for')).toBe('Short');
    expect(host.querySelector('[data-question-preview-layout]')?.getAttribute('data-question-preview-layout')).toBe(
      'beside'
    );
    expect(panelEl(host).style.maxBlockSize).toBe('460px');
    // a labelled, focusable scroller, and NOT a live region
    expect(p.getAttribute('role')).toBe('region');
    expect(p.getAttribute('aria-label')).toBe('Preview: Short');
    expect(p.tabIndex).toBe(0);
    expect(p.getAttribute('aria-live')).toBeNull();
    expect(p.style.overflow).toBe('auto');
  });

  it('follows the hovered option', async () => {
    const host = await mountPanel(PREVIEW_INPUT);
    await hover(optionRow(host, 0, 'Long'));
    expect(pane(host)!.getAttribute('data-question-preview-for')).toBe('Long');
    expect(pane(host)!.getAttribute('aria-label')).toBe('Preview: Long');
  });

  it('follows keyboard focus, Tab or the arrow keys', async () => {
    const host = await mountPanel(PREVIEW_INPUT);
    await focus(optionRow(host, 0, 'Short'));
    await press(optionRow(host, 0, 'Short'), 'ArrowDown');
    expect(document.activeElement).toBe(optionRow(host, 0, 'Long'));
    expect(pane(host)!.getAttribute('data-question-preview-for')).toBe('Long');
  });

  it('before anything is pointed at, shows the CHECKED option', async () => {
    const host = await mountPanel(PREVIEW_INPUT);
    await click(optionRow(host, 0, 'Long'));
    // the click was the only interaction: no hover, no focus event fired
    expect(pane(host)!.getAttribute('data-question-preview-for')).toBe('Long');
  });

  it('an option without a preview, and Other, say so instead of showing a stale one', async () => {
    const host = await mountPanel(PREVIEW_INPUT);
    await hover(optionRow(host, 0, 'Neither'));
    expect(pane(host)!.querySelector('[data-question-preview-none]')?.textContent).toBe(
      'No preview for this option'
    );
    await hover(optionRow(host, 0, '__other__'));
    expect(pane(host)!.getAttribute('data-question-preview-for')).toBe('__other__');
    expect(pane(host)!.getAttribute('aria-label')).toBe('Preview: Other');
    expect(pane(host)!.querySelector('[data-question-preview-none]')).not.toBeNull();
  });

  it('draws a plain preview VERBATIM in monospace, never as markup', async () => {
    const host = await mountPanel(PREVIEW_INPUT);
    const pre = pane(host)!.querySelector<HTMLElement>('[data-question-preview-verbatim]')!;
    expect(pre.tagName).toBe('PRE');
    expect(pre.textContent).toBe('Dear team,\n  Ship it.\n<b>not markup</b>');
    expect(pre.querySelector('b')).toBeNull();
    expect(pre.style.whiteSpace).toBe('pre');
  });

  it('draws a preview with a code fence as Markdown, through the one sanitised pipeline', async () => {
    const host = await mountPanel(PREVIEW_INPUT);
    await hover(optionRow(host, 0, 'Long'));
    const p = pane(host)!;
    expect(p.querySelector('[data-question-preview-verbatim]')).toBeNull();
    expect(p.querySelector('.feed-md h2')?.textContent).toBe('Plan');
    expect(p.querySelector('.feed-md code')?.textContent).toContain('const steps = 3;');
  });

  it('the fence rule is the extension one: a fence line, not any backtick', () => {
    expect(PREVIEW_FENCE.test('```\ncode\n```')).toBe(true);
    expect(PREVIEW_FENCE.test('text\n   ```ts\nx')).toBe(true);
    expect(PREVIEW_FENCE.test('inline `code` only')).toBe(false);
    expect(PREVIEW_FENCE.test('+--------+\n| mockup |\n+--------+')).toBe(false);
  });

  it('changes nothing about the answer: the input goes back verbatim with the answers, and no annotations', async () => {
    const calls: Decision[] = [];
    const host = await mountPanel(PREVIEW_INPUT, calls);
    await hover(optionRow(host, 0, 'Long'));
    await click(optionRow(host, 0, 'Short'));
    await click(submitButton(host));
    expect(calls).toEqual([
      {
        decision: 'allow',
        allowAll: false,
        updatedInput: { ...PREVIEW_INPUT, answers: { 'Which draft should I use?': 'Short' } },
      },
    ]);
  });

  it('scroll keys inside the preview stay there, and do not walk the options', async () => {
    const host = await mountPanel(PREVIEW_INPUT);
    const seen: string[] = [];
    // above React's root container: what a stopped event never reaches
    const listen = (e: KeyboardEvent): void => {
      seen.push(e.key);
    };
    document.body.addEventListener('keydown', listen);
    onTestFinished(() => document.body.removeEventListener('keydown', listen));
    const p = pane(host)!;
    await focus(p);
    await press(p, 'ArrowDown');
    await press(p, 'PageDown');
    expect(seen).toEqual([]);
    expect(document.activeElement).toBe(p);
    // focusing the pane is not pointing at an option
    expect(p.getAttribute('data-question-preview-for')).toBe('Short');
    // Tab and Escape are not scroll keys, and still reach the panel and card
    await press(p, 'Escape');
    expect(seen).toEqual(['Escape']);
  });

  it('a tabbed call shows each question its own previews, and only that question takes the taller cap', async () => {
    const input = { questions: [REAL_INPUT.questions[0], PREVIEW_INPUT.questions[0]] };
    const host = await mountPanel(input);
    expect(pane(host)).toBeNull();
    expect(panelEl(host).style.maxBlockSize).toBe('320px');
    await openTab(host, 1);
    expect(pane(host)!.getAttribute('data-question-preview-for')).toBe('Short');
    expect(panelEl(host).style.maxBlockSize).toBe('460px');
  });

  describe('narrow or short, the preview goes UNDER the list', () => {
    let width = 0;
    let height = 0;
    const fire: Array<() => void> = [];
    const realRO = (window as { ResizeObserver?: unknown }).ResizeObserver;
    const realW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const realH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    const isPanel = (el: HTMLElement): boolean => el.getAttribute('data-testid') === 'question-panel';

    beforeEach(() => {
      fire.length = 0;
      (window as { ResizeObserver?: unknown }).ResizeObserver = class {
        constructor(cb: () => void) {
          fire.push(cb);
        }
        observe(): void {}
        disconnect(): void {}
      };
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
        configurable: true,
        get(this: HTMLElement) {
          return isPanel(this) ? width : 0;
        },
      });
      Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
        configurable: true,
        get(this: HTMLElement) {
          return isPanel(this) ? height : 0;
        },
      });
    });

    afterEach(() => {
      (window as { ResizeObserver?: unknown }).ResizeObserver = realRO;
      if (realW) Object.defineProperty(HTMLElement.prototype, 'clientWidth', realW);
      if (realH) Object.defineProperty(HTMLElement.prototype, 'clientHeight', realH);
    });

    const layout = (host: HTMLElement): string | null =>
      host.querySelector('[data-question-preview-layout]')?.getAttribute('data-question-preview-layout') ?? null;
    const resize = async (w: number, h: number): Promise<void> => {
      width = w;
      height = h;
      await act(async () => {
        for (const cb of fire) cb();
      });
    };

    it('wide and tall: beside', async () => {
      width = PREVIEW_BESIDE_MIN_PX + 200;
      height = 400;
      const host = await mountPanel(PREVIEW_INPUT);
      expect(layout(host)).toBe('beside');
    });

    it('narrow: under, and back beside when the pane widens', async () => {
      width = PREVIEW_BESIDE_MIN_PX - 1;
      height = 400;
      const host = await mountPanel(PREVIEW_INPUT);
      expect(layout(host)).toBe('below');
      await resize(PREVIEW_BESIDE_MIN_PX + 100, 400);
      expect(layout(host)).toBe('beside');
    });

    it('short (tight): under, with the buttons still pinned', async () => {
      width = PREVIEW_BESIDE_MIN_PX + 200;
      height = 120;
      const host = await mountPanel(PREVIEW_INPUT);
      expect(layout(host)).toBe('below');
      expect(host.querySelector<HTMLElement>('[data-testid="question-actions"]')!.style.position).toBe('sticky');
      // the preview is inside what scrolls, never inside the pinned answer
      const options = host.querySelector('[data-testid="question-options"]')!;
      expect(options.contains(pane(host))).toBe(true);
    });
  });
});
