// Issue 2126. That the setting works is measured, not tested here
// (`spike/findings/2126-page-snapshot-names.md`), and the real-app spec
// (`e2e/feed-page-picture.spec.ts`) says that the app has it.
import { describe, expect, it } from 'vitest';
import { noNameLookups } from './no-name-lookups';

function lineWith(given: string) {
  const line = { value: given };
  return {
    line,
    getSwitchValue: (name: string) => (name === 'blink-settings' ? line.value : ''),
    // as Chromium's: the last one given is the one there is
    appendSwitch: (name: string, value?: string) => {
      if (name === 'blink-settings') line.value = value ?? '';
    },
  };
}

describe('no name lookups, for the whole app (issue 2126)', () => {
  it('turns the setting off', () => {
    const commandLine = lineWith('');
    noNameLookups(commandLine);
    expect(commandLine.line.value).toBe('dnsPrefetchingEnabled=false');
  });

  it('keeps the settings the app was started with, and has the last word on its own', () => {
    const commandLine = lineWith('dnsPrefetchingEnabled=true,imagesEnabled=true');
    noNameLookups(commandLine);
    expect(commandLine.line.value).toBe('dnsPrefetchingEnabled=true,imagesEnabled=true,dnsPrefetchingEnabled=false');
  });
});
