// @vitest-environment jsdom
// Settings ▸ Appearance ▸ Note colours: where the keyboard goes after Reset
// (#1745). Reset greys itself out the moment the colour is back to the
// default, so focus left on it would fall out of the Settings window.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { initI18nForTests } from '../../i18n/test-i18n';
import { NoteColoursSection } from './NoteColoursSection';
import { resetNoteColoursForTests, setNoteColour } from '../../lib/note-colours';
import { GROUP_PALETTE } from '../../../../shared/group-palette';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;

const reset = (kind: string): HTMLButtonElement =>
  host.querySelector<HTMLButtonElement>(`[data-note-colour-reset="${kind}"]`)!;
const picker = (kind: string): HTMLInputElement =>
  host.querySelector<HTMLInputElement>(`[data-note-colour="${kind}"]`)!;

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  resetNoteColoursForTests();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await initI18nForTests();
  await act(async () => root!.render(<NoteColoursSection />));
});

afterEach(async () => {
  await act(async () => root!.unmount());
  root = null;
  host.remove();
  resetNoteColoursForTests();
});

describe('Note colours, Reset (#1745)', () => {
  it("hands the keyboard to its own row's colour box, since Reset greys itself out", async () => {
    await act(async () => setNoteColour('session', GROUP_PALETTE[0]));
    const button = reset('session');
    expect(button.disabled).toBe(false);
    button.focus();
    await act(async () => {
      button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    expect(button.disabled).toBe(true);
    // this row's box, not the first one in the setting
    expect(document.activeElement).toBe(picker('session'));
  });
});
