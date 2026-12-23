import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { tempDir } from '../../test-temp-dirs';
import { PM_TEXT_MAX } from '../../shared/pm';
import type { Logger } from '../log/logger';
import { BUILT_IN_PLAYBOOK } from './built-in-texts';
import { PmTexts } from './pm-texts';

const log = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
const V1 = { playbook: '# One\n', workerBrief: '# Brief one\n' };
const V2 = { playbook: '# Two\n', workerBrief: '# Brief two\n' };
const make = (dir: string, shipped = V1): PmTexts => new PmTexts(dir, log, shipped);

describe('the playbook and the worker brief as files', () => {
  it('both are written the first time, as Markdown the user can find', () => {
    const dir = path.join(tempDir('sb-pm-'), 'pm-sessions');
    new PmTexts(dir, log).ensure();
    expect(fs.readdirSync(dir).sort()).toEqual(['playbook.md', 'shipped.json', 'worker-brief.md']);
    expect(fs.readFileSync(path.join(dir, 'playbook.md'), 'utf8')).toBe(BUILT_IN_PLAYBOOK);
  });

  it('an edit made outside the app is what the next job reads', () => {
    const t = make(tempDir('sb-pm-'));
    expect(t.read('playbook')).toMatchObject({ text: '# One\n', builtIn: true });
    fs.writeFileSync(t.pathOf('playbook'), '# Mine\n');
    expect(t.read('playbook')).toMatchObject({ text: '# Mine\n', builtIn: false });
    expect(t.read('workerBrief').builtIn).toBe(true);
  });

  it('a newer app brings an untouched file up to date and leaves an edited one alone', () => {
    const dir = tempDir('sb-pm-');
    make(dir).ensure();
    fs.writeFileSync(make(dir).pathOf('workerBrief'), '# Mine\n');
    const next = make(dir, V2);
    expect(next.read('playbook')).toMatchObject({ text: '# Two\n', builtIn: true });
    expect(fs.readFileSync(next.pathOf('playbook'), 'utf8')).toBe('# Two\n');
    expect(next.read('workerBrief')).toMatchObject({ text: '# Mine\n', builtIn: false });
  });

  it('an editor that only changed the line endings has not edited it', () => {
    const dir = tempDir('sb-pm-');
    make(dir).ensure();
    fs.writeFileSync(make(dir).pathOf('playbook'), `${String.fromCharCode(0xfeff)}# One\r\n\r\n`);
    expect(make(dir).read('playbook').builtIn).toBe(true);
    expect(make(dir, V2).read('playbook').text).toBe('# Two\n');
  });

  it('saved from the app, and put back', () => {
    const t = make(tempDir('sb-pm-'));
    expect(t.write('playbook', '# Mine')).toBe(true);
    expect(fs.readFileSync(t.pathOf('playbook'), 'utf8')).toBe('# Mine');
    expect(t.reset('playbook')).toBe(true);
    expect(t.read('playbook')).toMatchObject({ text: '# One\n', builtIn: true });
  });

  it('refuses what is not text or is too long, and keeps what was there', () => {
    const t = make(tempDir('sb-pm-'));
    t.write('playbook', '# Mine');
    expect(t.write('playbook', 7)).toBe(false);
    expect(t.write('playbook', 'x'.repeat(PM_TEXT_MAX + 1))).toBe(false);
    expect(t.read('playbook').text).toBe('# Mine');
  });

  it('a blank file, or one that cannot be read, is the shipped text; the file is not written over', () => {
    const dir = tempDir('sb-pm-');
    const t = make(dir);
    t.ensure();
    fs.writeFileSync(t.pathOf('playbook'), '  \n');
    expect(t.read('playbook').text).toBe('# One\n');
    expect(fs.readFileSync(t.pathOf('playbook'), 'utf8')).toBe('  \n');
    fs.rmSync(t.pathOf('workerBrief'));
    fs.mkdirSync(t.pathOf('workerBrief')); // reads as an error that is not "missing"
    expect(t.read('workerBrief')).toMatchObject({ text: '# Brief one\n', builtIn: true });
  });

  it('a folder that cannot be made costs the files and nothing else', () => {
    const file = path.join(tempDir('sb-pm-'), 'taken');
    fs.writeFileSync(file, '');
    const t = make(path.join(file, 'pm-sessions'));
    expect(() => t.ensure()).not.toThrow();
    expect(t.read('playbook').text).toBe('# One\n');
    expect(t.write('playbook', 'x')).toBe(false);
  });
});
