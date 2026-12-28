// Which PM? Asked when a session is handed over in a project that has several
// (issue 2352). One question at a time, answered in the window it was asked in;
// `components/PmPicker` draws it.

export interface PmQuestion {
  id: number;
  doc: Document;
  pms: readonly string[];
}

let held: (PmQuestion & { answer: (cardId: string | undefined) => void }) | null = null;
let last = 0;
const listeners = new Set<() => void>();
const emit = (): void => listeners.forEach((l) => l());

/** Undefined: the user picked none, or was asked something newer. */
export function askWhichPm(pms: readonly string[], view: Window = window): Promise<string | undefined> {
  held?.answer(undefined);
  return new Promise((answer) => {
    held = { id: ++last, doc: view.document, pms, answer };
    emit();
  });
}

export function answerWhichPm(id: number, cardId: string | undefined): void {
  if (held?.id !== id) return;
  const { answer } = held;
  held = null;
  emit();
  answer(cardId);
}

export const getPmQuestion = (): PmQuestion | null => held;

export function subscribePmQuestion(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
